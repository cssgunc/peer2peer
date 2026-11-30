import enum
import uuid
from datetime import datetime

from sqlalchemy import (
    SMALLINT,
    Boolean,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import BYTEA
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.base import UUIDPrimaryKeyMixin


class ReportOptionKind(enum.StrEnum):
    TOPIC = "topic"
    OUTCOME = "outcome"
    RESOURCE = "resource"


class SurveyFeeling(enum.StrEnum):
    BETTER = "better"
    SAME = "same"
    WORSE = "worse"


class SurveyUseAgain(enum.StrEnum):
    YES = "yes"
    NO = "no"
    NOT_SURE = "not_sure"


def _enum(enum_type: type[enum.StrEnum], name: str) -> Enum:
    return Enum(enum_type, name=name, values_callable=lambda members: [m.value for m in members])


class ReportOption(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "report_options"
    kind: Mapped[ReportOptionKind] = mapped_column(
        Enum(
            ReportOptionKind,
            name="report_option_kind",
            values_callable=lambda options: [option.value for option in options],
        )
    )
    label: Mapped[str] = mapped_column(String(100))
    display_order: Mapped[int] = mapped_column(Integer)
    is_active: Mapped[bool] = mapped_column(Boolean)


class ConversationReport(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "conversation_reports"
    __table_args__ = (
        UniqueConstraint("conversation_id", name="uq_report_conversation_id"),
        CheckConstraint("went_well BETWEEN 1 AND 5", name="ck_conversation_reports_went_well"),
        CheckConstraint("wellbeing BETWEEN 1 AND 5", name="ck_conversation_reports_wellbeing"),
        CheckConstraint(
            "(notes_ciphertext IS NULL) = (notes_key_version IS NULL)",
            name="ck_conversation_reports_notes_have_key_version",
        ),
    )
    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id"))
    account_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("accounts.id"))
    # Optional: the Nov 16 spec dropped it; the form hides it when no outcome is active.
    outcome_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("report_options.id"))
    went_well: Mapped[int] = mapped_column(SMALLINT)
    wellbeing: Mapped[int] = mapped_column(SMALLINT)
    debrief_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    # Notes for the shift lead, encrypted like messages. Read only through `services.reports`.
    notes_ciphertext: Mapped[bytes | None] = mapped_column(BYTEA)
    notes_key_version: Mapped[int | None] = mapped_column(SMALLINT)
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ConversationReportTopic(Base):
    __tablename__ = "conversation_report_topics"
    report_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("conversation_reports.id"), primary_key=True
    )
    option_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("report_options.id"), primary_key=True)


class ConversationReportResource(Base):
    """Resources the responder shared, many-to-many with options of kind `resource`."""

    __tablename__ = "conversation_report_resources"
    report_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("conversation_reports.id"), primary_key=True
    )
    option_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("report_options.id"), primary_key=True)


class ExitSurvey(UUIDPrimaryKeyMixin, Base):
    """The student's optional post-chat survey (TDD 4.5.2). Kept indefinitely, coordinator-only."""

    __tablename__ = "exit_surveys"
    __table_args__ = (
        UniqueConstraint("conversation_id", name="uq_exit_survey_conversation_id"),
        CheckConstraint("helpfulness BETWEEN 1 AND 5", name="ck_exit_surveys_helpfulness"),
        CheckConstraint(
            "(comment_ciphertext IS NULL) = (comment_key_version IS NULL)",
            name="ck_exit_surveys_comment_has_key_version",
        ),
    )
    conversation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("conversations.id"))
    helpfulness: Mapped[int | None] = mapped_column(SMALLINT)
    feeling: Mapped[SurveyFeeling | None] = mapped_column(_enum(SurveyFeeling, "survey_feeling"))
    use_again: Mapped[SurveyUseAgain | None] = mapped_column(
        _enum(SurveyUseAgain, "survey_use_again")
    )
    comment_ciphertext: Mapped[bytes | None] = mapped_column(BYTEA)
    comment_key_version: Mapped[int | None] = mapped_column(SMALLINT)
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
