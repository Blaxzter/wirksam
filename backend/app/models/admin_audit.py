import uuid
from datetime import datetime
from typing import Any

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from app.logic import clock

#: Widths of the free-text columns. ``app/logic/admin/audit.py::record`` cuts
#: a longer value to fit, because an event name or a rejection reason has no
#: such limit of its own, and a failed audit insert would roll back the very
#: action it records.
ACTOR_LABEL_MAX = 64
TARGET_LABEL_MAX = 200
REASON_MAX = 500


def _now() -> datetime:
    # Looked up at call time, so a test that freezes ``clock.utc_now`` also
    # freezes the stamp the view dedupe and the audit list compare against.
    return clock.utc_now()


class AdminAudit(SQLModel, table=True):
    """One thing a platform superadmin did, or one look at personal data.

    Append-only: the migration adds a trigger that refuses every UPDATE,
    DELETE and TRUNCATE, and the API has no endpoint that would try. That is a
    guard against application bugs, not against a database superuser, who owns
    the table and could disable the trigger.

    Not a ``Base`` model: an append-only row needs no uuid id and no
    ``updated_at`` (the ``StorageDeletion`` pattern). There are deliberately
    **no foreign keys**, in or out. Deleting a user or an event, the sandbox
    purge and ``/testing/reset`` therefore never touch an audit row, and never
    run into the trigger. What a row has to show after its actor or target is
    gone is denormalised onto it (``actor_label``, ``target_label``), as
    ``models/CLAUDE.md`` says to do rather than reach for ``SET NULL``.

    Written only through ``app/logic/admin/audit.py`` (``record`` /
    ``record_view``). Never store a search text, an email, a phone number, a
    list guest's name or any other returned value here.
    """

    __tablename__ = "admin_audit"  # type: ignore[assignment]
    __table_args__ = (
        sa.Index("ix_admin_audit_created_at", "created_at"),
        sa.Index("ix_admin_audit_actor_created", "actor_id", "created_at"),
        sa.Index(
            "ix_admin_audit_target_created", "target_type", "target_id", "created_at"
        ),
        sa.Index("ix_admin_audit_action_created", "action", "created_at"),
    )

    id: int | None = Field(
        default=None,
        sa_column=sa.Column(sa.BigInteger, sa.Identity(), primary_key=True),
    )
    created_at: datetime = Field(
        default_factory=_now,
        sa_column=sa.Column(
            sa.DateTime,
            nullable=False,
            server_default=sa.text("timezone('utc', now())"),
        ),
        description="When it happened (naive UTC)",
    )
    actor_id: uuid.UUID = Field(
        sa_column=sa.Column(sa.Uuid, nullable=False),
        description="The superadmin who acted. No foreign key on purpose",
    )
    actor_label: str = Field(
        sa_column=sa.Column(sa.String(ACTOR_LABEL_MAX), nullable=False),
        description="The actor's initials at the time, readable after the account is gone",
    )
    action: str = Field(
        sa_column=sa.Column(sa.String(48), nullable=False),
        description=(
            "One of AdminAuditAction (app/logic/admin/audit.py). No CHECK, so a "
            "new action needs no migration"
        ),
    )
    target_type: str | None = Field(
        default=None,
        sa_column=sa.Column(sa.String(32), nullable=True),
        description="event, user, list_guest, user_list, report or session",
    )
    target_id: uuid.UUID | None = Field(
        default=None,
        sa_column=sa.Column(sa.Uuid, nullable=True),
        description="Id of the target. No foreign key on purpose",
    )
    target_label: str | None = Field(
        default=None,
        sa_column=sa.Column(sa.String(TARGET_LABEL_MAX), nullable=True),
        description=(
            "Snapshot of the target's name: an event's name, a user's abbreviated "
            "label, always NULL for a list guest"
        ),
    )
    reason: str | None = Field(
        default=None,
        sa_column=sa.Column(sa.String(REASON_MAX), nullable=True),
        description="Why, as the superadmin gave it",
    )
    confirmed_by_password: bool = Field(
        default=False,
        sa_column=sa.Column(sa.Boolean, nullable=False, server_default=sa.false()),
        description="Whether the action passed the re-authentication gate",
    )
    details: dict[str, Any] = Field(
        default_factory=dict,
        sa_column=sa.Column(JSONB, nullable=False, server_default="{}"),
        description="Structured, non-personal context",
    )
