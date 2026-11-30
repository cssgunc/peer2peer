"""Cookieless website analytics from our own table (TDD 4.6.9).

A visitor hash is an HMAC of the client IP and user agent under a random salt. The salt lives
only in this process's memory and is replaced at local midnight, so once a day ends nobody,
including us, can recompute its hashes from an IP. We run a single backend instance (TDD 4.2);
a restart starts a new salt, which only counts that day's returning visitors twice.
"""

import hashlib
import hmac
import secrets
import threading
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import Date, cast, delete, distinct, func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.page_view import TRACKED_PATHS, VISITOR_HASH_BYTES, PageView
from app.schemas.analytics import (
    AnalyticsBucketDTO,
    AnalyticsRangeDTO,
    WebsiteAnalyticsDTO,
    WebsiteDayDTO,
)
from app.services.analytics import SUPPRESSION_THRESHOLD

RETENTION_DAYS = 90
# A gap longer than this between one visitor's page views starts a new visit.
VISIT_GAP = timedelta(minutes=30)

_salt_lock = threading.Lock()
_salt: tuple[date, bytes] | None = None


def _daily_salt(today: date) -> bytes:
    global _salt
    with _salt_lock:
        if _salt is None or _salt[0] != today:
            _salt = (today, secrets.token_bytes(32))
        return _salt[1]


def reset_salt() -> None:
    global _salt
    with _salt_lock:
        _salt = None


def visitor_hash(ip: str, user_agent: str, now: datetime) -> bytes:
    today = now.astimezone(ZoneInfo(get_settings().line_timezone)).date()
    message = f"{ip}\n{user_agent}".encode()
    digest = hmac.new(_daily_salt(today), message, hashlib.sha256).digest()
    return digest[:VISITOR_HASH_BYTES]


def record_page_view(
    db: Session,
    *,
    path: str,
    referrer_host: str | None,
    ip: str,
    user_agent: str,
    now: datetime | None = None,
) -> None:
    """Store one page view. The IP and user agent go into the hash and are then discarded."""
    now = (now or datetime.now(UTC)).replace(microsecond=0)
    db.add(
        PageView(
            path=path,
            referrer_host=referrer_host,
            visitor_hash=visitor_hash(ip, user_agent, now),
            viewed_at=now,
        )
    )
    db.flush()


def purge_page_views(db: Session, now: datetime) -> None:
    db.execute(delete(PageView).where(PageView.viewed_at < now - timedelta(days=RETENTION_DAYS)))


def website_analytics(db: Session, start: date, end: date) -> WebsiteAnalyticsDTO:
    """Aggregate page views for an inclusive range of local dates."""
    timezone = get_settings().line_timezone
    zone = ZoneInfo(timezone)
    since = datetime.combine(start, time.min, zone).astimezone(UTC)
    until = datetime.combine(end + timedelta(days=1), time.min, zone).astimezone(UTC)
    views = (
        select(PageView).where(PageView.viewed_at >= since, PageView.viewed_at < until).cte("views")
    )
    local_day = cast(func.timezone(timezone, views.c.viewed_at), Date)
    # Hashes never repeat across days, so a visitor-day is just a distinct hash.
    page_view_total, visitor_total = db.execute(
        select(func.count(), func.count(distinct(views.c.visitor_hash)))
    ).one()

    # Number each visitor's views into visits wherever the gap exceeds VISIT_GAP.
    previous = func.lag(views.c.viewed_at).over(
        partition_by=views.c.visitor_hash, order_by=views.c.viewed_at
    )
    starts = select(
        views.c.visitor_hash,
        views.c.viewed_at,
        func.coalesce(views.c.viewed_at - previous > VISIT_GAP, True).label("is_start"),
    ).subquery()
    numbered = select(
        starts.c.visitor_hash,
        starts.c.viewed_at,
        func.count()
        .filter(starts.c.is_start)
        .over(partition_by=starts.c.visitor_hash, order_by=starts.c.viewed_at)
        .label("visit"),
    ).subquery()
    visits = (
        select(
            func.extract(
                "epoch", func.max(numbered.c.viewed_at) - func.min(numbered.c.viewed_at)
            ).label("seconds")
        )
        .group_by(numbered.c.visitor_hash, numbered.c.visit)
        .subquery()
    )
    # One-page visits count as zero seconds: we have no event for when someone leaves.
    visit_total, avg_visit_seconds = db.execute(
        select(func.count(), func.avg(visits.c.seconds))
    ).one()

    page_counts: dict[str, int] = dict(
        db.execute(select(views.c.path, func.count()).group_by(views.c.path)).all()
    )
    pages = [
        AnalyticsBucketDTO(label=path, count=page_counts.get(path, 0)) for path in TRACKED_PATHS
    ]

    # A rare referrer could point to one person, so hide sources with few visitors.
    visitors = func.count(distinct(views.c.visitor_hash))
    source_counts = db.execute(
        select(views.c.referrer_host, visitors)
        .where(views.c.referrer_host.is_not(None))
        .group_by(views.c.referrer_host)
        .having(visitors >= SUPPRESSION_THRESHOLD)
        .order_by(visitors.desc(), views.c.referrer_host)
    )
    sources = [AnalyticsBucketDTO(label=host, count=count) for host, count in source_counts]

    daily = {
        day: (count, unique)
        for day, count, unique in db.execute(
            select(local_day, func.count(), func.count(distinct(views.c.visitor_hash))).group_by(
                local_day
            )
        )
    }
    series = [
        WebsiteDayDTO(
            date=day, page_views=daily.get(day, (0, 0))[0], visitors=daily.get(day, (0, 0))[1]
        )
        for offset in range((end - start).days + 1)
        for day in [start + timedelta(days=offset)]
    ]
    return WebsiteAnalyticsDTO(
        range=AnalyticsRangeDTO(start=start, end=end),
        page_views=page_view_total,
        visitors=visitor_total,
        visits=visit_total,
        avg_visit_seconds=avg_visit_seconds,
        pages=pages,
        sources=sources,
        series=series,
        suppression_threshold=SUPPRESSION_THRESHOLD,
        retention_days=RETENTION_DAYS,
    )
