import uuid
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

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
from app.services.assignment import eligible_responders
from app.services.reports import report_notes
from app.services.shifts import get_open_shift, start_shift
from app.services.site_settings import set_setting
from tests.test_assignment import make_conversation
from tests.test_sessions import make_account, signed_in


def report_url(conversation: Conversation) -> str:
    return f"/api/portal/conversations/{conversation.id}/report"


def make_option(db: Session, kind: ReportOptionKind, *, is_active: bool = True) -> ReportOption:
    option = ReportOption(kind=kind, label=f"{kind} option", display_order=0, is_active=is_active)
    db.add(option)
    db.flush()
    return option


@pytest.fixture
def topic(db: Session) -> ReportOption:
    return make_option(db, ReportOptionKind.TOPIC)


@pytest.fixture
def outcome(db: Session) -> ReportOption:
    return make_option(db, ReportOptionKind.OUTCOME)


@pytest.fixture
def account(db: Session) -> Account:
    return make_account(db)


def closed_conversation(db: Session, account: Account) -> Conversation:
    return make_conversation(db, account=account, status=ConversationStatus.CLOSED)


def report_body(
    topic_ids: list[uuid.UUID],
    outcome_id: uuid.UUID | None = None,
    **extra: object,
) -> dict[str, object]:
    return {
        "topic_ids": [str(topic_id) for topic_id in topic_ids],
        "outcome_id": str(outcome_id) if outcome_id else None,
        "went_well": 4,
        "wellbeing": 3,
        **extra,
    }


def test_valid_report_is_saved_with_its_topics(
    db: Session,
    client: TestClient,
    account: Account,
    topic: ReportOption,
    outcome: ReportOption,
) -> None:
    other_topic = make_option(db, ReportOptionKind.TOPIC)
    conversation = closed_conversation(db, account)
    signed_in(db, client, account, datetime.now(UTC))

    response = client.post(
        report_url(conversation), json=report_body([topic.id, other_topic.id], outcome.id)
    )

    assert response.status_code == 201
    report = db.scalars(
        select(ConversationReport).where(ConversationReport.conversation_id == conversation.id)
    ).one()
    assert report.account_id == account.id
    assert report.outcome_id == outcome.id
    assert report.went_well == 4
    assert report.wellbeing == 3
    assert report.debrief_requested is False
    assert report.notes_ciphertext is None
    assert set(
        db.scalars(
            select(ConversationReportTopic.option_id).where(
                ConversationReportTopic.report_id == report.id
            )
        )
    ) == {topic.id, other_topic.id}


def test_retired_option_is_rejected(
    db: Session,
    client: TestClient,
    account: Account,
    topic: ReportOption,
    outcome: ReportOption,
) -> None:
    retired = make_option(db, ReportOptionKind.TOPIC, is_active=False)
    conversation = closed_conversation(db, account)
    signed_in(db, client, account, datetime.now(UTC))

    response = client.post(
        report_url(conversation), json=report_body([topic.id, retired.id], outcome.id)
    )

    assert response.status_code == 422
    assert response.json()["code"] == "invalid_option"


def test_outcome_id_as_topic_is_rejected(
    db: Session, client: TestClient, account: Account, outcome: ReportOption
) -> None:
    conversation = closed_conversation(db, account)
    signed_in(db, client, account, datetime.now(UTC))

    response = client.post(report_url(conversation), json=report_body([outcome.id], outcome.id))

    assert response.status_code == 422
    assert response.json()["code"] == "invalid_option"


def test_duplicate_report_gives_409(
    db: Session,
    client: TestClient,
    account: Account,
    topic: ReportOption,
    outcome: ReportOption,
) -> None:
    conversation = closed_conversation(db, account)
    signed_in(db, client, account, datetime.now(UTC))
    body = report_body([topic.id], outcome.id)

    assert client.post(report_url(conversation), json=body).status_code == 201
    response = client.post(report_url(conversation), json=body)

    assert response.status_code == 409
    assert response.json()["code"] == "report_exists"


def test_someone_elses_conversation_gives_404(
    db: Session,
    client: TestClient,
    account: Account,
    topic: ReportOption,
    outcome: ReportOption,
) -> None:
    other = make_account(db, email="other@unc.edu")
    conversation = closed_conversation(db, other)
    signed_in(db, client, account, datetime.now(UTC))

    response = client.post(report_url(conversation), json=report_body([topic.id], outcome.id))

    assert response.status_code == 404


def test_open_conversation_cannot_be_reported(
    db: Session,
    client: TestClient,
    account: Account,
    topic: ReportOption,
    outcome: ReportOption,
) -> None:
    conversation = make_conversation(db, account=account, status=ConversationStatus.ACTIVE)
    signed_in(db, client, account, datetime.now(UTC))

    response = client.post(report_url(conversation), json=report_body([topic.id], outcome.id))

    assert response.status_code == 404


def test_resources_debrief_and_notes_are_saved_without_an_outcome(
    db: Session, client: TestClient, account: Account, topic: ReportOption
) -> None:
    resource = make_option(db, ReportOptionKind.RESOURCE)
    conversation = closed_conversation(db, account)
    signed_in(db, client, account, datetime.now(UTC))

    response = client.post(
        report_url(conversation),
        json=report_body(
            [topic.id],
            resource_ids=[str(resource.id)],
            debrief_requested=True,
            notes="  Hard one tonight  ",
        ),
    )

    assert response.status_code == 201
    report = db.scalars(select(ConversationReport)).one()
    assert report.outcome_id is None
    assert report.debrief_requested is True
    assert report.notes_ciphertext is not None
    assert b"Hard one" not in report.notes_ciphertext
    assert report_notes(report) == "Hard one tonight"
    assert db.scalars(select(ConversationReportResource.option_id)).all() == [resource.id]


def test_topic_given_as_a_resource_is_rejected(
    db: Session, client: TestClient, account: Account, topic: ReportOption
) -> None:
    conversation = closed_conversation(db, account)
    signed_in(db, client, account, datetime.now(UTC))

    response = client.post(
        report_url(conversation), json=report_body([topic.id], resource_ids=[str(topic.id)])
    )

    assert response.status_code == 422
    assert response.json()["code"] == "invalid_option"


@pytest.mark.parametrize("field", ["went_well", "wellbeing"])
@pytest.mark.parametrize("value", [0, 6, None])
def test_scales_must_be_one_to_five(
    db: Session,
    client: TestClient,
    account: Account,
    topic: ReportOption,
    field: str,
    value: object,
) -> None:
    conversation = closed_conversation(db, account)
    signed_in(db, client, account, datetime.now(UTC))

    body = report_body([topic.id])
    body[field] = value
    response = client.post(report_url(conversation), json=body)

    assert response.status_code == 422


def test_unfiled_report_does_not_block_assignment(db: Session, account: Account) -> None:
    now = datetime.now(UTC)
    start_shift(db, account, now)
    closed_conversation(db, account)

    assert eligible_responders(db, now) == [account]


def test_unfiled_report_blocks_ending_the_shift_until_filed(
    db: Session, client: TestClient, account: Account, topic: ReportOption
) -> None:
    now = datetime.now(UTC)
    start_shift(db, account, now)
    closed = closed_conversation(db, account)
    signed_in(db, client, account, now)

    blocked = client.post("/api/portal/shift/end")
    assert blocked.status_code == 409
    assert blocked.json()["code"] == "reports_pending"
    assert get_open_shift(db, account.id) is not None

    assert client.post(report_url(closed), json=report_body([topic.id])).status_code == 201
    assert client.post("/api/portal/shift/end").status_code == 204
    assert get_open_shift(db, account.id) is None


def test_shift_can_end_with_unfiled_reports_when_setting_is_off(
    db: Session, client: TestClient, account: Account
) -> None:
    now = datetime.now(UTC)
    set_setting(db, "report_required", False, None)
    start_shift(db, account, now)
    closed_conversation(db, account)
    signed_in(db, client, account, now)

    assert client.post("/api/portal/shift/end").status_code == 204
