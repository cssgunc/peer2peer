from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.jobs import purge_expired_content
from app.models import Account, AccountRole, PageView
from app.services import page_views
from app.services.page_views import RETENTION_DAYS, record_page_view, visitor_hash
from tests.test_sessions import make_account, signed_in

URL = "/api/pageviews"
ADMIN_URL = "/api/admin/analytics/website"
DATES = {"start": "2026-11-01", "end": "2026-11-03"}
# 1 PM in New York on 2026-11-01.
NOON = datetime(2026, 11, 1, 18, tzinfo=UTC)


@pytest.fixture(autouse=True)
def _fresh_salt() -> None:
    page_views.reset_salt()


@pytest.fixture
def coordinator(db: Session, client: TestClient) -> Account:
    account = make_account(db, role=AccountRole.COORDINATOR)
    signed_in(db, client, account, datetime.now(UTC))
    return account


def view(
    db: Session,
    visitor: str,
    at: datetime = NOON,
    path: str = "/",
    referrer_host: str | None = None,
) -> None:
    record_page_view(
        db, path=path, referrer_host=referrer_host, ip=visitor, user_agent="agent", now=at
    )


def stored(db: Session) -> list[PageView]:
    return list(db.scalars(select(PageView)))


def test_records_path_and_referrer_without_ip_or_user_agent(
    db: Session, client: TestClient
) -> None:
    response = client.post(
        URL,
        json={"path": "/faq", "referrer_host": "search.example.com"},
        headers={"User-Agent": "unique-agent/1.0"},
    )

    assert response.status_code == 204
    [row] = stored(db)
    assert (row.path, row.referrer_host) == ("/faq", "search.example.com")
    assert len(row.visitor_hash) == 16
    assert row.viewed_at.microsecond == 0
    values = [str(value) for value in vars(row).values()]
    assert not any("testclient" in value or "unique-agent" in value for value in values)


@pytest.mark.parametrize(
    "body",
    [
        {"path": "/text-us"},
        {"path": "/portal"},
        {"path": "/dev/chat"},
        {"path": "/faq?token=secret"},
        {"path": "/faq", "referrer_host": "https://example.com/path"},
        {"path": "/faq", "referrer_host": "-example.com"},
        {"path": "/faq", "referrer_host": "Example.com"},
        {"path": "/faq", "referrer_host": "a" * 254},
    ],
)
def test_rejects_untracked_paths_and_malformed_referrers(
    db: Session, client: TestClient, body: dict[str, str]
) -> None:
    assert client.post(URL, json=body).status_code == 422
    assert stored(db) == []


def test_rate_limits_each_client(client: TestClient) -> None:
    for _ in range(30):
        assert client.post(URL, json={"path": "/"}).status_code == 204
    assert client.post(URL, json={"path": "/"}).status_code == 429


def test_visitor_hash_is_stable_within_a_day_and_changes_after_local_midnight() -> None:
    # 11:30 PM and 11:59 PM in New York on 2026-11-01, then 12:01 AM on 2026-11-02.
    evening = datetime(2026, 11, 2, 4, 30, tzinfo=UTC)
    first = visitor_hash("203.0.113.9", "agent", evening)

    assert visitor_hash("203.0.113.9", "agent", evening + timedelta(minutes=29)) == first
    assert visitor_hash("203.0.113.10", "agent", evening) != first
    assert visitor_hash("203.0.113.9", "other", evening) != first
    assert visitor_hash("203.0.113.9", "agent", evening + timedelta(minutes=31)) != first


def test_visitor_hash_is_not_derivable_without_the_salt() -> None:
    first = visitor_hash("203.0.113.9", "agent", NOON)
    page_views.reset_salt()

    assert visitor_hash("203.0.113.9", "agent", NOON) != first


def test_requires_a_coordinator(db: Session, client: TestClient) -> None:
    assert client.get(ADMIN_URL, params=DATES).status_code == 401
    signed_in(db, client, make_account(db), datetime.now(UTC))
    assert client.get(ADMIN_URL, params=DATES).status_code == 403


@pytest.mark.usefixtures("coordinator")
def test_summarizes_views_visitors_visits_and_daily_series(db: Session, client: TestClient) -> None:
    # Visitor a: two views 10 minutes apart, then a new visit after a 40-minute gap.
    view(db, "a", NOON, "/")
    view(db, "a", NOON + timedelta(minutes=10), "/faq")
    view(db, "a", NOON + timedelta(minutes=50), "/about")
    # Visitor b: a single view, which counts as a zero-second visit.
    view(db, "b", NOON, "/faq")
    # Out of range on either side, in local time.
    view(db, "c", datetime(2026, 11, 1, 3, 59, tzinfo=UTC))
    view(db, "c", datetime(2026, 11, 4, 5, tzinfo=UTC))
    # The next local day.
    view(db, "a", NOON + timedelta(days=1), "/resources")

    response = client.get(ADMIN_URL, params=DATES)

    assert response.status_code == 200
    body = response.json()
    assert body["page_views"] == 5
    # a and b on day one, a again (with a new salt) on day two.
    assert body["visitors"] == 3
    assert body["visits"] == 4
    assert body["avg_visit_seconds"] == pytest.approx(600 / 4)
    assert body["pages"] == [
        {"label": "/", "count": 1},
        {"label": "/about", "count": 1},
        {"label": "/contact", "count": 0},
        {"label": "/faq", "count": 2},
        {"label": "/resources", "count": 1},
    ]
    assert body["series"] == [
        {"date": "2026-11-01", "page_views": 4, "visitors": 2},
        {"date": "2026-11-02", "page_views": 1, "visitors": 1},
        {"date": "2026-11-03", "page_views": 0, "visitors": 0},
    ]
    assert body["retention_days"] == RETENTION_DAYS


@pytest.mark.usefixtures("coordinator")
def test_hides_sources_with_fewer_than_five_visitors(db: Session, client: TestClient) -> None:
    for index in range(5):
        view(db, f"search-{index}", referrer_host="search.example.com")
    for index in range(4):
        # Repeat views from one visitor don't lift a source over the threshold.
        view(db, "rare", NOON + timedelta(minutes=index), referrer_host="rare.example.com")
    for index in range(3):
        view(db, f"rare-{index}", referrer_host="rare.example.com")

    body = client.get(ADMIN_URL, params=DATES).json()

    assert body["sources"] == [{"label": "search.example.com", "count": 5}]
    assert body["suppression_threshold"] == 5


@pytest.mark.usefixtures("coordinator")
def test_empty_range_has_no_average(client: TestClient) -> None:
    body = client.get(ADMIN_URL, params=DATES).json()

    assert (body["page_views"], body["visits"], body["avg_visit_seconds"]) == (0, 0, None)


def test_purge_drops_page_views_past_retention(db: Session) -> None:
    now = datetime(2026, 11, 7, 18, tzinfo=UTC)
    cutoff = now - timedelta(days=RETENTION_DAYS)
    view(db, "old", cutoff - timedelta(seconds=1))
    view(db, "kept", cutoff)

    purge_expired_content(db, now)

    assert [row.viewed_at for row in stored(db)] == [cutoff]
