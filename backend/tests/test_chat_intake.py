"""The pre-chat form, waiting, and the student's exit survey (TDD 4.3.1, 4.6.2)."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Account,
    ClosedBy,
    Conversation,
    ConversationIntakeTopic,
    ConversationStatus,
    ExitSurvey,
    ReportOption,
    ReportOptionKind,
    Shift,
    SurveyFeeling,
    SurveyUseAgain,
)
from app.services.intake import nickname
from app.services.surveys import survey_comment
from tests.test_sessions import make_account

START = "/api/chat/conversation"
SURVEY = "/api/chat/survey"


@pytest.fixture
def responder(db: Session) -> Account:
    now = datetime.now(UTC)
    account = make_account(db, email="intake-responder@unc.edu")
    db.add(Shift(account_id=account.id, started_at=now, last_heartbeat_at=now))
    db.commit()
    return account


def make_topic(db: Session, label: str, *, order: int = 0, active: bool = True) -> ReportOption:
    option = ReportOption(
        kind=ReportOptionKind.TOPIC, label=label, display_order=order, is_active=active
    )
    db.add(option)
    db.flush()
    return option


def new_token(client: TestClient) -> dict[str, str]:
    response = client.post("/api/chat/sessions")
    assert response.status_code == 201
    return {"Authorization": f"Bearer {response.json()['token']}"}


def test_topics_lists_active_topics_in_order_without_a_token(
    db: Session, client: TestClient
) -> None:
    second = make_topic(db, "Family", order=2)
    first = make_topic(db, "Academics", order=1)
    make_topic(db, "Retired", active=False)
    db.add(
        ReportOption(kind=ReportOptionKind.RESOURCE, label="988", display_order=0, is_active=True)
    )
    db.commit()

    response = client.get("/api/chat/topics")

    assert response.status_code == 200
    assert response.json() == [
        {"id": str(first.id), "label": "Academics"},
        {"id": str(second.id), "label": "Family"},
    ]


def test_pre_chat_form_opens_and_assigns_the_conversation(
    db: Session, client: TestClient, responder: Account
) -> None:
    topic = make_topic(db, "Stress or anxiety")
    db.commit()
    headers = new_token(client)

    response = client.post(
        START,
        headers=headers,
        json={
            "is_unc_student": True,
            "topic_ids": [str(topic.id)],
            "nickname": "  Sam  ",
            "has_used_before": False,
        },
    )

    assert response.status_code == 201
    assert response.json()["status"] == "active"
    assert response.json()["messages"] == []
    conversation = db.scalars(select(Conversation)).one()
    assert conversation.assigned_account_id == responder.id
    assert conversation.has_used_before is False
    assert conversation.last_texter_message_at == conversation.opened_at
    assert nickname(conversation) == "Sam"
    assert conversation.nickname_ciphertext is not None
    assert b"Sam" not in conversation.nickname_ciphertext
    assert db.scalars(select(ConversationIntakeTopic.option_id)).all() == [topic.id]


def test_only_the_student_answer_is_required(
    db: Session, client: TestClient, responder: Account
) -> None:
    response = client.post(START, headers=new_token(client), json={"is_unc_student": True})

    assert response.status_code == 201
    conversation = db.scalars(select(Conversation)).one()
    assert conversation.nickname_ciphertext is None
    assert conversation.has_used_before is None


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"is_unc_student": False},
        {"is_unc_student": True, "nickname": "x" * 41},
        {"is_unc_student": True, "unexpected": "field"},
    ],
)
def test_invalid_pre_chat_answers_are_rejected(
    db: Session, client: TestClient, body: dict[str, object]
) -> None:
    response = client.post(START, headers=new_token(client), json=body)

    assert response.status_code == 422
    assert db.scalars(select(Conversation)).all() == []


def test_unknown_or_retired_topics_are_rejected(db: Session, client: TestClient) -> None:
    retired = make_topic(db, "Retired", active=False)
    db.commit()

    response = client.post(
        START,
        headers=new_token(client),
        json={"is_unc_student": True, "topic_ids": [str(retired.id)]},
    )

    assert response.status_code == 422
    assert response.json()["code"] == "invalid_option"
    assert db.scalars(select(Conversation)).all() == []


def test_opening_while_offline_gets_the_after_hours_reply(db: Session, client: TestClient) -> None:
    response = client.post(START, headers=new_token(client), json={"is_unc_student": True})

    assert response.status_code == 201
    payload = response.json()
    assert payload["status"] == "closed"
    assert payload["closed_by"] == "system"
    assert [message["sender"] for message in payload["messages"]] == ["system"]


def test_messages_need_an_open_conversation(client: TestClient) -> None:
    response = client.post("/api/chat/messages", headers=new_token(client), json={"body": "hello?"})

    assert response.status_code == 409
    assert response.json()["code"] == "no_open_conversation"


def _open_and_end(client: TestClient) -> dict[str, str]:
    headers = new_token(client)
    assert client.post(START, headers=headers, json={"is_unc_student": True}).status_code == 201
    assert client.post("/api/chat/conversation/end", headers=headers).status_code == 204
    return headers


def test_survey_is_stored_after_the_student_ends_the_chat(
    db: Session, client: TestClient, responder: Account
) -> None:
    headers = _open_and_end(client)

    response = client.post(
        SURVEY,
        headers=headers,
        json={
            "helpfulness": 4,
            "feeling": "better",
            "use_again": "not_sure",
            "comment": "  Thank you  ",
        },
    )

    assert response.status_code == 204
    survey = db.scalars(select(ExitSurvey)).one()
    assert survey.helpfulness == 4
    assert survey.feeling == SurveyFeeling.BETTER
    assert survey.use_again == SurveyUseAgain.NOT_SURE
    assert survey.comment_ciphertext is not None
    assert b"Thank" not in survey.comment_ciphertext
    assert survey_comment(survey) == "Thank you"
    # The token stays revoked for everything else.
    assert client.get(START, headers=headers).status_code == 401


def test_survey_can_be_filed_only_once(client: TestClient, responder: Account) -> None:
    headers = _open_and_end(client)

    assert client.post(SURVEY, headers=headers, json={"helpfulness": 5}).status_code == 204
    again = client.post(SURVEY, headers=headers, json={"helpfulness": 1})

    assert again.status_code == 409
    assert again.json()["code"] == "survey_exists"


def test_skipped_survey_stores_nothing(db: Session, client: TestClient, responder: Account) -> None:
    headers = _open_and_end(client)

    assert client.post(SURVEY, headers=headers, json={}).status_code == 204
    assert db.scalars(select(ExitSurvey)).all() == []


def test_survey_waits_for_the_conversation_to_end(client: TestClient, responder: Account) -> None:
    headers = new_token(client)
    client.post(START, headers=headers, json={"is_unc_student": True})

    response = client.post(SURVEY, headers=headers, json={"helpfulness": 3})

    assert response.status_code == 409
    assert response.json()["code"] == "conversation_open"


def test_survey_after_an_automatic_close_shows_in_the_conversation(
    db: Session, client: TestClient, responder: Account
) -> None:
    headers = new_token(client)
    client.post(START, headers=headers, json={"is_unc_student": True})
    conversation = db.scalars(select(Conversation)).one()
    conversation.status = ConversationStatus.CLOSED
    conversation.closed_by = ClosedBy.INACTIVITY
    conversation.closed_at = datetime.now(UTC)
    db.commit()

    assert client.post(SURVEY, headers=headers, json={"use_again": "yes"}).status_code == 204
    payload = client.get(START, headers=headers).json()
    assert payload["closed_by"] == "inactivity"
    assert payload["survey_submitted"] is True


@pytest.mark.parametrize(
    "body", [{"helpfulness": 0}, {"helpfulness": 6}, {"comment": "x" * 301}, {"feeling": "meh"}]
)
def test_invalid_survey_answers_are_rejected(
    client: TestClient, responder: Account, body: dict[str, object]
) -> None:
    response = client.post(SURVEY, headers=_open_and_end(client), json=body)

    assert response.status_code == 422


def test_survey_closes_a_day_after_the_conversation(
    db: Session, client: TestClient, responder: Account
) -> None:
    headers = _open_and_end(client)
    conversation = db.scalars(select(Conversation)).one()
    conversation.closed_at = datetime.now(UTC) - timedelta(days=2)
    db.commit()

    response = client.post(SURVEY, headers=headers, json={"helpfulness": 3})

    assert response.status_code == 409
    assert response.json()["code"] == "survey_closed"


def test_survey_needs_a_valid_token(client: TestClient) -> None:
    assert client.post(SURVEY, json={}).status_code == 401
    assert (
        client.post(SURVEY, headers={"Authorization": "Bearer unknown"}, json={}).status_code == 401
    )
