import uuid
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.models.report import ReportOptionKind


class ReportOptionDTO(BaseModel):
    id: uuid.UUID
    label: str


class ReportOptionsDTO(BaseModel):
    topics: list[ReportOptionDTO]
    resources: list[ReportOptionDTO]
    # Optional field: the form hides it when this is empty.
    outcomes: list[ReportOptionDTO]


class AdminReportOptionDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: ReportOptionKind
    label: str
    display_order: int
    is_active: bool


class ReportOptionInputDTO(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: ReportOptionKind
    label: Annotated[str, Field(min_length=1, max_length=100)]
    display_order: int
    is_active: bool


class SubmitReportDTO(BaseModel):
    model_config = ConfigDict(extra="forbid")

    topic_ids: Annotated[list[uuid.UUID], Field(min_length=1)]
    resource_ids: list[uuid.UUID] = []
    outcome_id: uuid.UUID | None = None
    went_well: Annotated[int, Field(ge=1, le=5)]
    wellbeing: Annotated[int, Field(ge=1, le=5)]
    debrief_requested: bool = False
    notes: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] | None = None
