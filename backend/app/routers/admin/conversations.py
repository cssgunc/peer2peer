"""Shift lead and leadership views of conversations (TDD 4.3.3, 4.6.7).

Every read of message content writes an audit entry. Finished transcripts are reachable only
here, never through responder routes.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import Select, exists, func, select
from sqlalchemy.orm import Session, aliased

from app.database import get_db
from app.dependencies.auth import require_coordinator
from app.errors import AppError
from app.models import (
    Account,
    Conversation,
    ConversationReport,
    ConversationReportResource,
    ConversationReportTopic,
    ConversationStatus,
    ExitSurvey,
    Message,
    ReportOption,
)
from app.schemas.admin_conversations import (
    ConversationRecordDTO,
    ConversationRecordPageDTO,
    ConversationRecordSummaryDTO,
    LiveConversationDTO,
    RecordReportDTO,
    RecordSurveyDTO,
)
from app.schemas.portal import PortalConversationDTO, PortalMessageDTO, portal_conversation_dto
from app.services.audit import AuditAction, record_audit
from app.services.intake import conversation_label, intake_topic_labels, nickname
from app.services.reports import report_notes
from app.services.surveys import survey_comment

PAGE_SIZE = 50
OPEN_STATUSES = (ConversationStatus.QUEUED, ConversationStatus.ACTIVE)

Database = Annotated[Session, Depends(get_db)]
Coordinator = Annotated[Account, Depends(require_coordinator)]

router = APIRouter(prefix="/admin", tags=["admin"])


def _messages(db: Session, conversation_id: uuid.UUID) -> list[Message]:
    return list(
        db.scalars(
            select(Message)
            .where(Message.conversation_id == conversation_id)
            .order_by(Message.created_at, Message.id)
        )
    )


@router.get("/live-conversations", response_model=list[LiveConversationDTO])
def list_live_conversations(db: Database, account: Coordinator) -> list[LiveConversationDTO]:
    rows = db.execute(
        select(Conversation, Account.display_name)
        .outerjoin(Account, Account.id == Conversation.assigned_account_id)
        .where(Conversation.status.in_(OPEN_STATUSES))
        .order_by(Conversation.opened_at, Conversation.id)
    )
    return [
        LiveConversationDTO(
            conversation_id=conversation.id,
            label=conversation_label(conversation.label_number, nickname(conversation)),
            status=conversation.status,
            assigned_to=display_name,
            assigned_to_me=conversation.assigned_account_id == account.id,
            opened_at=conversation.opened_at,
            last_message_at=conversation.last_message_at,
        )
        for conversation, display_name in rows
    ]


@router.get("/live-conversations/{id}", response_model=PortalConversationDTO)
def get_live_conversation(
    id: uuid.UUID, db: Database, account: Coordinator
) -> PortalConversationDTO:
    conversation = db.scalar(
        select(Conversation).where(Conversation.id == id, Conversation.status.in_(OPEN_STATUSES))
    )
    if conversation is None:
        raise AppError(404, "conversation_not_found", "Conversation not found.")
    response = portal_conversation_dto(db, conversation, _messages(db, conversation.id))
    record_audit(
        db,
        actor_id=account.id,
        action=AuditAction.CONVERSATION_VIEW_LIVE,
        target_type="conversation",
        target_id=conversation.id,
    )
    db.commit()
    return response


def _summary_query() -> Select[Conversation, str | None, bool, bool, bool]:
    has_report = exists().where(ConversationReport.conversation_id == Conversation.id)
    has_survey = exists().where(ExitSurvey.conversation_id == Conversation.id)
    debrief = exists().where(
        ConversationReport.conversation_id == Conversation.id,
        ConversationReport.debrief_requested.is_(True),
    )
    return select(
        Conversation,
        Account.display_name,
        has_report.label("has_report"),
        has_survey.label("has_survey"),
        debrief.label("debrief_requested"),
    ).outerjoin(Account, Account.id == Conversation.assigned_account_id)


def _summary(
    conversation: Conversation,
    responder: str | None,
    has_report: bool,
    has_survey: bool,
    debrief_requested: bool,
) -> ConversationRecordSummaryDTO:
    return ConversationRecordSummaryDTO(
        conversation_id=conversation.id,
        label=conversation_label(conversation.label_number, nickname(conversation)),
        opened_at=conversation.opened_at,
        closed_at=conversation.closed_at,
        closed_by=conversation.closed_by,
        message_count=conversation.message_count,
        responder=responder,
        has_report=has_report,
        has_survey=has_survey,
        debrief_requested=debrief_requested,
        transcript_available=conversation.messages_purged_at is None,
    )


@router.get(
    "/conversation-records",
    response_model=ConversationRecordPageDTO,
    dependencies=[Depends(require_coordinator)],
)
def list_conversation_records(
    db: Database,
    page: Annotated[int, Query(ge=1)] = 1,
    debrief: bool = False,
) -> ConversationRecordPageDTO:
    filters = [Conversation.status == ConversationStatus.CLOSED]
    if debrief:
        filters.append(
            exists().where(
                ConversationReport.conversation_id == Conversation.id,
                ConversationReport.debrief_requested.is_(True),
            )
        )
    total = db.scalar(select(func.count()).select_from(Conversation).where(*filters)) or 0
    rows = db.execute(
        _summary_query()
        .where(*filters)
        .order_by(Conversation.closed_at.desc(), Conversation.id.desc())
        .offset((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
    )
    return ConversationRecordPageDTO(
        items=[_summary(*row) for row in rows],
        page=page,
        page_size=PAGE_SIZE,
        total=total,
    )


def _option_labels(
    db: Session,
    link: type[ConversationReportTopic] | type[ConversationReportResource],
    report_id: uuid.UUID,
) -> list[str]:
    return list(
        db.scalars(
            select(ReportOption.label)
            .join(link, link.option_id == ReportOption.id)
            .where(link.report_id == report_id)
            .order_by(ReportOption.display_order, ReportOption.id)
        )
    )


@router.get("/conversation-records/{id}", response_model=ConversationRecordDTO)
def get_conversation_record(
    id: uuid.UUID, db: Database, account: Coordinator
) -> ConversationRecordDTO:
    row = db.execute(
        _summary_query().where(
            Conversation.id == id, Conversation.status == ConversationStatus.CLOSED
        )
    ).first()
    if row is None:
        raise AppError(404, "conversation_not_found", "Conversation not found.")
    conversation = row[0]
    summary = _summary(*row)

    report_dto = None
    filer = aliased(Account)
    report_row = db.execute(
        select(ConversationReport, filer.display_name)
        .outerjoin(filer, filer.id == ConversationReport.account_id)
        .where(ConversationReport.conversation_id == conversation.id)
    ).first()
    if report_row is not None:
        report, filed_by = report_row
        outcome = db.get(ReportOption, report.outcome_id) if report.outcome_id else None
        report_dto = RecordReportDTO(
            responder=filed_by,
            topics=_option_labels(db, ConversationReportTopic, report.id),
            resources=_option_labels(db, ConversationReportResource, report.id),
            outcome=outcome.label if outcome is not None else None,
            went_well=report.went_well,
            wellbeing=report.wellbeing,
            debrief_requested=report.debrief_requested,
            notes=report_notes(report),
            submitted_at=report.submitted_at,
        )

    survey = db.scalar(select(ExitSurvey).where(ExitSurvey.conversation_id == conversation.id))
    survey_dto = (
        RecordSurveyDTO(
            helpfulness=survey.helpfulness,
            feeling=survey.feeling,
            use_again=survey.use_again,
            comment=survey_comment(survey),
            submitted_at=survey.submitted_at,
        )
        if survey is not None
        else None
    )

    messages = None
    if conversation.messages_purged_at is None:
        messages = [PortalMessageDTO.from_message(m) for m in _messages(db, conversation.id)]
        record_audit(
            db,
            actor_id=account.id,
            action=AuditAction.CONVERSATION_VIEW_TRANSCRIPT,
            target_type="conversation",
            target_id=conversation.id,
        )

    response = ConversationRecordDTO(
        **summary.model_dump(),
        intake_topics=intake_topic_labels(db, conversation.id),
        has_used_before=conversation.has_used_before,
        report=report_dto,
        survey=survey_dto,
        messages=messages,
    )
    db.commit()
    return response
