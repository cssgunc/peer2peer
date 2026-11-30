"""Aggregate conversation metadata and reports only; independent of message retention."""

from collections.abc import Iterable
from datetime import UTC, date, datetime, time, timedelta
from enum import StrEnum
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import ColumnElement, Date, cast, func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.messaging import Channel, ClosedBy, Conversation
from app.models.report import (
    ConversationReport,
    ConversationReportResource,
    ConversationReportTopic,
    ExitSurvey,
    ReportOption,
    SurveyFeeling,
    SurveyUseAgain,
)
from app.schemas.analytics import (
    AnalyticsBucketDTO,
    AnalyticsDayDTO,
    AnalyticsRangeDTO,
    FirstResponseDTO,
    LineAnalyticsDTO,
    MedianDTO,
)

# TDD open question 13: revisit with Peer2Peer before launch.
SUPPRESSION_THRESHOLD = 5


def line_analytics(
    db: Session, start: date, end: date, channel: Channel | None = None
) -> LineAnalyticsDTO:
    """Compute SQL aggregates for a validated, inclusive range of local opening dates.

    Missing response/close timestamps are excluded from their respective percentiles by SQL.
    Report submission dates do not affect the cohort, and retired options remain in history.
    """
    timezone = get_settings().line_timezone
    zone = ZoneInfo(timezone)
    # Convert each local midnight separately so DST days can have 23 or 25 hours.
    since = datetime.combine(start, time.min, zone).astimezone(UTC)
    until = datetime.combine(end + timedelta(days=1), time.min, zone).astimezone(UTC)
    query = select(
        Conversation.id,
        Conversation.channel,
        Conversation.opened_at,
        Conversation.first_response_at,
        Conversation.closed_at,
        Conversation.message_count,
        Conversation.opened_after_hours,
        Conversation.closed_by,
    ).where(Conversation.opened_at >= since, Conversation.opened_at < until)
    if channel is not None:
        query = query.where(Conversation.channel == channel)
    cohort = query.cte("cohort")

    response_seconds = func.extract("epoch", cohort.c.first_response_at - cohort.c.opened_at)
    duration_seconds = func.extract("epoch", cohort.c.closed_at - cohort.c.opened_at)
    summary = db.execute(
        select(
            func.count().label("total"),
            func.percentile_cont(0.5).within_group(response_seconds).label("response_median"),
            func.percentile_cont(0.9).within_group(response_seconds).label("response_p90"),
            func.percentile_cont(0.5).within_group(duration_seconds).label("duration_median"),
            func.percentile_cont(0.5).within_group(cohort.c.message_count).label("messages_median"),
            func.count().filter(cohort.c.opened_after_hours).label("after_hours"),
        ).select_from(cohort)
    ).one()

    channel_counts = db.execute(
        select(cohort.c.channel, func.count())
        .group_by(cohort.c.channel)
        .having(func.count() >= SUPPRESSION_THRESHOLD)
        .order_by(cohort.c.channel)
    )
    by_channel = {channel.value: count for channel, count in channel_counts}

    closed_by = _enum_buckets(db, cohort.c.closed_by, ClosedBy)

    reports = (
        select(
            ConversationReport.id,
            ConversationReport.outcome_id,
            ConversationReport.went_well,
            ConversationReport.wellbeing,
            ConversationReport.debrief_requested,
        )
        .join(cohort, cohort.c.id == ConversationReport.conversation_id)
        .cte("reports")
    )
    report_count, went_well_avg, wellbeing_avg, debrief_requests = db.execute(
        select(
            func.count(),
            func.avg(reports.c.went_well),
            func.avg(reports.c.wellbeing),
            func.count().filter(reports.c.debrief_requested),
        ).select_from(reports)
    ).one()
    enough_reports = report_count >= SUPPRESSION_THRESHOLD

    # Aggregate multi-selects separately: a report with several topics must count only once
    # in conversation totals, outcome counts, and the averages.
    def option_buckets(
        link: type[ConversationReportTopic] | type[ConversationReportResource],
    ) -> list[AnalyticsBucketDTO]:
        rows = db.execute(
            select(ReportOption.label, func.count())
            .select_from(reports)
            .join(link, link.report_id == reports.c.id)
            .join(ReportOption, ReportOption.id == link.option_id)
            .group_by(ReportOption.id)
            .having(func.count() >= SUPPRESSION_THRESHOLD)
            .order_by(ReportOption.display_order, ReportOption.label, ReportOption.id)
        )
        return [AnalyticsBucketDTO(label=label, count=count) for label, count in rows]

    topics = option_buckets(ConversationReportTopic)
    resources = option_buckets(ConversationReportResource)
    outcome_counts = db.execute(
        select(ReportOption.label, func.count())
        .select_from(reports)
        .join(ReportOption, ReportOption.id == reports.c.outcome_id)
        .group_by(ReportOption.id)
        .having(func.count() >= SUPPRESSION_THRESHOLD)
        .order_by(ReportOption.display_order, ReportOption.label, ReportOption.id)
    )
    outcomes = [AnalyticsBucketDTO(label=label, count=count) for label, count in outcome_counts]

    surveys = (
        select(ExitSurvey.helpfulness, ExitSurvey.feeling, ExitSurvey.use_again)
        .join(cohort, cohort.c.id == ExitSurvey.conversation_id)
        .cte("surveys")
    )
    survey_responses, helpfulness_count, helpfulness_avg = db.execute(
        select(
            func.count(), func.count(surveys.c.helpfulness), func.avg(surveys.c.helpfulness)
        ).select_from(surveys)
    ).one()

    local_day = cast(func.timezone(timezone, cohort.c.opened_at), Date)
    daily_counts = dict(db.execute(select(local_day, func.count()).group_by(local_day)).all())
    # Daily counts are deliberately unsuppressed: this is volume over time, not a
    # breakdown of who said what. Revisit separately if the suppression policy changes.
    series = [
        AnalyticsDayDTO(date=day, conversations=daily_counts.get(day, 0))
        for offset in range((end - start).days + 1)
        for day in [start + timedelta(days=offset)]
    ]
    return LineAnalyticsDTO(
        range=AnalyticsRangeDTO(start=start, end=end),
        conversations_total=summary.total,
        by_channel=by_channel,
        first_response_seconds=FirstResponseDTO(
            median=summary.response_median, p90=summary.response_p90
        ),
        duration_seconds=MedianDTO(median=summary.duration_median),
        message_count=MedianDTO(median=summary.messages_median),
        after_hours_attempts=summary.after_hours,
        closed_by=closed_by,
        topics=topics,
        resources=resources,
        outcomes=outcomes,
        went_well_avg=went_well_avg if enough_reports else None,
        wellbeing_avg=wellbeing_avg if enough_reports else None,
        debrief_requests=debrief_requests if enough_reports else None,
        survey_responses=survey_responses,
        helpfulness_avg=(helpfulness_avg if helpfulness_count >= SUPPRESSION_THRESHOLD else None),
        survey_feeling=_enum_buckets(db, surveys.c.feeling, SurveyFeeling),
        survey_use_again=_enum_buckets(db, surveys.c.use_again, SurveyUseAgain),
        series=series,
        suppression_threshold=SUPPRESSION_THRESHOLD,
    )


def _enum_buckets(
    db: Session, column: ColumnElement[Any], values: Iterable[StrEnum]
) -> list[AnalyticsBucketDTO]:
    """Counts per enum value, in the enum's order, hiding buckets under the threshold."""
    counts: dict[str, int] = {
        str(value): count
        for value, count in db.execute(
            select(column, func.count())
            .where(column.is_not(None))
            .group_by(column)
            .having(func.count() >= SUPPRESSION_THRESHOLD)
        )
    }
    return [
        AnalyticsBucketDTO(label=value.value, count=counts[value.value])
        for value in values
        if value.value in counts
    ]
