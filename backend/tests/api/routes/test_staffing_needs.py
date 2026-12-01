"""Demand next to supply: hours with open places and who would have time.

``GET /events/{id}/staffing-needs``, see ``logic.availability.staffing_needs``.
"""

import datetime as dt
from collections.abc import Callable

import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.booking import Booking
from app.models.event import Event
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from app.models.user_availability import UserAvailability

pytestmark = pytest.mark.usefixtures("clock_before_fixture_shifts")

D = dt.date(2026, 6, 11)


@pytest_asyncio.fixture
async def shift(db_session: AsyncSession, test_task: Task) -> Shift:
    row = Shift(
        task_id=test_task.id,
        title="Bar",
        date=D,
        start_time=dt.time(10, 30),
        end_time=dt.time(12),
        max_bookings=3,
    )
    db_session.add(row)
    await db_session.flush()
    return row


@pytest.mark.usefixtures("as_event_admin")
async def test_hours_with_open_places(
    async_client: AsyncClient,
    db_session: AsyncSession,
    test_event: Event,
    test_user: User,
    test_admin_user: User,
    shift: Shift,
) -> None:
    db_session.add(
        Booking(shift_id=shift.id, user_id=test_admin_user.id, status="confirmed")
    )
    # Available from 11 only: the 10 o'clock hour is not covered in full.
    db_session.add(
        UserAvailability(
            user_id=test_user.id,
            event_id=test_event.id,
            availability_type="time_range",
            default_start_time=dt.time(11),
            default_end_time=dt.time(18),
        )
    )
    await db_session.flush()

    r = await async_client.get(f"/api/v1/events/{test_event.id}/staffing-needs")
    assert r.status_code == 200, r.text
    assert r.json() == [
        {"start": "2026-06-11T10:00:00", "needed": 2, "available": 0},
        {"start": "2026-06-11T11:00:00", "needed": 2, "available": 1},
    ]


@pytest.mark.usefixtures("as_event_admin", "shift")
async def test_someone_on_another_shift_is_not_available(
    async_client: AsyncClient,
    db_session: AsyncSession,
    test_event: Event,
    test_user: User,
    test_task: Task,
) -> None:
    db_session.add(
        UserAvailability(
            user_id=test_user.id,
            event_id=test_event.id,
            availability_type="fully_available",
        )
    )
    other = Shift(
        task_id=test_task.id,
        title="Kasse",
        date=D,
        start_time=dt.time(11),
        end_time=dt.time(13),
        max_bookings=1,
    )
    db_session.add(other)
    await db_session.flush()
    db_session.add(Booking(shift_id=other.id, user_id=test_user.id, status="confirmed"))
    await db_session.flush()

    r = await async_client.get(f"/api/v1/events/{test_event.id}/staffing-needs")
    by_hour = {h["start"]: h for h in r.json()}
    assert by_hour["2026-06-11T10:00:00"]["available"] == 1
    assert by_hour["2026-06-11T11:00:00"]["available"] == 0


@pytest.mark.usefixtures("as_event_admin", "shift")
async def test_hours_gone_by_are_left_out(
    async_client: AsyncClient,
    test_event: Event,
    wall_clock: Callable[[dt.datetime], None],
) -> None:
    wall_clock(dt.datetime(2026, 6, 11, 11, 20))
    r = await async_client.get(f"/api/v1/events/{test_event.id}/staffing-needs")
    assert [h["start"] for h in r.json()] == ["2026-06-11T11:00:00"]


@pytest.mark.usefixtures("shift")
async def test_admins_only(async_client: AsyncClient, test_event: Event) -> None:
    r = await async_client.get(f"/api/v1/events/{test_event.id}/staffing-needs")
    assert r.status_code == 403
