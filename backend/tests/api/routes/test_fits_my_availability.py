"""Shifts say whether they fit the caller's own availability.

``my_availability`` on ``GET /shifts/{id}`` and the dashboard's open shifts,
and ``task.published`` skipping members with no time for any of its shifts.
"""

import datetime as dt

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.logic.availability import without_time_for_task
from app.models.event import Event
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from app.models.user_availability import UserAvailability, UserAvailabilityDate

pytestmark = pytest.mark.usefixtures("clock_before_fixture_shifts")

D = dt.date(2026, 6, 11)


@pytest_asyncio.fixture
async def shift(db_session: AsyncSession, test_task: Task) -> Shift:
    row = Shift(
        task_id=test_task.id,
        title="Bar",
        date=D,
        start_time=dt.time(10),
        end_time=dt.time(12),
        max_bookings=2,
    )
    db_session.add(row)
    await db_session.flush()
    return row


async def _only_mornings(db: AsyncSession, user: User, event: Event) -> None:
    avail = UserAvailability(
        user_id=user.id, event_id=event.id, availability_type="specific_dates"
    )
    db.add(avail)
    await db.flush()
    db.add(
        UserAvailabilityDate(
            availability_id=avail.id,
            slot_date=D,
            start_time=dt.time(8),
            end_time=dt.time(11),
        )
    )
    await db.flush()


class TestShiftRead:
    async def test_nothing_entered_says_nothing(
        self, async_client: AsyncClient, shift: Shift
    ) -> None:
        r = await async_client.get(f"/api/v1/shifts/{shift.id}")
        assert r.status_code == 200
        assert r.json()["my_availability"] is None

    async def test_partial(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_user: User,
        test_event: Event,
        shift: Shift,
    ) -> None:
        await _only_mornings(db_session, test_user, test_event)
        r = await async_client.get(f"/api/v1/shifts/{shift.id}")
        assert r.json()["my_availability"] == "partial"


class TestTaskPublished:
    async def test_members_without_time_are_left_out(
        self,
        db_session: AsyncSession,
        test_user: User,
        test_event: Event,
        test_task: Task,
        shift: Shift,
    ) -> None:
        avail = UserAvailability(
            user_id=test_user.id,
            event_id=test_event.id,
            availability_type="time_range",
            default_start_time=dt.time(18),
            default_end_time=dt.time(22),
        )
        db_session.add(avail)
        await db_session.flush()
        got = await without_time_for_task(
            db_session, event_id=test_event.id, task_id=test_task.id
        )
        assert got == {test_user.id}

    async def test_some_time_is_enough(
        self,
        db_session: AsyncSession,
        test_user: User,
        test_event: Event,
        test_task: Task,
        shift: Shift,
    ) -> None:
        await _only_mornings(db_session, test_user, test_event)
        got = await without_time_for_task(
            db_session, event_id=test_event.id, task_id=test_task.id
        )
        assert got == set()

    async def test_no_shifts_no_filter(
        self,
        db_session: AsyncSession,
        test_user: User,
        test_event: Event,
        test_task: Task,
    ) -> None:
        await _only_mornings(db_session, test_user, test_event)
        got = await without_time_for_task(
            db_session, event_id=test_event.id, task_id=test_task.id
        )
        assert got == set()
