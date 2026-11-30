"""A cancellation shortly before the start tells the people in charge.

``shift.cancelled_late``: see ``logic/notifications/availability_triggers.py``.
"""

import datetime as dt
from collections.abc import Callable
from typing import Any

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.routes import bookings as bookings_routes
from app.logic.notifications.availability_triggers import (
    _late_cancel_recipients,  # pyright: ignore[reportPrivateUsage]
    is_late_cancellation,
)
from app.models.booking import Booking
from app.models.event import Event
from app.models.shift import Shift
from app.models.task import Task
from app.models.task_manager import TaskManager
from app.models.user import User

D = dt.date(2026, 6, 11)


class TestIsLate:
    def test_within_a_day_before_the_start(self) -> None:
        now = dt.datetime(2026, 6, 10, 12, 0)
        assert is_late_cancellation(D, dt.time(10), dt.time(12), now)

    def test_two_days_ahead_is_not(self) -> None:
        now = dt.datetime(2026, 6, 9, 9, 0)
        assert not is_late_cancellation(D, dt.time(10), dt.time(12), now)

    def test_running_shift_is(self) -> None:
        now = dt.datetime(2026, 6, 11, 11, 0)
        assert is_late_cancellation(D, dt.time(10), dt.time(12), now)

    def test_ended_shift_is_not(self) -> None:
        now = dt.datetime(2026, 6, 11, 13, 0)
        assert not is_late_cancellation(D, dt.time(10), dt.time(12), now)


@pytest_asyncio.fixture
async def booking(
    db_session: AsyncSession, test_task: Task, test_user: User
) -> Booking:
    shift = Shift(
        task_id=test_task.id,
        title="Bar",
        date=D,
        start_time=dt.time(10),
        end_time=dt.time(12),
        max_bookings=2,
    )
    db_session.add(shift)
    await db_session.flush()
    row = Booking(shift_id=shift.id, user_id=test_user.id, status="confirmed")
    db_session.add(row)
    await db_session.flush()
    return row


@pytest.fixture
def queued(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    async def _record(**kwargs: Any) -> None:
        calls.append(kwargs)

    async def _quiet(**_: Any) -> None:
        return None

    monkeypatch.setattr(bookings_routes, "dispatch_shift_cancelled_late", _record)
    monkeypatch.setattr(bookings_routes, "dispatch_booking_cancelled_by_user", _quiet)
    return calls


class TestCancelRoute:
    async def test_late_cancel_is_reported(
        self,
        async_client: AsyncClient,
        booking: Booking,
        test_user: User,
        queued: list[dict[str, Any]],
        wall_clock: Callable[[dt.datetime], None],
    ) -> None:
        wall_clock(dt.datetime(2026, 6, 10, 18, 0))
        r = await async_client.delete(f"/api/v1/bookings/{booking.id}")
        assert r.status_code == 200, r.text
        assert queued == [
            {
                "shift_id": booking.shift_id,
                "cancelled_by_id": test_user.id,
                "owner_id": test_user.id,
                "name": test_user.name,
            }
        ]

    async def test_early_cancel_is_not(
        self,
        async_client: AsyncClient,
        booking: Booking,
        queued: list[dict[str, Any]],
        wall_clock: Callable[[dt.datetime], None],
    ) -> None:
        wall_clock(dt.datetime(2026, 6, 1, 9, 0))
        r = await async_client.delete(f"/api/v1/bookings/{booking.id}")
        assert r.status_code == 200
        assert queued == []

    async def test_cancel_by_patch_too(
        self,
        async_client: AsyncClient,
        booking: Booking,
        queued: list[dict[str, Any]],
        wall_clock: Callable[[dt.datetime], None],
    ) -> None:
        wall_clock(dt.datetime(2026, 6, 11, 8, 0))
        r = await async_client.patch(
            f"/api/v1/bookings/{booking.id}", json={"status": "cancelled"}
        )
        assert r.status_code == 200, r.text
        assert len(queued) == 1


class TestRecipients:
    async def test_people_in_charge_first(
        self,
        db_session: AsyncSession,
        test_task: Task,
        test_event: Event,
        test_user: User,
        test_event_admin_user: User,
        test_outsider_user: User,
    ) -> None:
        db_session.add(
            TaskManager(task_id=test_task.id, user_id=test_event_admin_user.id)
        )
        # A row left behind by someone who is no longer a member counts for nothing.
        db_session.add(TaskManager(task_id=test_task.id, user_id=test_outsider_user.id))
        await db_session.flush()
        got = await _late_cancel_recipients(
            db_session, test_task, test_event, test_user.id
        )
        assert got == [test_event_admin_user.id]

    async def test_else_the_event_admins_but_not_who_cancelled(
        self,
        db_session: AsyncSession,
        test_task: Task,
        test_event: Event,
        test_admin_user: User,
        test_event_admin_user: User,
    ) -> None:
        got = await _late_cancel_recipients(
            db_session, test_task, test_event, test_event_admin_user.id
        )
        assert got == [test_admin_user.id]


class TestFreeCount:
    async def test_who_just_cancelled_is_not_counted(
        self,
        db_session: AsyncSession,
        test_event: Event,
        test_task: Task,
        test_user: User,
        booking: Booking,
    ) -> None:
        from app.logic.availability import free_for_shift
        from app.models.user_availability import UserAvailability

        db_session.add(
            UserAvailability(
                user_id=test_user.id,
                event_id=test_event.id,
                availability_type="fully_available",
            )
        )
        booking.status = "cancelled"
        await db_session.flush()
        shift = await db_session.get(Shift, booking.shift_id)
        assert shift is not None
        free = await free_for_shift(
            db_session, event=test_event, task=test_task, shift=shift
        )
        without_them = await free_for_shift(
            db_session,
            event=test_event,
            task=test_task,
            shift=shift,
            leave_out=test_user.id,
        )
        assert free == 1
        assert without_them == 0
