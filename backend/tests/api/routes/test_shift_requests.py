"""Suggestions for a shift, asking a member for it, and putting one on it.

See ``app/api/routes/shift_requests.py`` and
docs/plans/2026-11-29-availability-in-use.md.
"""

import datetime as dt
from collections.abc import Callable

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.models.booking import Booking
from app.models.event import Event
from app.models.event_membership import EventMembership
from app.models.shift import Shift
from app.models.shift_request import ShiftRequest
from app.models.task import Task
from app.models.user import User
from app.models.user_availability import UserAvailability, UserAvailabilityDate
from tests.fixtures.client import act_as

pytestmark = pytest.mark.usefixtures("clock_before_fixture_shifts")


@pytest_asyncio.fixture
async def shift(db_session: AsyncSession, test_task: Task) -> Shift:
    row = Shift(
        task_id=test_task.id,
        title="Bar",
        date=dt.date(2026, 6, 11),
        start_time=dt.time(10, 0),
        end_time=dt.time(12, 0),
        max_bookings=3,
    )
    db_session.add(row)
    await db_session.flush()
    return row


@pytest_asyncio.fixture
async def other_member(db_session: AsyncSession, test_event: Event) -> User:
    user = User(
        subject="local|other-member",
        email="other@example.com",
        name="Olga Other",
        email_verified=True,
        roles=[],
        is_active=True,
    )
    db_session.add(user)
    await db_session.flush()
    db_session.add(
        EventMembership(user_id=user.id, event_id=test_event.id, role="member")
    )
    await db_session.flush()
    return user


async def _available(
    db: AsyncSession,
    user: User,
    event: Event,
    *,
    open_for_assignment: bool = False,
    dates: list[tuple[dt.date, dt.time | None, dt.time | None]] | None = None,
) -> UserAvailability:
    avail = UserAvailability(
        user_id=user.id,
        event_id=event.id,
        availability_type="specific_dates" if dates is not None else "fully_available",
        open_for_assignment=open_for_assignment,
    )
    db.add(avail)
    await db.flush()
    for day, start, end in dates or []:
        db.add(
            UserAvailabilityDate(
                availability_id=avail.id, slot_date=day, start_time=start, end_time=end
            )
        )
    await db.flush()
    return avail


async def _book(db: AsyncSession, user: User, shift: Shift) -> Booking:
    booking = Booking(shift_id=shift.id, user_id=user.id, status="confirmed")
    db.add(booking)
    await db.flush()
    return booking


class TestCandidates:
    async def test_free_member_first_with_verdicts(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_user: User,
        other_member: User,
        shift: Shift,
        test_task: Task,
        as_event_admin: None,
    ):
        await _available(db_session, test_user, test_event, open_for_assignment=True)
        # Olga said only the morning, and is on another shift then.
        await _available(
            db_session,
            other_member,
            test_event,
            dates=[(shift.date, dt.time(8), dt.time(11))],
        )
        busy = Shift(
            task_id=test_task.id,
            title="Kasse",
            date=shift.date,
            start_time=dt.time(9),
            end_time=dt.time(11),
        )
        db_session.add(busy)
        await db_session.flush()
        await _book(db_session, other_member, busy)

        r = await async_client.get(f"/api/v1/shifts/{shift.id}/candidates")
        assert r.status_code == 200, r.text
        rows = {c["user_id"]: c for c in r.json()}
        assert r.json()[0]["user_id"] == str(test_user.id)

        mine = rows[str(test_user.id)]
        assert mine["coverage"] == "full"
        assert mine["is_free"] is True
        assert mine["open_for_assignment"] is True

        olga = rows[str(other_member.id)]
        assert olga["coverage"] == "partial"
        assert olga["busy_with"]["title"] == "Kasse"
        assert olga["busy_with"]["task_name"] == test_task.name
        assert olga["is_free"] is False

    async def test_no_availability_is_unknown(
        self,
        async_client: AsyncClient,
        test_user: User,
        shift: Shift,
        as_event_admin: None,
    ):
        r = await async_client.get(f"/api/v1/shifts/{shift.id}/candidates")
        rows = {c["user_id"]: c for c in r.json()}
        assert rows[str(test_user.id)]["coverage"] == "unknown"
        assert rows[str(test_user.id)]["is_free"] is False

    async def test_booked_member_is_marked_not_free(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_user: User,
        shift: Shift,
        as_event_admin: None,
    ):
        await _available(db_session, test_user, test_event)
        await _book(db_session, test_user, shift)
        r = await async_client.get(f"/api/v1/shifts/{shift.id}/candidates")
        mine = next(c for c in r.json() if c["user_id"] == str(test_user.id))
        assert mine["is_booked"] is True
        assert mine["is_free"] is False
        assert mine["busy_with"] is None  # its own shift is no clash

    async def test_plain_member_cannot_see_them(
        self, async_client: AsyncClient, shift: Shift
    ):
        r = await async_client.get(f"/api/v1/shifts/{shift.id}/candidates")
        assert r.status_code == 403
        assert r.json()["code"] == "task.forbidden"

    async def test_person_in_charge_can(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        other_member: User,
        test_task: Task,
        shift: Shift,
    ):
        from app.models.task_manager import TaskManager

        db_session.add(TaskManager(task_id=test_task.id, user_id=other_member.id))
        await db_session.flush()
        with act_as(app, other_member):
            r = await async_client.get(f"/api/v1/shifts/{shift.id}/candidates")
        assert r.status_code == 200


class TestAssign:
    async def test_needs_open_for_assignment(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_user: User,
        shift: Shift,
        as_event_admin: None,
    ):
        await _available(db_session, test_user, test_event)
        r = await async_client.post(
            f"/api/v1/shifts/{shift.id}/assign", json={"user_id": str(test_user.id)}
        )
        assert r.status_code == 403
        assert r.json()["code"] == "shift_request.not_open_for_assignment"

    async def test_books_the_member_and_closes_their_request(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_user: User,
        test_event_admin_user: User,
        shift: Shift,
        as_event_admin: None,
    ):
        await _available(db_session, test_user, test_event, open_for_assignment=True)
        pending = ShiftRequest(
            shift_id=shift.id,
            user_id=test_user.id,
            requested_by_id=test_event_admin_user.id,
        )
        db_session.add(pending)
        await db_session.flush()

        r = await async_client.post(
            f"/api/v1/shifts/{shift.id}/assign", json={"user_id": str(test_user.id)}
        )
        assert r.status_code == 201, r.text
        assert r.json()["user_id"] == str(test_user.id)
        await db_session.refresh(pending)
        assert pending.status == "accepted"

    async def test_runs_the_booking_checks_for_the_member(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_user: User,
        test_task: Task,
        shift: Shift,
        as_event_admin: None,
    ):
        await _available(db_session, test_user, test_event, open_for_assignment=True)
        clash = Shift(
            task_id=test_task.id,
            title="Kasse",
            date=shift.date,
            start_time=dt.time(11),
            end_time=dt.time(13),
        )
        db_session.add(clash)
        await db_session.flush()
        await _book(db_session, test_user, clash)
        r = await async_client.post(
            f"/api/v1/shifts/{shift.id}/assign", json={"user_id": str(test_user.id)}
        )
        assert r.status_code == 409
        assert r.json()["code"] == "booking.time_conflict"

    async def test_outsider_is_not_a_member(
        self,
        async_client: AsyncClient,
        test_outsider_user: User,
        shift: Shift,
        as_event_admin: None,
    ):
        r = await async_client.post(
            f"/api/v1/shifts/{shift.id}/assign",
            json={"user_id": str(test_outsider_user.id)},
        )
        assert r.status_code == 404
        assert r.json()["code"] == "shift_request.not_member"

    async def test_draft_task_refused(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_user: User,
        test_task: Task,
        shift: Shift,
        as_event_admin: None,
    ):
        await _available(db_session, test_user, test_event, open_for_assignment=True)
        test_task.status = "draft"
        await db_session.flush()
        r = await async_client.post(
            f"/api/v1/shifts/{shift.id}/assign", json={"user_id": str(test_user.id)}
        )
        assert r.status_code == 403
        assert r.json()["code"] == "task.not_published"


class TestRequests:
    async def _ask(
        self, app: FastAPI, client: AsyncClient, admin: User, shift: Shift, user: User
    ):
        with act_as(app, admin):
            return await client.post(
                f"/api/v1/shifts/{shift.id}/requests",
                json={"user_id": str(user.id), "message": "  Kannst du?  "},
            )

    async def test_ask_list_accept(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_user: User,
        test_event_admin_user: User,
        shift: Shift,
    ):
        r = await self._ask(app, async_client, test_event_admin_user, shift, test_user)
        assert r.status_code == 201, r.text
        assert r.json()["message"] == "Kannst du?"
        assert r.json()["requested_by_name"] == test_event_admin_user.name
        request_id = r.json()["id"]

        # Asked twice while unanswered.
        again = await self._ask(
            app, async_client, test_event_admin_user, shift, test_user
        )
        assert again.status_code == 409
        assert again.json()["code"] == "shift_request.already_pending"

        mine = await async_client.get("/api/v1/shift-requests/me")
        assert [m["id"] for m in mine.json()] == [request_id]
        assert mine.json()[0]["shift"]["open_places"] == 3

        accepted = await async_client.post(
            f"/api/v1/shift-requests/{request_id}/accept"
        )
        assert accepted.status_code == 200, accepted.text
        booking = (
            await db_session.execute(
                select(Booking).where(
                    col(Booking.shift_id) == shift.id,
                    col(Booking.user_id) == test_user.id,
                )
            )
        ).scalar_one()
        assert booking.status == "confirmed"

        answered = await async_client.post(
            f"/api/v1/shift-requests/{request_id}/accept"
        )
        assert answered.status_code == 409
        assert answered.json()["code"] == "shift_request.answered"
        assert (await async_client.get("/api/v1/shift-requests/me")).json() == []

    async def test_decline(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_user: User,
        test_event_admin_user: User,
        shift: Shift,
    ):
        r = await self._ask(app, async_client, test_event_admin_user, shift, test_user)
        declined = await async_client.post(
            f"/api/v1/shift-requests/{r.json()['id']}/decline"
        )
        assert declined.status_code == 204
        row = await db_session.get(ShiftRequest, r.json()["id"])
        assert row is not None and row.status == "declined"

    async def test_only_the_member_answers(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        test_user: User,
        other_member: User,
        test_event_admin_user: User,
        shift: Shift,
    ):
        r = await self._ask(app, async_client, test_event_admin_user, shift, test_user)
        with act_as(app, other_member):
            stolen = await async_client.post(
                f"/api/v1/shift-requests/{r.json()['id']}/accept"
            )
        assert stolen.status_code == 404

    async def test_withdraw_by_organiser(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        test_user: User,
        test_event_admin_user: User,
        shift: Shift,
    ):
        r = await self._ask(app, async_client, test_event_admin_user, shift, test_user)
        # The member cannot withdraw it.
        refused = await async_client.delete(f"/api/v1/shift-requests/{r.json()['id']}")
        assert refused.status_code == 403
        with act_as(app, test_event_admin_user):
            gone = await async_client.delete(f"/api/v1/shift-requests/{r.json()['id']}")
            listed = await async_client.get(f"/api/v1/shifts/{shift.id}/requests")
        assert gone.status_code == 204
        assert listed.json()[0]["status"] == "withdrawn"
        assert (await async_client.get("/api/v1/shift-requests/me")).json() == []

    async def test_already_booked(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_user: User,
        test_event_admin_user: User,
        shift: Shift,
    ):
        await _book(db_session, test_user, shift)
        r = await self._ask(app, async_client, test_event_admin_user, shift, test_user)
        assert r.status_code == 409
        assert r.json()["code"] == "booking.already_exists"

    async def test_ended_shift_drops_out_of_my_list(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        test_user: User,
        test_event_admin_user: User,
        shift: Shift,
        wall_clock: Callable[[dt.datetime], None],
    ):
        await self._ask(app, async_client, test_event_admin_user, shift, test_user)
        wall_clock(dt.datetime(2026, 6, 11, 13, 0))
        assert (await async_client.get("/api/v1/shift-requests/me")).json() == []

    async def test_booking_the_shift_answers_the_request(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_user: User,
        test_event_admin_user: User,
        shift: Shift,
    ):
        """Booked from the task instead: the request is no longer open."""
        r = await self._ask(app, async_client, test_event_admin_user, shift, test_user)
        booked = await async_client.post(
            "/api/v1/bookings/", json={"shift_id": str(shift.id)}
        )
        assert booked.status_code == 201, booked.text
        assert (await async_client.get("/api/v1/shift-requests/me")).json() == []
        status = await db_session.scalar(
            select(col(ShiftRequest.status)).where(
                col(ShiftRequest.id) == r.json()["id"]
            )
        )
        assert status == "accepted"
