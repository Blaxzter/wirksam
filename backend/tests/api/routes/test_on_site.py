"""Live status: "I'm on site and have time", which runs out by itself.

It counts before the availability entered in advance, in the suggestions for
a shift and in help calls. See ``logic.availability.live_stretch``.
"""

import datetime as dt
from collections.abc import Callable

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import Event
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from tests.fixtures.client import act_as
from tests.fixtures.clock import set_instant

# 12:00 in Berlin.
INSTANT = dt.datetime(2026, 6, 11, 10, 0)


@pytest.fixture(autouse=True)
def _frozen(monkeypatch: pytest.MonkeyPatch) -> None:
    set_instant(monkeypatch, INSTANT)


class TestToggle:
    async def test_set_read_clear(self, async_client: AsyncClient, test_event: Event):
        url = f"/api/v1/events/{test_event.id}/on-site/me"
        assert (await async_client.get(url)).json()["on_site_until"] is None

        r = await async_client.put(url, json={"minutes": 120})
        assert r.status_code == 200, r.text
        assert r.json()["on_site_until"] == "2026-06-11T12:00:00"

        assert (await async_client.delete(url)).status_code == 204
        assert (await async_client.get(url)).json()["on_site_until"] is None

    async def test_runs_out(
        self,
        async_client: AsyncClient,
        test_event: Event,
        monkeypatch: pytest.MonkeyPatch,
    ):
        url = f"/api/v1/events/{test_event.id}/on-site/me"
        await async_client.put(url, json={"minutes": 30})
        set_instant(monkeypatch, INSTANT + dt.timedelta(minutes=31))
        assert (await async_client.get(url)).json()["on_site_until"] is None

    async def test_members_only(
        self, async_client: AsyncClient, test_event: Event, as_outsider: None
    ):
        r = await async_client.put(
            f"/api/v1/events/{test_event.id}/on-site/me", json={"minutes": 60}
        )
        assert r.status_code == 404


class TestCounts:
    async def test_on_site_without_availability_is_free_and_first(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_task: Task,
        test_user: User,
        test_event_admin_user: User,
        wall_clock: Callable[[dt.datetime], None],
    ):
        shift = Shift(
            task_id=test_task.id,
            title="Bar",
            date=dt.date(2026, 6, 11),
            start_time=dt.time(12, 30),
            end_time=dt.time(13, 30),
            max_bookings=2,
        )
        db_session.add(shift)
        await db_session.flush()
        await async_client.put(
            f"/api/v1/events/{test_event.id}/on-site/me", json={"minutes": 120}
        )
        with act_as(app, test_event_admin_user):
            r = await async_client.get(f"/api/v1/shifts/{shift.id}/candidates")
        first = r.json()[0]
        assert first["user_id"] == str(test_user.id)
        assert first["on_site"] is True
        assert first["coverage"] == "full"
        assert first["is_free"] is True

    async def test_help_call_reaches_whoever_is_on_site(
        self,
        app: FastAPI,
        async_client: AsyncClient,
        test_event: Event,
        test_task: Task,
        test_event_admin_user: User,
    ):
        await async_client.put(
            f"/api/v1/events/{test_event.id}/on-site/me", json={"minutes": 120}
        )
        with act_as(app, test_event_admin_user):
            r = await async_client.post(
                f"/api/v1/tasks/{test_task.id}/help-requests",
                json={"needed": 1, "minutes": 60},
            )
        assert r.status_code == 201, r.text
        assert r.json()["recipient_count"] == 1
