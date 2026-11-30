"""Timer-driven conversation endings (TDD 4.3.2, 4.6.5).

- Inactivity: a check-in after `conversation_checkin_minutes` without a student message, then
  closure after `conversation_inactive_minutes`. Responder messages don't reset either timer.
- Closing time: once a posted open window has ended, every conversation opened before that
  close is closed, so nothing carries over to the next day.
"""

from datetime import datetime, timedelta
from functools import partial

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import Session

from app.channels import ADAPTERS
from app.events import (
    CONVERSATION_CLOSED,
    CONVERSATION_UPDATED,
    portal_topic,
    publish_after_commit,
    run_after_commit,
    texter_topic,
)
from app.models import ClosedBy, Conversation, ConversationStatus, MessageSender
from app.services.content_blocks import get_block
from app.services.hours import is_open_at, windows_between
from app.services.messages import add_message
from app.services.pipeline import portal_message_event
from app.services.schedule import load_schedule
from app.services.site_settings import get_setting

OPEN_STATUSES = (ConversationStatus.QUEUED, ConversationStatus.ACTIVE)
# How far back to look for the most recent closing time.
CLOSING_LOOKBACK = timedelta(days=8)


def _last_student_activity() -> ColumnElement[datetime]:
    # Conversations from before the column existed fall back to when they opened.
    return func.coalesce(Conversation.last_texter_message_at, Conversation.opened_at)


def _locked_open_conversations(db: Session, *conditions: ColumnElement[bool]) -> list[Conversation]:
    return list(
        db.scalars(
            select(Conversation)
            .where(Conversation.status.in_(OPEN_STATUSES), *conditions)
            .order_by(Conversation.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )


def close_conversation(
    db: Session, conversation: Conversation, closed_by: ClosedBy, now: datetime
) -> None:
    """Close and tell both sides. Flushes only."""
    conversation.status = ConversationStatus.CLOSED
    conversation.closed_at = now
    conversation.closed_by = closed_by
    data = {"conversation_id": str(conversation.id), "closed_by": closed_by.value}
    if conversation.texter_id is not None:
        publish_after_commit(
            db, texter_topic(conversation.texter_id), {"type": CONVERSATION_CLOSED, "data": data}
        )
    if conversation.assigned_account_id is not None:
        publish_after_commit(
            db,
            portal_topic(conversation.assigned_account_id),
            {
                "type": CONVERSATION_UPDATED,
                "data": {**data, "status": ConversationStatus.CLOSED.value},
            },
        )


def send_inactivity_checkins(db: Session, now: datetime) -> int:
    """Send the check-in once to active conversations quiet past the check-in threshold."""
    checkin_minutes = get_setting(db, "conversation_checkin_minutes")
    if checkin_minutes >= get_setting(db, "conversation_inactive_minutes"):
        return 0
    conversations = _locked_open_conversations(
        db,
        Conversation.status == ConversationStatus.ACTIVE,
        Conversation.checkin_sent_at.is_(None),
        _last_student_activity() < now - timedelta(minutes=checkin_minutes),
    )
    if not conversations:
        return 0
    body = get_block(db, "chat.inactivity-checkin").body_md
    for conversation in conversations:
        message = add_message(db, conversation, MessageSender.SYSTEM, body, now)
        conversation.checkin_sent_at = now
        adapter = ADAPTERS[conversation.channel]
        run_after_commit(db, partial(adapter.send, conversation, message))
        if conversation.assigned_account_id is not None:
            publish_after_commit(
                db,
                portal_topic(conversation.assigned_account_id),
                portal_message_event(conversation, message),
            )
    db.flush()
    return len(conversations)


def close_inactive_conversations(db: Session, now: datetime) -> int:
    """Close queued/active conversations with no student message past the inactivity limit."""
    cutoff = now - timedelta(minutes=get_setting(db, "conversation_inactive_minutes"))
    conversations = _locked_open_conversations(db, _last_student_activity() < cutoff)
    for conversation in conversations:
        close_conversation(db, conversation, ClosedBy.INACTIVITY, now)
    db.flush()
    return len(conversations)


def close_at_closing_time(db: Session, now: datetime) -> int:
    """Outside posted hours, close every conversation opened before the most recent close.

    With no posted hours nothing closes. Conversations opened after the close (after-hours
    messages kept queued) are left alone.
    """
    schedule = load_schedule(db)
    if is_open_at(schedule, now):
        return 0
    windows = windows_between(schedule, now - CLOSING_LOOKBACK, now)
    if not windows:
        return 0
    last_close = max(closing for _, closing in windows)
    conversations = _locked_open_conversations(db, Conversation.opened_at < last_close)
    for conversation in conversations:
        close_conversation(db, conversation, ClosedBy.CLOSING_TIME, now)
    db.flush()
    return len(conversations)
