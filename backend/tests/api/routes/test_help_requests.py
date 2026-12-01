"""Help calls from a task: who may send one, who it goes to, answering it.

See ``app/api/routes/help_requests.py`` and ``app/logic/help_requests.py``.
"""

import datetime as dt
from collections.abc import Callable
from typing import Any

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.logic.help_requests import help_window
from app.models.booking import Booking
from app.models.event import Event
from app.models.event_membership import EventMembership
from app.models.help_request import HelpRequest, HelpRequestRecipient
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from app.models.user_availability import UserAvailability
from tests.fixtures.client import act_as

NOW = dt.datetime(2026, 6, 11, 14, 7)


@pytest.fixture(autouse=True)
def _during_the_event(wall_clock: Callable[[dt.datetime], None]) -> None:
    wall_clock(NOW)


async def _member(db: AsyncSession, event: Event, name: str) -> User:
    user = User(
        subject=f"local|{name}",
        email=f"{name}@example.com",
        name=name.title(),
        email_verified=True,
        roles=[],
        is_active=True,
    )
    db.add(user)
    await db.flush()
    db.add(EventMembership(user_id=user.id, event_id=event.id, role="member"))
    await db.flush()
    return user


async def _available(db: AsyncSession, user: User, event: Event) -> None:
    db.add(
        UserAvailability(
            user_id=user.id, event_id=event.id, availability_type="fully_available"
        )
    )
    await db.flush()


@pytest_asyncio.fixture
async def anna(db_session: AsyncSession, test_event: Event) -> User:
    user = await _member(db_session, test_event, "anna")
    await _available(db_session, user, test_event)
    return user


@pytest_asyncio.fixture
async def ben(db_session: AsyncSession, test_event: Event) -> User:
    user = await _member(db_session, test_event, "ben")
    await _available(db_session, user, test_event)
    return user


def _send(client: AsyncClient, task: Task, **body: object):
    payload = {"needed": 1, "minutes": 60, **body}
    return client.post(f"/api/v1/tasks/{task.id}/help-requests", json=payload)


class TestWindow:
    def test_starts_on_the_last_five_minutes(self) -> None:
        assert help_window(NOW, 90) == (
            dt.datetime(2026, 6, 11, 14, 5),
            dt.datetime(2026, 6, 11, 15, 35),
        )


class TestSend:
    async def test_adds_a_shift_and_asks_the_free_members(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        anna: User,
        ben: User,
        as_event_admin: None,
    ):
        # Ben is on another shift right then.
        busy = Shift(
            task_id=test_task.id,
            title="Kasse",
            date=NOW.date(),
            start_time=dt.time(14),
            end_time=dt.time(16),
        )
        db_session.add(busy)
        await db_session.flush()
        db_session.add(Booking(shift_id=busy.id, user_id=ben.id, status="confirmed"))
        await db_session.flush()

        r = await _send(async_client, test_task, needed=2, message="Bar voll!")
        assert r.status_code == 201, r.text
        body = r.json()
        assert body["state"] == "open"
        assert body["recipient_count"] == 1
        assert body["start_time"] == "14:05:00"
        assert body["end_time"] == "15:05:00"

        shift = await db_session.get(Shift, body["shift_id"])
        assert shift is not None and shift.max_bookings == 2
        recipients = (
            (
                await db_session.execute(
                    select(col(HelpRequestRecipient.user_id)).where(
                        col(HelpRequestRecipient.help_request_id) == body["id"]
                    )
                )
            )
            .scalars()
            .all()
        )
        assert list(recipients) == [anna.id]

    async def test_without_availability_only_when_asked(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_task: Task,
        as_event_admin: None,
    ):
        await _member(db_session, test_event, "carla")  # entered nothing
        r = await _send(async_client, test_task)
        assert r.json()["recipient_count"] == 0
        await async_client.post(f"/api/v1/help-requests/{r.json()['id']}/cancel")

        r = await _send(async_client, test_task, include_unregistered=True)
        # Carla, and the fixture event's member and owner, who entered nothing
        # either. Never the caller.
        assert r.json()["recipient_count"] == 3

    async def test_one_running_call_per_task(
        self, async_client: AsyncClient, test_task: Task, as_event_admin: None
    ):
        assert (await _send(async_client, test_task)).status_code == 201
        again = await _send(async_client, test_task)
        assert again.status_code == 409
        assert again.json()["code"] == "help.already_open"

    async def test_switched_off(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_task: Task,
        as_event_admin: None,
    ):
        test_event.help_requests = "off"
        await db_session.flush()
        r = await _send(async_client, test_task)
        assert r.status_code == 403
        assert r.json()["code"] == "help.disabled"

    async def test_plain_member_not_allowed_by_default(
        self, async_client: AsyncClient, test_task: Task
    ):
        r = await _send(async_client, test_task)
        assert r.status_code == 403
        assert r.json()["code"] == "help.not_allowed"

    async def test_on_shift_mode_lets_whoever_works_there_send(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_task: Task,
        test_user: User,
    ):
        test_event.help_requests = "on_shift"
        running = Shift(
            task_id=test_task.id,
            title="Bar",
            date=NOW.date(),
            start_time=dt.time(13),
            end_time=dt.time(17),
        )
        db_session.add(running)
        await db_session.flush()
        db_session.add(
            Booking(shift_id=running.id, user_id=test_user.id, status="confirmed")
        )
        await db_session.flush()

        listed = await async_client.get(f"/api/v1/tasks/{test_task.id}/help-requests")
        assert listed.json()["can_send"] is True
        r = await _send(async_client, test_task)
        assert r.status_code == 201, r.text

    async def test_admins_mode_keeps_people_in_charge_out(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_task: Task,
        anna: User,
    ):
        from app.models.task_manager import TaskManager

        db_session.add(TaskManager(task_id=test_task.id, user_id=anna.id))
        await db_session.flush()
        with act_as(app, anna):
            assert (await _send(async_client, test_task)).status_code == 201
        test_event.help_requests = "admins"
        await db_session.flush()
        with act_as(app, anna):
            listed = await async_client.get(
                f"/api/v1/tasks/{test_task.id}/help-requests"
            )
        assert listed.json()["can_send"] is False
        assert listed.json()["blocked_reason"] == "help.not_allowed"


class TestAnswer:
    async def _call(
        self, app: FastAPI, client: AsyncClient, admin: User, task: Task, **body: object
    ) -> dict[str, Any]:
        with act_as(app, admin):
            r = await _send(client, task, **body)
        assert r.status_code == 201, r.text
        return r.json()

    async def test_accept_books_and_fills(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event_admin_user: User,
        test_task: Task,
        anna: User,
        ben: User,
    ):
        call = await self._call(app, async_client, test_event_admin_user, test_task)
        with act_as(app, anna):
            mine = await async_client.get("/api/v1/help-requests/me")
            assert [c["id"] for c in mine.json()] == [call["id"]]
            yes = await async_client.post(f"/api/v1/help-requests/{call['id']}/accept")
        assert yes.status_code == 200, yes.text

        with act_as(app, ben):
            late = await async_client.post(f"/api/v1/help-requests/{call['id']}/accept")
        assert late.status_code == 409
        assert late.json()["code"] == "help.filled"

        with act_as(app, test_event_admin_user):
            listed = await async_client.get(
                f"/api/v1/tasks/{test_task.id}/help-requests"
            )
        item = listed.json()["items"][0]
        assert item["state"] == "filled"
        assert item["accepted_count"] == 1
        assert item["helper_names"] == ["Anna"]

    async def test_voucher_task_can_still_be_helped(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event_admin_user: User,
        test_task: Task,
        anna: User,
    ):
        """The help shift starts when it is asked for, so "only before it
        starts" would refuse every yes."""
        test_task.vouchers_per_shift = 2
        await db_session.flush()
        call = await self._call(app, async_client, test_event_admin_user, test_task)
        with act_as(app, anna):
            yes = await async_client.post(f"/api/v1/help-requests/{call['id']}/accept")
        assert yes.status_code == 200, yes.text

    async def test_not_a_recipient(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        test_event_admin_user: User,
        test_task: Task,
        anna: User,
    ):
        call = await self._call(app, async_client, test_event_admin_user, test_task)
        # test_user entered no availability, so the call did not go to them.
        r = await async_client.post(f"/api/v1/help-requests/{call['id']}/accept")
        assert r.status_code == 404

    async def test_decline_drops_it_from_my_list(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        test_event_admin_user: User,
        test_task: Task,
        anna: User,
    ):
        call = await self._call(app, async_client, test_event_admin_user, test_task)
        with act_as(app, anna):
            no = await async_client.post(f"/api/v1/help-requests/{call['id']}/decline")
            mine = await async_client.get("/api/v1/help-requests/me")
        assert no.status_code == 204
        assert mine.json() == []

    async def test_closed_once_the_shift_ends(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        test_event_admin_user: User,
        test_task: Task,
        anna: User,
        wall_clock: Callable[[dt.datetime], None],
    ):
        call = await self._call(app, async_client, test_event_admin_user, test_task)
        wall_clock(NOW + dt.timedelta(hours=2))
        with act_as(app, anna):
            r = await async_client.post(f"/api/v1/help-requests/{call['id']}/accept")
            mine = await async_client.get("/api/v1/help-requests/me")
        assert r.status_code == 409
        assert r.json()["code"] == "help.closed"
        assert mine.json() == []


class TestCancel:
    async def test_unbooked_call_takes_its_shift_with_it(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        anna: User,
        as_event_admin: None,
    ):
        call = (await _send(async_client, test_task)).json()
        r = await async_client.post(f"/api/v1/help-requests/{call['id']}/cancel")
        assert r.status_code == 204
        shift_left = await db_session.execute(
            select(col(Shift.id)).where(col(Shift.id) == call["shift_id"])
        )
        call_left = await db_session.execute(
            select(col(HelpRequest.id)).where(col(HelpRequest.id) == call["id"])
        )
        assert shift_left.first() is None
        assert call_left.first() is None
        # A new call can go out.
        again = await _send(async_client, test_task)
        assert again.status_code == 201, again.text

    async def test_booked_call_shrinks_to_its_helpers(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event_admin_user: User,
        test_task: Task,
        anna: User,
        ben: User,
    ):
        with act_as(app, test_event_admin_user):
            call = (await _send(async_client, test_task, needed=3)).json()
        with act_as(app, anna):
            await async_client.post(f"/api/v1/help-requests/{call['id']}/accept")
        with act_as(app, test_event_admin_user):
            r = await async_client.post(f"/api/v1/help-requests/{call['id']}/cancel")
        assert r.status_code == 204
        places = await db_session.scalar(
            select(col(Shift.max_bookings)).where(col(Shift.id) == call["shift_id"])
        )
        status = await db_session.scalar(
            select(col(HelpRequest.status)).where(col(HelpRequest.id) == call["id"])
        )
        assert places == 1
        assert status == "cancelled"

    async def test_only_sender_or_organisers(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        test_event_admin_user: User,
        test_task: Task,
        anna: User,
    ):
        with act_as(app, test_event_admin_user):
            call = (await _send(async_client, test_task)).json()
        with act_as(app, anna):
            r = await async_client.post(f"/api/v1/help-requests/{call['id']}/cancel")
        assert r.status_code == 403


class TestReviewFixes:
    """Cases found in review: answering by booking, voucher shifts, leaving."""

    async def test_booking_the_shift_directly_counts_as_yes(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        test_event_admin_user: User,
        test_task: Task,
        anna: User,
    ):
        with act_as(app, test_event_admin_user):
            call = (await _send(async_client, test_task, needed=2)).json()
        with act_as(app, anna):
            booked = await async_client.post(
                "/api/v1/bookings/", json={"shift_id": call["shift_id"]}
            )
            assert booked.status_code == 201, booked.text
            mine = (await async_client.get("/api/v1/help-requests/me")).json()
            again = await async_client.post(
                f"/api/v1/help-requests/{call['id']}/accept"
            )
        assert mine[0]["my_response"] == "accepted"
        assert again.status_code == 200
        assert again.json()["id"] == booked.json()["id"]

    async def test_voucher_help_shift_can_be_booked_once_started(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event_admin_user: User,
        test_task: Task,
        test_user: User,
    ):
        """Nobody was free, so the shift is there for whoever books it."""
        test_task.vouchers_per_shift = 2
        await db_session.flush()
        with act_as(app, test_event_admin_user):
            call = (await _send(async_client, test_task)).json()
        assert call["recipient_count"] == 0
        r = await async_client.post(
            "/api/v1/bookings/", json={"shift_id": call["shift_id"]}
        )
        assert r.status_code == 201, r.text
        assert test_user.id is not None

    async def test_a_member_who_left_no_longer_sees_the_call(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_event_admin_user: User,
        test_task: Task,
        anna: User,
    ):
        with act_as(app, test_event_admin_user):
            await _send(async_client, test_task)
        membership = (
            await db_session.execute(
                select(EventMembership).where(
                    col(EventMembership.user_id) == anna.id,
                    col(EventMembership.event_id) == test_event.id,
                )
            )
        ).scalar_one()
        await db_session.delete(membership)
        await db_session.flush()
        with act_as(app, anna):
            mine = await async_client.get("/api/v1/help-requests/me")
        assert mine.json() == []

    async def test_people_without_availability_are_told_so(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_event_admin_user: User,
        test_task: Task,
        anna: User,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """Their notice does not claim they have time by their availability."""
        from app.logic import help_requests as calls

        sent: list[dict[str, Any]] = []

        async def _record(**kwargs: Any) -> None:
            sent.append(kwargs)

        monkeypatch.setattr(calls, "dispatch_help_requested", _record)
        carla = await _member(db_session, test_event, "carla")
        with act_as(app, test_event_admin_user):
            await _send(async_client, test_task, include_unregistered=True)
        assert carla.id in sent[0]["unregistered_ids"]
        assert anna.id not in sent[0]["unregistered_ids"]
