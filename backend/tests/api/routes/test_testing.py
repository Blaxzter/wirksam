"""``POST /testing/reset``, the clean slate the E2E suite starts from, and
``POST /testing/guest-mail-link``, the link a guest's mail would carry, the
seed's password, ``DELETE /testing/users/{id}`` and ``DELETE /testing/events/{id}``,
and that none of them exists without ``TESTING``."""

import datetime as dt
import importlib.util
import uuid

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.core.config import settings
from app.core.security import verify_password
from app.logic.shared_lists import guest_tokens
from app.models.event import Event
from app.models.shared_list import SharedList
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from tests.fixtures.admin import audit_rows, make_event, make_user
from tests.fixtures.sandbox import SandboxSetup
from tests.fixtures.shared_lists import ListGuestFactory, SharedListFactory


@pytest.mark.asyncio
class TestReset:
    async def test_guests_of_a_test_event_go_with_it_and_no_others(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_shift: Shift,
        test_shared_list: SharedList,
        make_shared_list: SharedListFactory,
        make_list_guest: ListGuestFactory,
    ) -> None:
        """Deleting a test user takes their event, and with it the contact
        rows of its guests. The guests themselves are no test users and would
        stay behind, booked on the orphaned task, for ever."""
        owner = User(
            subject="test|reset-owner@example.com",
            email="reset-owner@example.com",
            name="Reset Owner",
        )
        db_session.add(owner)
        await db_session.flush()
        event = Event(
            name="E2E event",
            start_date=dt.date(2026, 6, 10),
            end_date=dt.date(2026, 6, 14),
            status="published",
            created_by_id=owner.id,
        )
        db_session.add(event)
        await db_session.flush()
        task = Task(
            name="Theke",
            start_date=dt.date(2026, 6, 12),
            end_date=dt.date(2026, 6, 12),
            status="published",
            created_by_id=owner.id,
            event_id=event.id,
        )
        db_session.add(task)
        await db_session.flush()
        shift = Shift(task_id=task.id, title="Theke", date=dt.date(2026, 6, 12))
        db_session.add(shift)
        await db_session.flush()
        e2e_list = await make_shared_list(event=event, tasks=[task], created_by=owner)
        of_test_event = await make_list_guest(e2e_list, shifts=[shift])
        of_real_event = await make_list_guest(test_shared_list, shifts=[test_shift])

        r = await async_client.post("/api/v1/testing/reset")

        assert r.status_code == 200
        assert r.json()["deleted_list_guests"] >= 1
        remaining = await db_session.execute(
            select(col(User.id)).where(
                col(User.id).in_(
                    [owner.id, of_test_event.user.id, of_real_event.user.id]
                )
            )
        )
        assert set(remaining.scalars()) == {of_real_event.user.id}


@pytest.mark.asyncio
class TestGuestMailLink:
    async def test_the_mail_token_behind_a_sign_ups_token(
        self,
        async_client: AsyncClient,
        test_shared_list: SharedList,
        make_list_guest: ListGuestFactory,
    ) -> None:
        """E2E has no mailbox; this is how it opens a guest's mail link."""
        signed = await make_list_guest(test_shared_list, email="e2e@example.org")

        response = await async_client.post(
            "/api/v1/testing/guest-mail-link",
            json={"token": guest_tokens.manage_token(signed.guest)},
        )
        missing = await async_client.post(
            "/api/v1/testing/guest-mail-link", json={"token": "nothing.here"}
        )

        assert response.status_code == 200
        assert response.json() == {"token": guest_tokens.mail_token(signed.guest)}
        assert missing.status_code == 404


@pytest.mark.asyncio
class TestSeed:
    async def test_a_password_is_stored_and_kept_when_reseeded_without_one(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        """The E2E admin confirms critical actions with a real password. A
        later seed of the same address without one (another spec's fixture)
        must not wipe it."""
        email = "seed-password@example.com"
        body = {"email": email, "name": "Seed Admin", "roles": ["admin"]}

        first = await async_client.post(
            "/api/v1/testing/seed", json={**body, "password": "e2e-admin-password-1"}
        )
        again = await async_client.post("/api/v1/testing/seed", json=body)

        assert first.status_code == 200
        assert again.status_code == 200
        user = await db_session.scalar(select(User).where(col(User.email) == email))
        assert user is not None
        await db_session.refresh(user)
        assert verify_password("e2e-admin-password-1", user.password_hash)
        assert "password_hash" not in first.json()

    async def test_without_a_password_the_account_has_none(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        email = "seed-no-password@example.com"
        r = await async_client.post(
            "/api/v1/testing/seed", json={"email": email, "name": "No Password"}
        )

        assert r.status_code == 200
        user = await db_session.scalar(select(User).where(col(User.email) == email))
        assert user is not None
        assert user.password_hash is None


@pytest.mark.asyncio
class TestDeleteUser:
    """``DELETE /testing/users/{id}``, the E2E teardown of a disposable user."""

    async def test_deletes_the_account_and_its_events_without_an_audit_row(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        user = await make_user(db_session, "Wegwerf Konto")
        event = await make_event(db_session, "Wegwerf-Fest", owner=user)
        event_id, user_id = event.id, user.id

        r = await async_client.delete(f"/api/v1/testing/users/{user_id}")

        assert r.status_code == 204
        db_session.expunge_all()
        assert await db_session.get(User, user_id) is None
        assert await db_session.get(Event, event_id) is None
        assert await audit_rows(db_session) == []

    async def test_gone_sandbox_and_list_guest_are_404(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        sandbox = await make_user(db_session, "Demo", sandbox=True)
        guest = await make_user(db_session, "Gast", list_guest=True)

        for user_id in (sandbox.id, guest.id, uuid.uuid4()):
            r = await async_client.delete(f"/api/v1/testing/users/{user_id}")
            assert r.status_code == 404
            assert r.json()["code"] == "user.not_found"


@pytest.mark.asyncio
class TestDeleteEvent:
    """``DELETE /testing/events/{id}``, the E2E teardown of an event."""

    async def test_deletes_anyones_event_like_the_owner_route(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        """Whoever created or now owns it (the caller here is a plain user),
        and as the owner's delete does: the task stays, without an event."""
        owner = await make_user(db_session, "Olga Owner")
        event = await make_event(db_session, "Wegwerf-Fest", owner=owner)
        task = Task(
            name="Theke",
            start_date=dt.date(2026, 12, 10),
            end_date=dt.date(2026, 12, 10),
            status="published",
            created_by_id=owner.id,
            event_id=event.id,
        )
        db_session.add(task)
        await db_session.flush()
        event_id, task_id = event.id, task.id

        r = await async_client.delete(f"/api/v1/testing/events/{event_id}")

        assert r.status_code == 204
        db_session.expunge_all()
        assert await db_session.get(Event, event_id) is None
        survivor = await db_session.get(Task, task_id)
        assert survivor is not None
        assert survivor.event_id is None
        assert await audit_rows(db_session) == []

    async def test_gone_and_sandbox_events_are_404(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_sandbox: SandboxSetup,
    ) -> None:
        for event_id in (test_sandbox.event.id, uuid.uuid4()):
            r = await async_client.delete(f"/api/v1/testing/events/{event_id}")
            assert r.status_code == 404
            assert r.json()["code"] == "event.not_found"
        assert await db_session.get(Event, test_sandbox.event.id) is not None


def test_no_testing_route_without_testing(monkeypatch: pytest.MonkeyPatch) -> None:
    """The router is only registered under ``TESTING``. ``app/api/api.py`` is
    run again, as a fresh module, with the flag off; the app keeps its own."""
    spec = importlib.util.find_spec("app.api.api")
    assert spec is not None and spec.loader is not None
    monkeypatch.setattr(settings, "TESTING", False)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    app = FastAPI()
    app.include_router(module.api_router)
    paths = set(app.openapi()["paths"])
    assert "/events/{event_id}" in paths
    assert not [path for path in paths if path.startswith("/testing")]
