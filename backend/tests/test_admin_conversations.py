"""Shift lead takeover and leadership conversation records (TDD 4.3.3, 4.6.6, 4.6.7)."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import events
from app.models import (
    Account,
    AccountRole,
    AuditLog,
    ClosedBy,
    Conversation,
    ConversationIntakeTopic,
    ConversationReport,
    ConversationReportResource,
    ConversationReportTopic,
    ConversationStatus,
    ExitSurvey,
    MessageSender,
    ReportOption,
    ReportOptionKind,
    SurveyFeeling,
)
from app.security.encryption import KeyPurpose, encrypt
from app.services.messages import add_message
from app.services.reports import set_notes
from app.services.shifts import start_shift
from tests.test_assignment import make_conversation
from tests.test_sessions import make_account, signed_in

NOW = datetime.now(UTC)


@pytest.fixture
def lead(db: Session) -> Account:
    account = make_account(db, email="lead@unc.edu", role=AccountRole.COORDINATOR)
    account.display_name = "Shift lead"
    return account


@pytest.fixture
def responder(db: Session) -> Account:
    account = make_account(db, email="responder@unc.edu")
    account.display_name = "Responder"
    return account


@pytest.fixture
def published(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, events.Event]]:
    sent: list[tuple[str, events.Event]] = []
    monkeypatch.setattr(events.event_bus, "publish", lambda topic, e: sent.append((topic, e)))
    return sent


def with_nickname(conversation: Conversation, name: str) -> Conversation:
    conversation.nickname_ciphertext, conversation.nickname_key_version = encrypt(
        name, KeyPurpose.MESSAGE
    )
    return conversation


def audit_actions(db: Session) -> list[str]:
    return list(db.scalars(select(AuditLog.action).order_by(AuditLog.id)))


def test_live_list_shows_every_open_conversation_and_its_responder(
    db: Session, client: TestClient, lead: Account, responder: Account
) -> None:
    active = make_conversation(db, account=responder, status=ConversationStatus.ACTIVE)
    active.label_number = 3
    with_nickname(active, "Sam")
    queued = make_conversation(db, opened_at=NOW + timedelta(seconds=1))
    queued.label_number = 4
    make_conversation(db, account=responder, status=ConversationStatus.CLOSED)
    signed_in(db, client, lead, NOW)

    response = client.get("/api/admin/live-conversations")

    assert response.status_code == 200
    assert [
        (row["label"], row["assigned_to"], row["assigned_to_me"]) for row in response.json()
    ] == [
        ("Sam · Texter 3", "Responder", False),
        ("Texter 4", None, False),
    ]
    assert str(active.texter_id) not in response.text


def test_reading_a_live_conversation_is_audited(
    db: Session, client: TestClient, lead: Account, responder: Account
) -> None:
    conversation = make_conversation(db, account=responder, status=ConversationStatus.ACTIVE)
    add_message(db, conversation, MessageSender.TEXTER, "hello", NOW)
    signed_in(db, client, lead, NOW)

    response = client.get(f"/api/admin/live-conversations/{conversation.id}")

    assert response.status_code == 200
    assert [m["body"] for m in response.json()["messages"]] == ["hello"]
    assert audit_actions(db) == ["conversation.view_live"]


def test_responders_cannot_use_coordinator_views(
    db: Session, client: TestClient, responder: Account
) -> None:
    conversation = make_conversation(db, account=responder, status=ConversationStatus.CLOSED)
    signed_in(db, client, responder, NOW)

    for path in (
        "/api/admin/live-conversations",
        f"/api/admin/live-conversations/{conversation.id}",
        "/api/admin/conversation-records",
        f"/api/admin/conversation-records/{conversation.id}",
    ):
        assert client.get(path).status_code == 403


def test_shift_lead_takes_over_a_conversation(
    db: Session,
    client: TestClient,
    lead: Account,
    responder: Account,
    published: list[tuple[str, events.Event]],
) -> None:
    conversation = make_conversation(db, account=responder, status=ConversationStatus.ACTIVE)
    start_shift(db, lead, NOW)
    signed_in(db, client, lead, NOW)

    response = client.post(f"/api/portal/conversations/{conversation.id}/take-over")

    assert response.status_code == 204
    db.refresh(conversation)
    assert conversation.assigned_account_id == lead.id
    assert conversation.status == ConversationStatus.ACTIVE
    assert (
        events.portal_topic(responder.id),
        {
            "type": events.CONVERSATION_UPDATED,
            "data": {"conversation_id": str(conversation.id), "reassigned": True},
        },
    ) in published
    assert (events.portal_topic(lead.id), events.CONVERSATION_CREATED) in [
        (topic, event["type"]) for topic, event in published
    ]
    assert audit_actions(db) == ["conversation.take_over"]
    # The lead now sees it as their own.
    assert client.get(f"/api/portal/conversations/{conversation.id}").status_code == 200


def test_takeover_needs_a_shift_and_the_coordinator_role(
    db: Session, client: TestClient, lead: Account, responder: Account
) -> None:
    conversation = make_conversation(db, status=ConversationStatus.QUEUED)
    signed_in(db, client, lead, NOW)
    assert client.post(f"/api/portal/conversations/{conversation.id}/take-over").status_code == 403

    start_shift(db, responder, NOW)
    signed_in(db, client, responder, NOW)
    response = client.post(f"/api/portal/conversations/{conversation.id}/take-over")
    assert response.status_code == 403
    assert response.json()["code"] == "coordinator_required"


def test_closed_conversations_cannot_be_taken_over(
    db: Session, client: TestClient, lead: Account
) -> None:
    conversation = make_conversation(db, status=ConversationStatus.CLOSED)
    start_shift(db, lead, NOW)
    signed_in(db, client, lead, NOW)

    response = client.post(f"/api/portal/conversations/{conversation.id}/take-over")

    assert response.status_code == 409


def _filed_record(db: Session, responder: Account) -> Conversation:
    topic = ReportOption(
        kind=ReportOptionKind.TOPIC, label="Health", display_order=0, is_active=True
    )
    resource = ReportOption(
        kind=ReportOptionKind.RESOURCE, label="CAPS", display_order=0, is_active=True
    )
    db.add_all([topic, resource])
    db.flush()
    conversation = make_conversation(db, account=responder, status=ConversationStatus.CLOSED)
    conversation.closed_by = ClosedBy.TEXTER
    conversation.has_used_before = True
    with_nickname(conversation, "Sam")
    add_message(db, conversation, MessageSender.TEXTER, "hi there", NOW)
    db.add(ConversationIntakeTopic(conversation_id=conversation.id, option_id=topic.id))
    report = ConversationReport(
        conversation_id=conversation.id,
        account_id=responder.id,
        went_well=4,
        wellbeing=2,
        debrief_requested=True,
        submitted_at=NOW,
    )
    set_notes(report, "Please check in with me")
    db.add(report)
    db.flush()
    db.add(ConversationReportTopic(report_id=report.id, option_id=topic.id))
    db.add(ConversationReportResource(report_id=report.id, option_id=resource.id))
    db.add(
        ExitSurvey(
            conversation_id=conversation.id,
            helpfulness=5,
            feeling=SurveyFeeling.BETTER,
            submitted_at=NOW,
        )
    )
    db.flush()
    return conversation


def test_record_shows_form_survey_and_transcript_and_audits_the_transcript(
    db: Session, client: TestClient, lead: Account, responder: Account
) -> None:
    conversation = _filed_record(db, responder)
    signed_in(db, client, lead, NOW)

    listing = client.get("/api/admin/conversation-records").json()
    assert listing["total"] == 1
    summary = listing["items"][0]
    assert summary["label"].startswith("Sam · Texter")
    assert summary["responder"] == "Responder"
    assert summary["has_report"] is summary["has_survey"] is summary["debrief_requested"] is True
    assert summary["transcript_available"] is True
    assert audit_actions(db) == []

    record = client.get(f"/api/admin/conversation-records/{conversation.id}").json()

    assert record["intake_topics"] == ["Health"]
    assert record["has_used_before"] is True
    assert record["report"]["topics"] == ["Health"]
    assert record["report"]["resources"] == ["CAPS"]
    assert record["report"]["outcome"] is None
    assert record["report"]["notes"] == "Please check in with me"
    assert record["report"]["wellbeing"] == 2
    assert record["survey"]["helpfulness"] == 5
    assert record["survey"]["feeling"] == "better"
    assert [m["body"] for m in record["messages"]] == ["hi there"]
    assert audit_actions(db) == ["conversation.view_transcript"]


def test_purged_record_keeps_forms_but_not_the_transcript(
    db: Session, client: TestClient, lead: Account, responder: Account
) -> None:
    conversation = _filed_record(db, responder)
    conversation.messages_purged_at = NOW
    conversation.nickname_ciphertext = None
    conversation.nickname_key_version = None
    db.flush()
    signed_in(db, client, lead, NOW)

    record = client.get(f"/api/admin/conversation-records/{conversation.id}").json()

    assert record["messages"] is None
    assert record["transcript_available"] is False
    assert record["label"].startswith("Texter")
    assert record["report"]["notes"] == "Please check in with me"
    assert audit_actions(db) == []


def test_records_can_filter_to_debrief_requests(
    db: Session, client: TestClient, lead: Account, responder: Account
) -> None:
    _filed_record(db, responder)
    make_conversation(db, account=responder, status=ConversationStatus.CLOSED)
    signed_in(db, client, lead, NOW)

    assert client.get("/api/admin/conversation-records").json()["total"] == 2
    assert (
        client.get("/api/admin/conversation-records", params={"debrief": True}).json()["total"] == 1
    )


def test_portal_view_shows_the_nickname_and_pre_chat_answers(
    db: Session, client: TestClient, responder: Account
) -> None:
    topic = ReportOption(
        kind=ReportOptionKind.TOPIC, label="Family", display_order=0, is_active=True
    )
    db.add(topic)
    db.flush()
    conversation = make_conversation(db, account=responder, status=ConversationStatus.ACTIVE)
    conversation.label_number = 2
    conversation.has_used_before = False
    with_nickname(conversation, "Alex")
    db.add(ConversationIntakeTopic(conversation_id=conversation.id, option_id=topic.id))
    start_shift(db, responder, NOW)
    signed_in(db, client, responder, NOW)

    detail = client.get(f"/api/portal/conversations/{conversation.id}").json()
    inbox = client.get("/api/portal/inbox").json()

    assert detail["label"] == "Alex · Texter 2"
    assert detail["nickname"] == "Alex"
    assert detail["intake_topics"] == ["Family"]
    assert detail["has_used_before"] is False
    assert inbox[0]["label"] == "Alex · Texter 2"
