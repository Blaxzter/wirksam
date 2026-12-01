import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlmodel import Field

from app.models.base import Base

#: The life of a request: asked, then answered by the member or withdrawn by
#: the organisers. Only ``pending`` counts as open.
SHIFT_REQUEST_STATUSES = ("pending", "accepted", "declined", "withdrawn")


class ShiftRequest(Base, table=True):
    """An organiser asking one member to take one shift ("Anfrage").

    Accepting books the shift for the member, with every check a booking runs
    (``app/logic/booking.py``). A member who is ``open_for_assignment`` can be
    put on a shift without one (``POST /shifts/{id}/assign``).
    """

    __tablename__ = "shift_requests"  # type: ignore[assignment]
    __table_args__ = (
        sa.CheckConstraint(
            "status IN ('pending', 'accepted', 'declined', 'withdrawn')",
            name="ck_shift_requests_status",
        ),
        # One open question per person and shift; answered ones stay as history.
        sa.Index(
            "uq_shift_requests_pending",
            "shift_id",
            "user_id",
            unique=True,
            postgresql_where=sa.text("status = 'pending'"),
        ),
    )

    shift_id: uuid.UUID = Field(
        sa_column=sa.Column(
            sa.Uuid,
            sa.ForeignKey("shifts.id", ondelete="CASCADE"),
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
    # CASCADE rather than SET NULL, as on join requests: a SET NULL fired while
    # the requester's events are cascaded away re-checks shift_id against a row
    # that is already gone.
    requested_by_id: uuid.UUID = Field(
        sa_column=sa.Column(
            sa.Uuid,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    message: str | None = Field(
        default=None, sa_column=sa.Column(sa.Text, nullable=True)
    )
    status: str = Field(
        default="pending",
        sa_column=sa.Column(sa.String(16), nullable=False, server_default="pending"),
    )
    answered_at: datetime | None = Field(
        default=None, sa_column=sa.Column(sa.DateTime, nullable=True)
    )
