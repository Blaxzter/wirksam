"""Help calls and who they went to.

Queries only; sending, answering and ending a call is
``app/logic/help_requests.py``.
"""

import uuid
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.logic import clock
from app.models.event import Event
from app.models.help_request import HelpRequest, HelpRequestRecipient
from app.models.shift import Shift
from app.models.task import Task


@dataclass(frozen=True)
class CallToUser:
    """A call that went to one user, with their answer so far."""

    call: HelpRequest
    recipient: HelpRequestRecipient
    shift: Shift
    task: Task
    event: Event


class CRUDHelpRequest:
    async def get(
        self, session: AsyncSession, call_id: uuid.UUID, *, for_update: bool = False
    ) -> HelpRequest | None:
        query = select(HelpRequest).where(col(HelpRequest.id) == call_id)
        if for_update:
            query = query.with_for_update()
        return (await session.execute(query)).scalar_one_or_none()

    async def open_with_shifts(
        self, session: AsyncSession, *, task_id: uuid.UUID
    ) -> list[tuple[HelpRequest, Shift]]:
        """The task's calls nobody ended early, with their shifts. Whether a
        shift has ended is the caller's to judge, on the event's clock."""
        result = await session.execute(
            select(HelpRequest, Shift)
            .join(Shift, col(Shift.id) == col(HelpRequest.shift_id))
            .where(
                col(HelpRequest.task_id) == task_id, col(HelpRequest.status) == "open"
            )
        )
        return [(c, s) for c, s in result.all()]

    async def list_for_task(
        self, session: AsyncSession, *, task_id: uuid.UUID
    ) -> list[tuple[HelpRequest, Shift]]:
        """Every call of the task, newest first, with its shift."""
        result = await session.execute(
            select(HelpRequest, Shift)
            .join(Shift, col(Shift.id) == col(HelpRequest.shift_id))
            .where(col(HelpRequest.task_id) == task_id)
            .order_by(col(HelpRequest.created_at).desc())
        )
        return [(c, s) for c, s in result.all()]

    async def add_recipients(
        self, session: AsyncSession, *, call_id: uuid.UUID, user_ids: list[uuid.UUID]
    ) -> None:
        for user_id in user_ids:
            session.add(HelpRequestRecipient(help_request_id=call_id, user_id=user_id))
        await session.flush()

    async def recipient(
        self, session: AsyncSession, *, call_id: uuid.UUID, user_id: uuid.UUID
    ) -> HelpRequestRecipient | None:
        result = await session.execute(
            select(HelpRequestRecipient).where(
                col(HelpRequestRecipient.help_request_id) == call_id,
                col(HelpRequestRecipient.user_id) == user_id,
            )
        )
        return result.scalar_one_or_none()

    async def responses_of(
        self, session: AsyncSession, *, user_id: uuid.UUID, call_ids: list[uuid.UUID]
    ) -> dict[uuid.UUID, str | None]:
        """``{call_id: answer}`` for the calls among ``call_ids`` that went to
        the user; an unanswered one maps to None."""
        if not call_ids:
            return {}
        result = await session.execute(
            select(
                col(HelpRequestRecipient.help_request_id),
                col(HelpRequestRecipient.response),
            ).where(
                col(HelpRequestRecipient.user_id) == user_id,
                col(HelpRequestRecipient.help_request_id).in_(call_ids),
            )
        )
        return {row[0]: row[1] for row in result.all()}

    async def answer_counts(
        self, session: AsyncSession, call_ids: list[uuid.UUID]
    ) -> dict[uuid.UUID, dict[str | None, int]]:
        """``{call_id: {None: unanswered, "accepted": n, "declined": n}}``."""
        if not call_ids:
            return {}
        result = await session.execute(
            select(
                col(HelpRequestRecipient.help_request_id),
                col(HelpRequestRecipient.response),
                func.count(),
            )
            .where(col(HelpRequestRecipient.help_request_id).in_(call_ids))
            .group_by(
                col(HelpRequestRecipient.help_request_id),
                col(HelpRequestRecipient.response),
            )
        )
        out: dict[uuid.UUID, dict[str | None, int]] = {}
        for call_id, response, count in result.all():
            out.setdefault(call_id, {})[response] = count
        return out

    async def open_for_user(
        self, session: AsyncSession, *, user_id: uuid.UUID
    ) -> list[CallToUser]:
        """Calls that went to the user and nobody ended early, newest first."""
        result = await session.execute(
            select(HelpRequest, HelpRequestRecipient, Shift, Task, Event)
            .join(
                HelpRequestRecipient,
                col(HelpRequestRecipient.help_request_id) == col(HelpRequest.id),
            )
            .join(Shift, col(Shift.id) == col(HelpRequest.shift_id))
            .join(Task, col(Task.id) == col(HelpRequest.task_id))
            .join(Event, col(Event.id) == col(HelpRequest.event_id))
            .where(
                col(HelpRequestRecipient.user_id) == user_id,
                col(HelpRequest.status) == "open",
            )
            .order_by(col(HelpRequest.created_at).desc())
        )
        return [CallToUser(c, r, s, t, e) for c, r, s, t, e in result.all()]

    async def is_help_shift(
        self, session: AsyncSession, *, shift_id: uuid.UUID
    ) -> bool:
        """Whether the shift was added by a help call."""
        result = await session.execute(
            select(col(HelpRequest.id)).where(col(HelpRequest.shift_id) == shift_id)
        )
        return result.first() is not None

    async def mark_accepted(
        self, session: AsyncSession, *, shift_id: uuid.UUID, user_id: uuid.UUID
    ) -> None:
        """Record a yes from the user to the call behind ``shift_id``, if the
        call went to them, however they booked it."""
        result = await session.execute(
            select(HelpRequestRecipient)
            .join(
                HelpRequest,
                col(HelpRequest.id) == col(HelpRequestRecipient.help_request_id),
            )
            .where(
                col(HelpRequest.shift_id) == shift_id,
                col(HelpRequestRecipient.user_id) == user_id,
            )
        )
        for recipient in result.scalars().all():
            if recipient.response != "accepted":
                recipient.response = "accepted"
                recipient.responded_at = clock.utc_now()
        await session.flush()


help_request = CRUDHelpRequest()
