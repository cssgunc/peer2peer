from datetime import date as Date
from typing import Annotated, Literal

from pydantic import BaseModel, StringConstraints

from app.models.page_view import REFERRER_HOST_MAX_LENGTH, TRACKED_PATHS


class AnalyticsRangeDTO(BaseModel):
    start: Date
    end: Date


class MedianDTO(BaseModel):
    median: float | None


class FirstResponseDTO(MedianDTO):
    p90: float | None


class AnalyticsBucketDTO(BaseModel):
    label: str
    count: int


class AnalyticsDayDTO(BaseModel):
    date: Date
    conversations: int


class LineAnalyticsDTO(BaseModel):
    range: AnalyticsRangeDTO
    conversations_total: int
    by_channel: dict[str, int]
    first_response_seconds: FirstResponseDTO
    duration_seconds: MedianDTO
    message_count: MedianDTO
    after_hours_attempts: int
    closed_by: list[AnalyticsBucketDTO]
    topics: list[AnalyticsBucketDTO]
    resources: list[AnalyticsBucketDTO]
    outcomes: list[AnalyticsBucketDTO]
    # Report averages and counts are hidden until enough reports exist (suppression).
    went_well_avg: float | None
    wellbeing_avg: float | None
    debrief_requests: int | None
    # Exit survey: every survey answer is optional, so each breakdown has its own count.
    survey_responses: int
    helpfulness_avg: float | None
    survey_feeling: list[AnalyticsBucketDTO]
    survey_use_again: list[AnalyticsBucketDTO]
    series: list[AnalyticsDayDTO]
    suppression_threshold: int


class WebsiteDayDTO(BaseModel):
    date: Date
    page_views: int
    visitors: int


class WebsiteAnalyticsDTO(BaseModel):
    range: AnalyticsRangeDTO
    page_views: int
    # Visitors are counted once per day: the hash salt changes at local midnight.
    visitors: int
    visits: int
    avg_visit_seconds: float | None
    pages: list[AnalyticsBucketDTO]
    sources: list[AnalyticsBucketDTO]
    series: list[WebsiteDayDTO]
    suppression_threshold: int
    retention_days: int


class PageViewInputDTO(BaseModel):
    path: Literal[TRACKED_PATHS]  # type: ignore[valid-type]
    # The browser's URL.hostname, which is already lowercase.
    referrer_host: (
        Annotated[
            str,
            StringConstraints(
                max_length=REFERRER_HOST_MAX_LENGTH,
                pattern=r"^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$",
            ),
        ]
        | None
    ) = None
