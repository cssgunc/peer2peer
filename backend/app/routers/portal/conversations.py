import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import require_on_shift
from app.errors import AppError
from app.events import (
    CONVERSATION_CLOSED,
    CONVERSATION_UPDATED,
    portal_topic,
    publish_after_commit,
    texter_topic,
)
from app.models import Account, AccountRole, ClosedBy, Conversation, ConversationStatus, Message
from app.schemas.chat import SendMessageDTO
from app.schemas.portal import PortalConversationDTO, PortalMessageDTO, portal_conversation_dto
from app.security.rate_limit import rate_limit
from app.services.assignment import notify_assigned
from app.services.audit import AuditAction, record_audit
from app.services.conversations import load_responder_conversation
from app.services.pipeline import send_responder_message

router = APIRouter(prefix="/portal/conversations", tags=["portal"])


def limit_portal_messages(
    request: Request,
    account: Annotated[Account, Depends(require_on_shift)],
) -> None:
    rate_limit(
        "portal-messages",
        limit=20,
        window_seconds=60,
        key=lambda _request: account.id.hex,
    )(request)


#     GET /api/portal/conversations/{id}?after=<message_id>:
# decrypted messages in order,
# either all of them or only those after after


@router.get("/{id}", response_model=PortalConversationDTO)
def get_conversation(
    id: uuid.UUID,
    account: Annotated[Account, Depends(require_on_shift)],
    db: Annotated[Session, Depends(get_db)],
    after: uuid.UUID | None = None,
) -> PortalConversationDTO:
    conversation = load_responder_conversation(db, id, account)

    messages = select(Message).where(Message.conversation_id == conversation.id)

    # reassigns messages if after is not null
    if after is not None:
        cursor = db.scalar(
            select(Message).where(Message.id == after, Message.conversation_id == conversation.id)
        )
        if cursor is None:
            raise AppError(404, "message_not_found", "Message not found in this conversation.")
        messages = messages.where(
            or_(
                Message.created_at > cursor.created_at,
                and_(Message.created_at == cursor.created_at, Message.id > cursor.id),
            )
        )

    message_rows = list(db.scalars(messages.order_by(Message.created_at, Message.id)))
    return portal_conversation_dto(db, conversation, message_rows)


@router.post(
    "/{id}/messages",
    response_model=PortalMessageDTO,
    status_code=201,
    dependencies=[Depends(limit_portal_messages)],
)
def send_message(
    id: uuid.UUID,
    payload: SendMessageDTO,
    account: Annotated[Account, Depends(require_on_shift)],
    db: Annotated[Session, Depends(get_db)],
) -> PortalMessageDTO:
    conversation = load_responder_conversation(db, id, account)

    if conversation.status == ConversationStatus.CLOSED:
        raise AppError(409, "conversation_closed", "Conversation already closed.")

    result = send_responder_message(db, conversation, account, payload.body, datetime.now(UTC))
    response = PortalMessageDTO.from_message(result)
    db.commit()
    return response


@router.post("/{id}/end", status_code=204)
def end_conversation(
    id: uuid.UUID,
    account: Annotated[Account, Depends(require_on_shift)],
    db: Annotated[Session, Depends(get_db)],
) -> None:
    now = datetime.now(UTC)
    conversation = load_responder_conversation(db, id, account)

    if conversation.status != ConversationStatus.CLOSED:
        conversation.status = ConversationStatus.CLOSED
        conversation.closed_at = now
        conversation.closed_by = ClosedBy.RESPONDER

        publish_after_commit(
            db,
            portal_topic(account.id),
            {
                "type": CONVERSATION_UPDATED,
                "data": {"conversation_id": str(conversation.id), "closed_by": ClosedBy.RESPONDER},
            },
        )

        if conversation.texter_id is not None:
            publish_after_commit(
                db,
                texter_topic(conversation.texter_id),
                {
                    "type": CONVERSATION_CLOSED,
                    "data": {
                        "conversation_id": str(conversation.id),
                        "closed_by": ClosedBy.RESPONDER,
                    },
                },
            )

    db.commit()


@router.post("/{id}/take-over", status_code=204)
def take_over_conversation(
    id: uuid.UUID,
    account: Annotated[Account, Depends(require_on_shift)],
    db: Annotated[Session, Depends(get_db)],
) -> None:
    """A shift lead takes over an open conversation (TDD 4.6.6).

    The student sees no change: texters never learn who is responding.
    """
    if account.role != AccountRole.COORDINATOR:
        raise AppError(403, "coordinator_required", "Only a shift lead can take over a chat.")
    now = datetime.now(UTC)
    conversation = db.scalar(
        select(Conversation)
        .where(Conversation.id == id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if conversation is None:
        raise AppError(404, "conversation_not_found", "Conversation not found.")
    if conversation.status == ConversationStatus.CLOSED:
        raise AppError(409, "conversation_closed", "Conversation already closed.")
    previous = conversation.assigned_account_id
    if previous == account.id:
        return

    conversation.assigned_account_id = account.id
    conversation.assigned_at = now
    conversation.status = ConversationStatus.ACTIVE
    db.flush()
    if previous is not None:
        # Drops it from the previous responder's inbox and closes their view of it.
        publish_after_commit(
            db,
            portal_topic(previous),
            {
                "type": CONVERSATION_UPDATED,
                "data": {"conversation_id": str(conversation.id), "reassigned": True},
            },
        )
    notify_assigned(db, conversation, account)
    record_audit(
        db,
        actor_id=account.id,
        action=AuditAction.CONVERSATION_TAKE_OVER,
        target_type="conversation",
        target_id=conversation.id,
        details={"from_account_id": str(previous) if previous else None},
    )
    db.commit()
