"""Shift requests: an organiser asking one member to take one shift.

Queries only; who may ask and what answering does is
``app/logic/shift_requests.py``.
"""

import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased
from sqlmodel import col

from app.logic import clock
from app.models.event import Event
from app.models.shift import Shift
from app.models.shift_request import ShiftRequest
from app.models.task import Task
from app.models.user import User


@dataclass(frozen=True)
class RequestWithNames:
    """A request with the names of the member asked and of whoever asked."""

    request: ShiftRequest
    user_name: str | None
    requested_by_name: str | None


@dataclass(frozen=True)
class PendingForUser:
    """A request waiting for its member's answer, with what they need to decide."""

    request: ShiftRequest
    shift: Shift
    task: Task
    event: Event
    requested_by_name: str | None


class CRUDShiftRequest:
    async def get(
        self, session: AsyncSession, request_id: uuid.UUID, *, for_update: bool = False
    ) -> ShiftRequest | None:
        query = select(ShiftRequest).where(col(ShiftRequest.id) == request_id)
        if for_update:
            query = query.with_for_update()
        return (await session.execute(query)).scalar_one_or_none()

    async def create_pending(
        self,
        session: AsyncSession,
        *,
        shift_id: uuid.UUID,
        user_id: uuid.UUID,
        requested_by_id: uuid.UUID,
        message: str | None,
    ) -> ShiftRequest | None:
        """A new pending request; None when the member already has one for
        this shift (``uq_shift_requests_pending``)."""
        row = ShiftRequest(
            shift_id=shift_id,
            user_id=user_id,
            requested_by_id=requested_by_id,
            message=message,
        )
        try:
            async with session.begin_nested():
                session.add(row)
                await session.flush()
        except IntegrityError as exc:
            if "uq_shift_requests_pending" in str(exc.orig):
                return None
            raise
        return row

    async def answer(
        self, session: AsyncSession, row: ShiftRequest, status: str
    ) -> None:
        """Close a pending request as ``accepted``, ``declined`` or ``withdrawn``."""
        row.status = status
        row.answered_at = clock.utc_now()
        await session.flush()

    async def close_pending(
        self,
        session: AsyncSession,
        *,
        shift_id: uuid.UUID,
        user_id: uuid.UUID,
        status: str,
    ) -> None:
        """Close the member's open request for the shift, if there is one."""
        result = await session.execute(
            select(ShiftRequest).where(
                col(ShiftRequest.shift_id) == shift_id,
                col(ShiftRequest.user_id) == user_id,
                col(ShiftRequest.status) == "pending",
            )
        )
        for row in result.scalars().all():
            await self.answer(session, row, status)

    async def pending_user_ids(
        self, session: AsyncSession, *, shift_id: uuid.UUID
    ) -> set[uuid.UUID]:
        result = await session.execute(
            select(col(ShiftRequest.user_id)).where(
                col(ShiftRequest.shift_id) == shift_id,
                col(ShiftRequest.status) == "pending",
            )
        )
        return set(result.scalars().all())

    async def list_for_shift(
        self, session: AsyncSession, *, shift_id: uuid.UUID
    ) -> list[RequestWithNames]:
        """Every request for the shift, newest first."""
        asked, requester = aliased(User), aliased(User)
        result = await session.execute(
            select(ShiftRequest, col(asked.name), col(requester.name))
            .join(asked, col(asked.id) == col(ShiftRequest.user_id))
            .join(requester, col(requester.id) == col(ShiftRequest.requested_by_id))
            .where(col(ShiftRequest.shift_id) == shift_id)
            .order_by(col(ShiftRequest.created_at).desc())
        )
        return [RequestWithNames(r, u, q) for r, u, q in result.all()]

    async def with_names(
        self, session: AsyncSession, row: ShiftRequest
    ) -> RequestWithNames:
        user = await session.get(User, row.user_id)
        requester = await session.get(User, row.requested_by_id)
        return RequestWithNames(
            row,
            user.name if user else None,
            requester.name if requester else None,
        )

    async def pending_for_user(
        self, session: AsyncSession, *, user_id: uuid.UUID
    ) -> list[PendingForUser]:
        """The user's unanswered requests on published tasks, soonest shift first.

        Whether the shift is over, or the user still a member, is the caller's
        to judge.
        """
        requester = aliased(User)
        result = await session.execute(
            select(ShiftRequest, Shift, Task, Event, col(requester.name))
            .join(Shift, col(Shift.id) == col(ShiftRequest.shift_id))
            .join(Task, col(Task.id) == col(Shift.task_id))
            .join(Event, col(Event.id) == col(Task.event_id))
            .join(requester, col(requester.id) == col(ShiftRequest.requested_by_id))
            .where(
                col(ShiftRequest.user_id) == user_id,
                col(ShiftRequest.status) == "pending",
                col(Task.status) == "published",
            )
            .order_by(col(Shift.date), col(Shift.start_time))
        )
        return [PendingForUser(r, s, t, e, n) for r, s, t, e, n in result.all()]


shift_request = CRUDShiftRequest()
