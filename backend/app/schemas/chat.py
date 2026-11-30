import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.models import (
    ClosedBy,
    ConversationStatus,
    Message,
    MessageSender,
    SurveyFeeling,
    SurveyUseAgain,
)
from app.services.intake import NICKNAME_MAX_LENGTH
from app.services.messages import message_body


class ChatSessionDTO(BaseModel):
    token: str
    conversation_id: uuid.UUID | None = None


class SendMessageDTO(BaseModel):
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class ChatMessageDTO(BaseModel):
    """A message as the texter sees it. Never includes the responder's name or account."""

    id: uuid.UUID
    sender: MessageSender
    body: str
    created_at: datetime

    @classmethod
    def from_message(cls, message: Message) -> ChatMessageDTO:
        return cls(
            id=message.id,
            sender=message.sender,
            body=message_body(message),
            created_at=message.created_at,
        )


class ChatTopicDTO(BaseModel):
    id: uuid.UUID
    label: str


class StartConversationDTO(BaseModel):
    """The pre-chat form (TDD 4.3.1). Only the UNC-student answer is required, and it must be yes.

    That answer is checked, not stored: a conversation can't exist without it.
    """

    model_config = ConfigDict(extra="forbid")

    is_unc_student: Literal[True]
    topic_ids: Annotated[list[uuid.UUID], Field(max_length=20)] = []
    nickname: (
        Annotated[
            str,
            StringConstraints(strip_whitespace=True, max_length=NICKNAME_MAX_LENGTH),
        ]
        | None
    ) = None
    has_used_before: bool | None = None


class ExitSurveyInputDTO(BaseModel):
    """The student's optional exit survey. Every answer may be left out."""

    model_config = ConfigDict(extra="forbid")

    helpfulness: Annotated[int, Field(ge=1, le=5)] | None = None
    feeling: SurveyFeeling | None = None
    use_again: SurveyUseAgain | None = None
    comment: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None = None


class ChatConversationDTO(BaseModel):
    id: uuid.UUID
    status: ConversationStatus
    closed_by: ClosedBy | None = None
    survey_submitted: bool = False
    messages: list[ChatMessageDTO]
