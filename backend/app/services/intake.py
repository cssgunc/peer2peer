"""Pre-chat answers (TDD 4.3.1) and the label responders see.

The nickname is student-written, so it is encrypted like a message body and deleted with the
messages. Keep decryption here so every use of it is easy to find. Never log it.
"""

import uuid
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import AppError
from app.models import (
    Conversation,
    ConversationIntakeTopic,
    ReportOption,
    ReportOptionKind,
)
from app.security.encryption import KeyPurpose, decrypt, encrypt

NICKNAME_MAX_LENGTH = 40


def validate_topics(db: Session, topic_ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
    """Topics must be active topic options; raises 422 otherwise."""
    topic_ids = set(topic_ids)
    if topic_ids:
        valid = set(
            db.scalars(
                select(ReportOption.id).where(
                    ReportOption.id.in_(topic_ids),
                    ReportOption.kind == ReportOptionKind.TOPIC,
                    ReportOption.is_active.is_(True),
                )
            )
        )
        if valid != topic_ids:
            raise AppError(422, "invalid_option", "Choose topics from the list.")
    return topic_ids


def set_intake(
    db: Session,
    conversation: Conversation,
    *,
    topic_ids: Iterable[uuid.UUID],
    nickname: str | None,
    has_used_before: bool | None,
) -> None:
    """Store the optional answers. Check topics with `validate_topics` first."""
    if nickname:
        conversation.nickname_ciphertext, conversation.nickname_key_version = encrypt(
            nickname, KeyPurpose.MESSAGE
        )
    conversation.has_used_before = has_used_before
    db.flush()
    db.add_all(
        ConversationIntakeTopic(conversation_id=conversation.id, option_id=option_id)
        for option_id in set(topic_ids)
    )
    db.flush()


def nickname(conversation: Conversation) -> str | None:
    return decrypt_nickname(conversation.nickname_ciphertext, conversation.nickname_key_version)


def decrypt_nickname(ciphertext: bytes | None, key_version: int | None) -> str | None:
    if ciphertext is None or key_version is None:
        return None
    return decrypt(ciphertext, key_version, KeyPurpose.MESSAGE)


def clear_nickname(conversation: Conversation) -> None:
    conversation.nickname_ciphertext = None
    conversation.nickname_key_version = None


def intake_topic_labels(db: Session, conversation_id: uuid.UUID) -> list[str]:
    return list(
        db.scalars(
            select(ReportOption.label)
            .join(ConversationIntakeTopic, ConversationIntakeTopic.option_id == ReportOption.id)
            .where(ConversationIntakeTopic.conversation_id == conversation_id)
            .order_by(ReportOption.display_order, ReportOption.id)
        )
    )


def conversation_label(label_number: int | None, nickname: str | None = None) -> str:
    """ "Texter 4", or "Sam · Texter 4" when the student gave a nickname."""
    base = "Texter" if label_number is None else f"Texter {label_number}"
    return f"{nickname} · {base}" if nickname else base
