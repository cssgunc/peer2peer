"""The one path every message takes, whatever the channel (TDD 4.6.3).

Like every service, these functions only flush. The caller commits, and that commit fires the
events and adapter sends queued here. The after-hours check (TDD 4.6.5) runs before assignment
(TDD 4.6.6).
"""

import uuid
from dataclasses import dataclass
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.channels import ADAPTERS
from app.config import get_settings
from app.errors import AppError
from app.events import MESSAGE_CREATED, Event, portal_topic, publish_after_commit, run_after_commit
from app.models import (
    Account,
    Channel,
    Conversation,
    ConversationStatus,
    Message,
    MessageSender,
    Texter,
)
from app.schemas.portal import PortalMessageDTO
from app.services.after_hours import handle_after_hours
from app.services.assignment import assign_conversation, notify_assigned
from app.services.intake import set_intake, validate_topics
from app.services.messages import add_message

# Any constant works; it only has to be the same everywhere labels are picked.
LABEL_LOCK_KEY = 4_746_301

OPEN_STATUSES = (ConversationStatus.QUEUED, ConversationStatus.ACTIVE)


@dataclass(frozen=True)
class InboundResult:
    conversation: Conversation
    message: Message
    is_new_conversation: bool


def handle_inbound(
    db: Session,
    channel: Channel,
    identity_hash: bytes,
    body: str,
    now: datetime,
    provider_message_id: str | None = None,
    *,
    require_open: bool = False,
) -> InboundResult:
    """Store an inbound message, opening a conversation if none is open.

    With `require_open`, a texter with no open conversation gets a 409 instead: web chat opens
    conversations only through the pre-chat form (`open_conversation`).
    """
    texter = _find_or_create_texter(db, channel, identity_hash, now)

    conversation = db.scalar(
        select(Conversation)
        .where(Conversation.texter_id == texter.id, Conversation.status.in_(OPEN_STATUSES))
        .order_by(Conversation.opened_at.desc())
        # Serialize message activity with timer-driven closure. Recheck status after waiting.
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    is_new_conversation = conversation is None
    if conversation is None:
        if require_open:
            raise AppError(409, "no_open_conversation", "This conversation has ended.")
        conversation = _new_conversation(db, texter, channel, now)

    message = add_message(db, conversation, MessageSender.TEXTER, body, now)
    if channel == Channel.WEB:
        # The saved-message acknowledgement reaches every texter tab, before auto-replies.
        adapter = ADAPTERS[channel]
        run_after_commit(db, lambda: adapter.send(conversation, message))
    if provider_message_id is not None:
        message.provider_message_id = provider_message_id
        db.flush()

    if is_new_conversation:
        _after_open(db, conversation, now)

    if conversation.assigned_account_id is not None:
        publish_after_commit(
            db,
            portal_topic(conversation.assigned_account_id),
            portal_message_event(conversation, message),
        )
    return InboundResult(conversation, message, is_new_conversation)


def open_conversation(
    db: Session,
    texter: Texter,
    now: datetime,
    *,
    topic_ids: list[uuid.UUID],
    nickname: str | None,
    has_used_before: bool | None,
) -> Conversation:
    """Open a web conversation from the pre-chat form, before the student types anything.

    Each chat token opens one conversation, so two conversations can never share an identity.
    """
    if db.scalar(select(Conversation.id).where(Conversation.texter_id == texter.id).limit(1)):
        raise AppError(409, "conversation_exists", "This chat already has a conversation.")
    topic_ids = list(validate_topics(db, topic_ids))
    texter.last_seen_at = now
    conversation = _new_conversation(db, texter, texter.channel, now)
    # The inactivity clock starts when the student opens the chat.
    conversation.last_texter_message_at = now
    set_intake(
        db,
        conversation,
        topic_ids=topic_ids,
        nickname=nickname,
        has_used_before=has_used_before,
    )
    _after_open(db, conversation, now)
    return conversation


def _find_or_create_texter(
    db: Session, channel: Channel, identity_hash: bytes, now: datetime
) -> Texter:
    texter = db.scalar(
        select(Texter).where(Texter.channel == channel, Texter.identity_hash == identity_hash)
    )
    if texter is None:
        texter = Texter(channel=channel, identity_hash=identity_hash, last_seen_at=now)
        db.add(texter)
        db.flush()
    else:
        texter.last_seen_at = now
    return texter


def _new_conversation(db: Session, texter: Texter, channel: Channel, now: datetime) -> Conversation:
    conversation = Conversation(
        texter_id=texter.id,
        channel=channel,
        label_number=_next_label_number(db, now),
        status=ConversationStatus.QUEUED,
        opened_at=now,
    )
    db.add(conversation)
    db.flush()
    return conversation


def _after_open(db: Session, conversation: Conversation, now: datetime) -> None:
    # Must run before assignment: an after-hours conversation may be closed here.
    handle_after_hours(db, conversation, True, now)
    if conversation.status == ConversationStatus.QUEUED:
        assignee = assign_conversation(db, conversation, now)
        if assignee is not None:
            notify_assigned(db, conversation, assignee)


def send_responder_message(
    db: Session, conversation: Conversation, account: Account, body: str, now: datetime
) -> Message:
    if conversation.first_response_at is None:
        conversation.first_response_at = now
    message = add_message(
        db, conversation, MessageSender.RESPONDER, body, now, sender_account_id=account.id
    )

    adapter = ADAPTERS[conversation.channel]
    run_after_commit(db, lambda: adapter.send(conversation, message))
    # The responder's other tabs show the message too.
    publish_after_commit(db, portal_topic(account.id), portal_message_event(conversation, message))
    return message


def portal_message_event(conversation: Conversation, message: Message) -> Event:
    return {
        "type": MESSAGE_CREATED,
        "data": {
            "conversation_id": str(conversation.id),
            "message": PortalMessageDTO.from_message(message).model_dump(mode="json"),
        },
    }


def _next_label_number(db: Session, now: datetime) -> int:
    """The N in "Texter N": restarts at 1 each day in the line's local (Eastern) time."""
    # Held until the transaction ends, so two new conversations can't pick the same number.
    db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": LABEL_LOCK_KEY})
    zone = ZoneInfo(get_settings().line_timezone)
    day = now.astimezone(zone).date()
    day_start = datetime.combine(day, time(), zone)
    day_end = datetime.combine(day + timedelta(days=1), time(), zone)
    highest = db.scalar(
        select(func.max(Conversation.label_number)).where(
            Conversation.opened_at >= day_start, Conversation.opened_at < day_end
        )
    )
    return (highest or 0) + 1
