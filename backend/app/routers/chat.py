import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.channels.web import WebChatAdapter, hash_token
from app.database import get_db
from app.errors import AppError
from app.events import CONVERSATION_CLOSED, Event, portal_topic, publish_after_commit, texter_topic
from app.models import (
    Channel,
    ClosedBy,
    Conversation,
    ConversationStatus,
    ExitSurvey,
    Message,
    ReportOption,
    ReportOptionKind,
    Texter,
)
from app.schemas.chat import (
    ChatConversationDTO,
    ChatMessageDTO,
    ChatSessionDTO,
    ChatTopicDTO,
    ExitSurveyInputDTO,
    SendMessageDTO,
    StartConversationDTO,
)
from app.security.rate_limit import check_rate_limit, rate_limit
from app.services.pipeline import OPEN_STATUSES, handle_inbound, open_conversation
from app.services.surveys import submit_survey

router = APIRouter(prefix="/chat", tags=["chat"])
_bearer = HTTPBearer(auto_error=False)
# How long after a conversation closes the student can still file the exit survey.
SURVEY_WINDOW = timedelta(hours=24)


def get_current_texter(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    db: Annotated[Session, Depends(get_db)],
) -> Texter:
    if credentials is None:
        raise AppError(401, "invalid_token", "Invalid chat token.")
    return resolve_texter(db, credentials.credentials)


def resolve_texter(db: Session, token: str, *, allow_revoked: bool = False) -> Texter:
    # Serialize sends and revocation for this texter. A waiting request must recheck
    # revoked_at after the ending request commits before it can open a conversation.
    query = select(Texter).where(
        Texter.channel == Channel.WEB, Texter.identity_hash == hash_token(token)
    )
    if not allow_revoked:
        query = query.where(Texter.revoked_at.is_(None))
    texter = db.scalar(query.with_for_update().execution_options(populate_existing=True))
    if texter is None:
        raise AppError(401, "invalid_token", "Invalid chat token.")
    return texter


def send_texter_message(db: Session, texter: Texter, payload: object) -> ChatMessageDTO:
    """Validate and send through the same per-identity bucket for REST and WebSocket."""
    try:
        message = SendMessageDTO.model_validate(payload)
    except ValidationError as exc:
        first = exc.errors()[0]
        field = ".".join(str(part) for part in first["loc"]) or "body"
        raise AppError(422, "validation_error", f"{field}: {first['msg']}") from None
    # No raw token is retained, and switching transports cannot bypass the limit.
    check_rate_limit("chat-messages", texter.identity_hash.hex(), 20, 60)
    result = handle_inbound(
        db,
        WebChatAdapter.channel,
        texter.identity_hash,
        message.body,
        datetime.now(UTC),
        require_open=True,
    )
    return ChatMessageDTO.from_message(result.message)


@router.post(
    "/sessions",
    response_model=ChatSessionDTO,
    status_code=201,
    dependencies=[Depends(rate_limit("chat-sessions", 10, 3600))],
)
def create_session(db: Annotated[Session, Depends(get_db)]) -> ChatSessionDTO:
    token = secrets.token_urlsafe(32)
    db.add(
        Texter(
            channel=Channel.WEB,
            identity_hash=hash_token(token),
            last_seen_at=datetime.now(UTC),
        )
    )
    db.commit()
    return ChatSessionDTO(token=token)


def _latest_conversation(db: Session, texter: Texter) -> Conversation | None:
    return db.scalar(
        select(Conversation)
        .where(Conversation.texter_id == texter.id)
        .order_by(Conversation.opened_at.desc(), Conversation.id.desc())
        .limit(1)
    )


def _conversation_dto(
    db: Session, conversation: Conversation, messages: list[Message]
) -> ChatConversationDTO:
    return ChatConversationDTO(
        id=conversation.id,
        status=conversation.status,
        closed_by=conversation.closed_by,
        survey_submitted=db.scalar(
            select(ExitSurvey.id).where(ExitSurvey.conversation_id == conversation.id)
        )
        is not None,
        messages=[ChatMessageDTO.from_message(message) for message in messages],
    )


@router.get("/topics", response_model=list[ChatTopicDTO])
def list_topics(db: Annotated[Session, Depends(get_db)]) -> list[ChatTopicDTO]:
    """Active topics for the optional pre-chat question; the same list responders tag with."""
    options = db.scalars(
        select(ReportOption)
        .where(ReportOption.kind == ReportOptionKind.TOPIC, ReportOption.is_active.is_(True))
        .order_by(ReportOption.display_order, ReportOption.id)
    )
    return [ChatTopicDTO(id=option.id, label=option.label) for option in options]


@router.post("/conversation", response_model=ChatConversationDTO, status_code=201)
def start_conversation(
    payload: StartConversationDTO,
    texter: Annotated[Texter, Depends(get_current_texter)],
    db: Annotated[Session, Depends(get_db)],
) -> ChatConversationDTO:
    """Open the conversation from the pre-chat form, so the student waits for a responder."""
    conversation = open_conversation(
        db,
        texter,
        datetime.now(UTC),
        topic_ids=payload.topic_ids,
        nickname=payload.nickname or None,
        has_used_before=payload.has_used_before,
    )
    # The after-hours reply, if any, is already part of the conversation.
    messages = list(
        db.scalars(
            select(Message)
            .where(Message.conversation_id == conversation.id)
            .order_by(Message.created_at, Message.id)
        )
    )
    response = _conversation_dto(db, conversation, messages)
    db.commit()
    return response


@router.post("/survey", status_code=204)
def file_survey(
    payload: ExitSurveyInputDTO,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    db: Annotated[Session, Depends(get_db)],
) -> None:
    """The student's optional exit survey. Works after "End conversation" revoked the token."""
    if credentials is None:
        raise AppError(401, "invalid_token", "Invalid chat token.")
    texter = resolve_texter(db, credentials.credentials, allow_revoked=True)
    now = datetime.now(UTC)
    conversation = _latest_conversation(db, texter)
    if conversation is None:
        raise AppError(404, "no_conversation", "No conversation yet.")
    if conversation.closed_at is not None and now - conversation.closed_at > SURVEY_WINDOW:
        raise AppError(409, "survey_closed", "This survey is no longer open.")
    submit_survey(
        db,
        conversation,
        now,
        helpfulness=payload.helpfulness,
        feeling=payload.feeling,
        use_again=payload.use_again,
        comment=payload.comment,
    )
    db.commit()


@router.get("/conversation", response_model=ChatConversationDTO)
def get_conversation(
    texter: Annotated[Texter, Depends(get_current_texter)],
    db: Annotated[Session, Depends(get_db)],
    after: uuid.UUID | None = None,
) -> ChatConversationDTO:
    conversation = _latest_conversation(db, texter)
    if conversation is None:
        raise AppError(404, "no_conversation", "No conversation yet.")

    messages = select(Message).where(Message.conversation_id == conversation.id)
    if after is not None:
        cursor = db.scalar(
            select(Message).where(Message.id == after, Message.conversation_id == conversation.id)
        )
        # Unknown and foreign cursors get the same response, revealing no other chat.
        if cursor is None:
            raise AppError(404, "message_not_found", "Message not found in this conversation.")
        messages = messages.where(Message.created_at > cursor.created_at)

    return _conversation_dto(
        db, conversation, list(db.scalars(messages.order_by(Message.created_at, Message.id)))
    )


@router.post(
    "/messages",
    response_model=ChatMessageDTO,
    status_code=201,
)
def send_message(
    payload: SendMessageDTO,
    texter: Annotated[Texter, Depends(get_current_texter)],
    db: Annotated[Session, Depends(get_db)],
) -> ChatMessageDTO:
    response = send_texter_message(db, texter, payload)
    db.commit()
    return response


@router.post("/conversation/end", status_code=204)
def end_conversation(
    texter: Annotated[Texter, Depends(get_current_texter)],
    db: Annotated[Session, Depends(get_db)],
) -> None:
    now = datetime.now(UTC)
    conversation = db.scalar(
        select(Conversation)
        .where(Conversation.texter_id == texter.id, Conversation.status.in_(OPEN_STATUSES))
        .order_by(Conversation.opened_at.desc())
        .limit(1)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    close_event: Event = {"type": CONVERSATION_CLOSED, "data": {"closed_by": "texter"}}
    if conversation is not None:
        conversation.status = ConversationStatus.CLOSED
        conversation.closed_by = ClosedBy.TEXTER
        conversation.closed_at = now
        close_event["data"]["conversation_id"] = str(conversation.id)
        if conversation.assigned_account_id is not None:
            publish_after_commit(
                db,
                portal_topic(conversation.assigned_account_id),
                close_event,
            )
    texter.revoked_at = now
    # Also notify sockets with no open conversation: their token is revoked too.
    publish_after_commit(db, texter_topic(texter.id), close_event)
    db.commit()
