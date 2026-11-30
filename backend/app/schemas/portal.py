import uuid
from datetime import datetime

from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.models import (
    Channel,
    Conversation,
    ConversationStatus,
    DeliveryStatus,
    Message,
    MessageSender,
)
from app.services.inbox import InboxRow
from app.services.intake import (
    conversation_label,
    decrypt_nickname,
    intake_topic_labels,
    nickname,
)
from app.services.messages import message_body


class PortalMessageDTO(BaseModel):
    """A message as a responder sees it. Never includes texter_id or the identity hash."""

    id: uuid.UUID
    sender: MessageSender
    body: str
    created_at: datetime
    delivery_status: DeliveryStatus | None

    @classmethod
    def from_message(cls, message: Message) -> PortalMessageDTO:
        return cls(
            id=message.id,
            sender=message.sender,
            body=message_body(message),
            created_at=message.created_at,
            delivery_status=message.delivery_status,
        )


class InboxItemDTO(BaseModel):
    """One inbox row. Never includes texter_id or the identity hash."""

    conversation_id: uuid.UUID
    label: str
    channel: Channel
    status: ConversationStatus
    opened_at: datetime
    last_message_at: datetime | None
    unread_count: int
    needs_report: bool

    @classmethod
    def from_row(cls, row: InboxRow) -> InboxItemDTO:
        return cls(
            conversation_id=row.id,
            label=conversation_label(
                row.label_number,
                decrypt_nickname(row.nickname_ciphertext, row.nickname_key_version),
            ),
            channel=row.channel,
            status=row.status,
            opened_at=row.opened_at,
            last_message_at=row.last_message_at,
            unread_count=row.unread_count,
            needs_report=row.status == ConversationStatus.CLOSED and not row.has_report,
        )


class PortalConversationDTO(BaseModel):
    """A conversation with its messages as shown to a responder.

    The pre-chat answers are the only things the student said about themselves.
    """

    conversation_id: uuid.UUID
    label: str
    nickname: str | None = None
    intake_topics: list[str] = []
    has_used_before: bool | None = None
    channel: Channel
    status: ConversationStatus
    opened_at: datetime
    closed_at: datetime | None
    messages: list[PortalMessageDTO]


def portal_conversation_dto(
    db: Session, conversation: Conversation, messages: list[Message]
) -> PortalConversationDTO:
    name = nickname(conversation)
    return PortalConversationDTO(
        conversation_id=conversation.id,
        label=conversation_label(conversation.label_number, name),
        nickname=name,
        intake_topics=intake_topic_labels(db, conversation.id),
        has_used_before=conversation.has_used_before,
        channel=conversation.channel,
        status=conversation.status,
        opened_at=conversation.opened_at,
        closed_at=conversation.closed_at,
        messages=[PortalMessageDTO.from_message(message) for message in messages],
    )
