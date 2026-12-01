import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlmodel import Field

from app.models.base import Base


class HelpRequest(Base, table=True):
    """A help call from a task ("Hilfe anfordern", ``app/logic/help_requests.py``).

    The call is an ordinary shift on the task (``shift_id``), from the moment it
    was sent, plus the people it was sent to (``help_request_recipients``).
    Helping is booking that shift, so hours, vouchers and reminders work as for
    any other. A call is over when its shift ends; ``status`` only records that
    it was ended early.
    """

    __tablename__ = "help_requests"  # type: ignore[assignment]
    __table_args__ = (
        sa.CheckConstraint(
            "status IN ('open', 'cancelled')", name="ck_help_requests_status"
        ),
    )

    event_id: uuid.UUID = Field(
        sa_column=sa.Column(
            sa.Uuid,
            sa.ForeignKey("events.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    task_id: uuid.UUID = Field(
        sa_column=sa.Column(
            sa.Uuid,
            sa.ForeignKey("tasks.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    shift_id: uuid.UUID = Field(
        sa_column=sa.Column(
            sa.Uuid,
            sa.ForeignKey("shifts.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        )
    )
    # CASCADE, not SET NULL: see ShiftRequest.requested_by_id.
    requested_by_id: uuid.UUID = Field(
        sa_column=sa.Column(
            sa.Uuid,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    needed: int = Field(sa_column=sa.Column(sa.Integer, nullable=False))
    message: str | None = Field(
        default=None, sa_column=sa.Column(sa.Text, nullable=True)
    )
    include_unregistered: bool = Field(
        default=False,
        sa_column=sa.Column(
            sa.Boolean, nullable=False, server_default=sa.text("false")
        ),
        description="Also asked members who have entered no availability.",
    )
    status: str = Field(
        default="open",
        sa_column=sa.Column(sa.String(16), nullable=False, server_default="open"),
    )
    closed_at: datetime | None = Field(
        default=None, sa_column=sa.Column(sa.DateTime, nullable=True)
    )


class HelpRequestRecipient(Base, table=True):
    """One member a help call went to, and their answer (NULL until they give one)."""

    __tablename__ = "help_request_recipients"  # type: ignore[assignment]
    __table_args__ = (
        sa.UniqueConstraint(
            "help_request_id", "user_id", name="uq_help_request_recipient"
        ),
        sa.CheckConstraint(
            "response IS NULL OR response IN ('accepted', 'declined')",
            name="ck_help_request_recipients_response",
        ),
    )

    help_request_id: uuid.UUID = Field(
        sa_column=sa.Column(
            sa.Uuid,
            sa.ForeignKey("help_requests.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    user_id: uuid.UUID = Field(
        sa_column=sa.Column(
            sa.Uuid,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    response: str | None = Field(
        default=None, sa_column=sa.Column(sa.String(16), nullable=True)
    )
    responded_at: datetime | None = Field(
        default=None, sa_column=sa.Column(sa.DateTime, nullable=True)
    )
