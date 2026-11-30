import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import require_staff
from app.errors import AppError
from app.events import CONVERSATION_UPDATED, portal_topic, publish_after_commit
from app.models import (
    Account,
    Conversation,
    ConversationReport,
    ConversationReportResource,
    ConversationReportTopic,
    ConversationStatus,
    ReportOption,
    ReportOptionKind,
)
from app.schemas.report import SubmitReportDTO
from app.services.reports import set_notes

# require_staff, not require_on_shift: a responder who just ended their shift still files their
# last report.
router = APIRouter(prefix="/portal/conversations", tags=["portal"])


@router.post("/{id}/report", status_code=201)
def submit_report(
    id: uuid.UUID,
    payload: SubmitReportDTO,
    account: Annotated[Account, Depends(require_staff)],
    db: Annotated[Session, Depends(get_db)],
) -> None:
    now = datetime.now(UTC)
    # Locked so concurrent submissions for the same conversation can't both pass the 409 check.
    conversation = db.scalar(
        select(Conversation)
        .where(
            Conversation.id == id,
            Conversation.assigned_account_id == account.id,
            Conversation.status == ConversationStatus.CLOSED,
        )
        .with_for_update()
    )
    if conversation is None:
        raise AppError(404, "conversation_not_found", "Conversation not found.")

    if db.scalar(select(ConversationReport.id).where(ConversationReport.conversation_id == id)):
        raise AppError(
            409, "report_exists", "A report was already submitted for this conversation."
        )

    topic_ids = set(payload.topic_ids)
    resource_ids = set(payload.resource_ids)
    outcome_ids = {payload.outcome_id} if payload.outcome_id is not None else set()
    active_kinds = {
        option_id: kind
        for option_id, kind in db.execute(
            select(ReportOption.id, ReportOption.kind).where(
                ReportOption.id.in_(topic_ids | resource_ids | outcome_ids),
                ReportOption.is_active.is_(True),
            )
        )
    }
    expected = (
        [(option_id, ReportOptionKind.TOPIC) for option_id in topic_ids]
        + [(option_id, ReportOptionKind.RESOURCE) for option_id in resource_ids]
        + [(option_id, ReportOptionKind.OUTCOME) for option_id in outcome_ids]
    )
    if any(active_kinds.get(option_id) != kind for option_id, kind in expected):
        raise AppError(422, "invalid_option", "Choose active options from each list.")

    report = ConversationReport(
        conversation_id=conversation.id,
        account_id=account.id,
        outcome_id=payload.outcome_id,
        went_well=payload.went_well,
        wellbeing=payload.wellbeing,
        debrief_requested=payload.debrief_requested,
        submitted_at=now,
    )
    set_notes(report, payload.notes)
    db.add(report)
    db.flush()
    db.add_all(
        ConversationReportTopic(report_id=report.id, option_id=topic_id) for topic_id in topic_ids
    )
    db.add_all(
        ConversationReportResource(report_id=report.id, option_id=option_id)
        for option_id in resource_ids
    )
    db.flush()

    # The conversation leaves the responder's inbox once it has a report.
    publish_after_commit(
        db,
        portal_topic(account.id),
        {
            "type": CONVERSATION_UPDATED,
            "data": {"conversation_id": str(conversation.id), "has_report": True},
        },
    )
    db.commit()
