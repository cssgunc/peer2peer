"""The student's exit survey (TDD 4.3.1). The comment is student-written free text, so it is
encrypted like a message body. Keep decryption here; never log the comment.
"""

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import AppError
from app.models import Conversation, ConversationStatus, ExitSurvey, SurveyFeeling, SurveyUseAgain
from app.security.encryption import KeyPurpose, decrypt, encrypt


def submit_survey(
    db: Session,
    conversation: Conversation,
    now: datetime,
    *,
    helpfulness: int | None,
    feeling: SurveyFeeling | None,
    use_again: SurveyUseAgain | None,
    comment: str | None,
) -> ExitSurvey | None:
    """Store the survey once per closed conversation. An all-blank survey stores nothing."""
    if conversation.status != ConversationStatus.CLOSED:
        raise AppError(409, "conversation_open", "The survey opens once the conversation ends.")
    if db.scalar(select(ExitSurvey.id).where(ExitSurvey.conversation_id == conversation.id)):
        raise AppError(409, "survey_exists", "This survey was already submitted.")
    comment = comment or None
    if helpfulness is None and feeling is None and use_again is None and comment is None:
        return None
    survey = ExitSurvey(
        conversation_id=conversation.id,
        helpfulness=helpfulness,
        feeling=feeling,
        use_again=use_again,
        submitted_at=now,
    )
    if comment is not None:
        survey.comment_ciphertext, survey.comment_key_version = encrypt(comment, KeyPurpose.MESSAGE)
    db.add(survey)
    db.flush()
    return survey


def survey_comment(survey: ExitSurvey) -> str | None:
    if survey.comment_ciphertext is None or survey.comment_key_version is None:
        return None
    return decrypt(survey.comment_ciphertext, survey.comment_key_version, KeyPurpose.MESSAGE)
