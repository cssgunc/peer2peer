"""Post-conversation forms (TDD 4.3.2).

Notes for the shift lead are free text that may echo the conversation, so they are encrypted
like message bodies. Keep decryption here; never log them.
"""

import uuid

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.models import Conversation, ConversationReport, ConversationStatus
from app.security.encryption import KeyPurpose, decrypt, encrypt


def set_notes(report: ConversationReport, notes: str | None) -> None:
    if notes:
        report.notes_ciphertext, report.notes_key_version = encrypt(notes, KeyPurpose.MESSAGE)
    else:
        report.notes_ciphertext = None
        report.notes_key_version = None


def report_notes(report: ConversationReport) -> str | None:
    if report.notes_ciphertext is None or report.notes_key_version is None:
        return None
    return decrypt(report.notes_ciphertext, report.notes_key_version, KeyPurpose.MESSAGE)


def pending_report_count(db: Session, account_id: uuid.UUID) -> int:
    """Closed conversations assigned to the account with no form filed yet."""
    return len(
        db.scalars(
            select(Conversation.id).where(
                Conversation.assigned_account_id == account_id,
                Conversation.status == ConversationStatus.CLOSED,
                ~exists().where(ConversationReport.conversation_id == Conversation.id),
            )
        ).all()
    )
