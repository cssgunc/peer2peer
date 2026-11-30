"""Coordinator views of conversations (TDD 4.3.3). Like portal DTOs, these never include
texter_id, identity hashes, or anything that links two conversations to the same student.
"""

import uuid
from datetime import datetime

from pydantic import BaseModel

from app.models import ClosedBy, ConversationStatus, SurveyFeeling, SurveyUseAgain
from app.schemas.portal import PortalMessageDTO


class LiveConversationDTO(BaseModel):
    conversation_id: uuid.UUID
    label: str
    status: ConversationStatus
    assigned_to: str | None
    assigned_to_me: bool
    opened_at: datetime
    last_message_at: datetime | None


class ConversationRecordSummaryDTO(BaseModel):
    conversation_id: uuid.UUID
    label: str
    opened_at: datetime
    closed_at: datetime | None
    closed_by: ClosedBy | None
    message_count: int
    responder: str | None
    has_report: bool
    has_survey: bool
    debrief_requested: bool
    transcript_available: bool


class ConversationRecordPageDTO(BaseModel):
    items: list[ConversationRecordSummaryDTO]
    page: int
    page_size: int
    total: int


class RecordReportDTO(BaseModel):
    responder: str | None
    topics: list[str]
    resources: list[str]
    outcome: str | None
    went_well: int
    wellbeing: int
    debrief_requested: bool
    notes: str | None
    submitted_at: datetime


class RecordSurveyDTO(BaseModel):
    helpfulness: int | None
    feeling: SurveyFeeling | None
    use_again: SurveyUseAgain | None
    comment: str | None
    submitted_at: datetime


class ConversationRecordDTO(ConversationRecordSummaryDTO):
    intake_topics: list[str]
    has_used_before: bool | None
    report: RecordReportDTO | None
    survey: RecordSurveyDTO | None
    # None once the retention job has deleted the transcript.
    messages: list[PortalMessageDTO] | None
