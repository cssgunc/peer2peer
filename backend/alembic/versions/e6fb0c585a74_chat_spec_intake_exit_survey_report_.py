"""chat spec: intake, exit survey, report fields, drop escalations

Applies Peer2Peer's Nov 16 in-website chat spec (TDD 4.3.1, 4.3.2, 4.5.2).

Revision ID: e6fb0c585a74
Revises: 36fddfe55b8d
Create Date: 2026-11-30 15:54:06.749122

"""

import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e6fb0c585a74"
down_revision: str | Sequence[str] | None = "36fddfe55b8d"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Starting lists from the spec. Inserted only when a kind has no options yet, so coordinator
# edits are never overwritten.
DEFAULT_TOPICS = [
    "Academics",
    "Relationships",
    "Family",
    "Friendships or loneliness",
    "Identity",
    "Stress or anxiety",
    "Low mood",
    "Health",
    "Grief or loss",
    "Other",
]
DEFAULT_RESOURCES = ["CAPS", "988", "Crisis Text Line", "911", "Other"]


def _insert_defaults(kind: str, labels: list[str]) -> None:
    bind = op.get_bind()
    existing = bind.execute(
        sa.text("SELECT 1 FROM report_options WHERE kind = CAST(:kind AS report_option_kind)"),
        {"kind": kind},
    ).first()
    if existing is not None:
        return
    for order, label in enumerate(labels):
        bind.execute(
            sa.text(
                "INSERT INTO report_options (id, kind, label, display_order, is_active) "
                "VALUES (:id, CAST(:kind AS report_option_kind), :label, :order, true)"
            ),
            {"id": uuid.uuid4(), "kind": kind, "label": label, "order": order},
        )


def upgrade() -> None:
    """Upgrade schema."""
    # New enum values must be committed before rows can use them.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE report_option_kind ADD VALUE IF NOT EXISTS 'resource'")
        op.execute("ALTER TYPE closed_by ADD VALUE IF NOT EXISTS 'closing_time' BEFORE 'system'")

    op.create_table(
        "conversation_intake_topics",
        sa.Column("conversation_id", sa.Uuid(), nullable=False),
        sa.Column("option_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["option_id"], ["report_options.id"]),
        sa.PrimaryKeyConstraint("conversation_id", "option_id"),
    )
    op.create_table(
        "exit_surveys",
        sa.Column("conversation_id", sa.Uuid(), nullable=False),
        sa.Column("helpfulness", sa.SMALLINT(), nullable=True),
        sa.Column(
            "feeling", sa.Enum("better", "same", "worse", name="survey_feeling"), nullable=True
        ),
        sa.Column(
            "use_again",
            sa.Enum("yes", "no", "not_sure", name="survey_use_again"),
            nullable=True,
        ),
        sa.Column("comment_ciphertext", postgresql.BYTEA(), nullable=True),
        sa.Column("comment_key_version", sa.SMALLINT(), nullable=True),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.CheckConstraint(
            "(comment_ciphertext IS NULL) = (comment_key_version IS NULL)",
            name="ck_exit_surveys_comment_has_key_version",
        ),
        sa.CheckConstraint("helpfulness BETWEEN 1 AND 5", name="ck_exit_surveys_helpfulness"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("conversation_id", name="uq_exit_survey_conversation_id"),
    )
    op.create_table(
        "conversation_report_resources",
        sa.Column("report_id", sa.Uuid(), nullable=False),
        sa.Column("option_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(["option_id"], ["report_options.id"]),
        sa.ForeignKeyConstraint(["report_id"], ["conversation_reports.id"]),
        sa.PrimaryKeyConstraint("report_id", "option_id"),
    )

    # No CAPS pipeline and nothing identifying to protect, so escalation records go away.
    op.drop_index("ix_escalations_conversation_id", table_name="escalations")
    op.drop_table("escalations")
    sa.Enum(name="escalation_status").drop(op.get_bind())

    # Existing reports carry their old confidence score into both new scales.
    op.add_column("conversation_reports", sa.Column("went_well", sa.SMALLINT(), nullable=True))
    op.add_column("conversation_reports", sa.Column("wellbeing", sa.SMALLINT(), nullable=True))
    op.execute("UPDATE conversation_reports SET went_well = confidence, wellbeing = confidence")
    op.alter_column("conversation_reports", "went_well", nullable=False)
    op.alter_column("conversation_reports", "wellbeing", nullable=False)
    op.add_column(
        "conversation_reports",
        sa.Column("debrief_requested", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.alter_column("conversation_reports", "debrief_requested", server_default=None)
    op.add_column(
        "conversation_reports", sa.Column("notes_ciphertext", postgresql.BYTEA(), nullable=True)
    )
    op.add_column(
        "conversation_reports", sa.Column("notes_key_version", sa.SMALLINT(), nullable=True)
    )
    op.alter_column("conversation_reports", "outcome_id", existing_type=sa.UUID(), nullable=True)
    op.drop_constraint("ck_conversation_reports_confidence", "conversation_reports", type_="check")
    op.drop_column("conversation_reports", "confidence")
    op.create_check_constraint(
        "ck_conversation_reports_went_well", "conversation_reports", "went_well BETWEEN 1 AND 5"
    )
    op.create_check_constraint(
        "ck_conversation_reports_wellbeing", "conversation_reports", "wellbeing BETWEEN 1 AND 5"
    )
    op.create_check_constraint(
        "ck_conversation_reports_notes_have_key_version",
        "conversation_reports",
        "(notes_ciphertext IS NULL) = (notes_key_version IS NULL)",
    )

    op.add_column(
        "conversations",
        sa.Column("last_texter_message_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "conversations", sa.Column("checkin_sent_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column(
        "conversations", sa.Column("nickname_ciphertext", postgresql.BYTEA(), nullable=True)
    )
    op.add_column(
        "conversations", sa.Column("nickname_key_version", sa.SmallInteger(), nullable=True)
    )
    op.add_column("conversations", sa.Column("has_used_before", sa.Boolean(), nullable=True))
    op.create_check_constraint(
        "ck_conversations_nickname_has_key_version",
        "conversations",
        "(nickname_ciphertext IS NULL) = (nickname_key_version IS NULL)",
    )
    # Open conversations keep their inactivity clock: start it at their last student message.
    op.execute(
        """
        UPDATE conversations c SET last_texter_message_at = (
            SELECT max(m.created_at) FROM messages m
            WHERE m.conversation_id = c.id AND m.sender = 'texter'
        )
        """
    )

    _insert_defaults("topic", DEFAULT_TOPICS)
    _insert_defaults("resource", DEFAULT_RESOURCES)


def downgrade() -> None:
    """Downgrade schema.

    Postgres can't drop enum values, so `resource` and `closing_time` stay on their types.
    Rows using them are removed or remapped first so the old code never reads them.
    """
    op.execute("UPDATE conversations SET closed_by = 'system' WHERE closed_by = 'closing_time'")
    op.drop_constraint("ck_conversations_nickname_has_key_version", "conversations", type_="check")
    op.drop_column("conversations", "has_used_before")
    op.drop_column("conversations", "nickname_key_version")
    op.drop_column("conversations", "nickname_ciphertext")
    op.drop_column("conversations", "checkin_sent_at")
    op.drop_column("conversations", "last_texter_message_at")

    op.drop_constraint(
        "ck_conversation_reports_notes_have_key_version", "conversation_reports", type_="check"
    )
    op.drop_constraint("ck_conversation_reports_wellbeing", "conversation_reports", type_="check")
    op.drop_constraint("ck_conversation_reports_went_well", "conversation_reports", type_="check")
    op.add_column("conversation_reports", sa.Column("confidence", sa.SMALLINT(), nullable=True))
    op.execute("UPDATE conversation_reports SET confidence = wellbeing")
    op.alter_column("conversation_reports", "confidence", nullable=False)
    op.create_check_constraint(
        "ck_conversation_reports_confidence",
        "conversation_reports",
        "confidence BETWEEN 1 AND 5",
    )
    # Reports without an outcome can't satisfy the old NOT NULL.
    op.execute(
        "DELETE FROM conversation_report_topics WHERE report_id IN "
        "(SELECT id FROM conversation_reports WHERE outcome_id IS NULL)"
    )
    op.execute("DELETE FROM conversation_report_resources")
    op.execute("DELETE FROM conversation_reports WHERE outcome_id IS NULL")
    op.alter_column("conversation_reports", "outcome_id", existing_type=sa.UUID(), nullable=False)
    op.drop_column("conversation_reports", "notes_key_version")
    op.drop_column("conversation_reports", "notes_ciphertext")
    op.drop_column("conversation_reports", "debrief_requested")
    op.drop_column("conversation_reports", "wellbeing")
    op.drop_column("conversation_reports", "went_well")

    op.create_table(
        "escalations",
        sa.Column("conversation_id", sa.Uuid(), nullable=False),
        sa.Column("created_by_account_id", sa.Uuid(), nullable=False),
        sa.Column(
            "status",
            sa.Enum("open", "handed_off", "closed", name="escalation_status"),
            nullable=False,
        ),
        sa.Column("protected_payload", postgresql.BYTEA(), nullable=True),
        sa.Column("key_version", sa.SmallInteger(), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "(protected_payload IS NULL) = (key_version IS NULL)",
            name="ck_escalations_payload_has_key_version",
        ),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"]),
        sa.ForeignKeyConstraint(["created_by_account_id"], ["accounts.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_escalations_conversation_id", "escalations", ["conversation_id"], unique=False
    )

    op.drop_table("conversation_report_resources")
    op.drop_table("exit_surveys")
    sa.Enum(name="survey_use_again").drop(op.get_bind())
    sa.Enum(name="survey_feeling").drop(op.get_bind())
    op.drop_table("conversation_intake_topics")
    # Intake topics are gone; option rows of kind `resource` are kept only if referenced
    # nowhere, which is now always true.
    op.execute("DELETE FROM report_options WHERE kind = 'resource'")
