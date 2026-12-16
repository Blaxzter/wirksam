"""``GET /admin/overview`` and ``GET /admin/badge``: the superadmin's front page.

Everything is counted at the frozen instant ``NOW`` (11:30 UTC on 1 December
2026, already 2 December in Auckland), with every row that is counted by time
given an explicit ``created_at``. A sandbox (the manager variant, so it brings
list guests and their backdated bookings along) sits beside the data, and must
show up nowhere but in ``sandboxes_active``.
"""

import datetime as dt
import json
import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import or_, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.core.config import settings
from app.models.auth_session import AuthSession
from app.models.booking import Booking
from app.models.event import Event
from app.models.shared_list import GuestActivityLog
from app.models.stored_object import StorageDeletion
from app.models.task import Task
from app.models.user import User
from tests.fixtures.admin import NOW, add_member, make_event, make_user
from tests.fixtures.clock import set_instant
from tests.fixtures.guest_signups import add_shift
from tests.fixtures.sandbox import SandboxFactory, SandboxSetup
from tests.fixtures.shared_lists import (
    CountQueries,
    ListGuestFactory,
    SharedListFactory,
)

API = "/api/v1/admin"
OLD = dt.datetime(2026, 10, 1, 10, 0)  # week of Monday 28 September


def _session(
    user: User, *, created: dt.datetime, used: dt.datetime | None
) -> AuthSession:
    row = AuthSession(
        user_id=user.id,
        refresh_token_hash=f"hash-{user.id.hex}-{created.isoformat()}",
        expires_at=NOW + dt.timedelta(days=30),
        last_used_at=used,
    )
    row.created_at = created
    return row


def _booking(
    user: User, shift_id: uuid.UUID, *, created: dt.datetime, status: str = "confirmed"
) -> Booking:
    row = Booking(shift_id=shift_id, user_id=user.id, status=status)
    row.created_at = created
    return row


def _mail(event: Event, *, kind: str, at: dt.datetime) -> GuestActivityLog:
    row = GuestActivityLog(kind=kind, event_id=event.id)
    row.created_at = at
    return row


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestOverview:
    async def test_numbers_attention_and_series(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
        make_sandbox: SandboxFactory,
        make_shared_list: SharedListFactory,
        make_list_guest: ListGuestFactory,
        test_task: Task,
        test_user: User,
        test_admin_user: User,
    ) -> None:
        sandbox: SandboxSetup = await make_sandbox(role="manager")
        # The fixture accounts (test_user, the admin, the event admin) are made
        # on the real clock; move them out of both windows.
        await db_session.execute(
            update(User)
            .where(col(User.is_sandbox).is_(False), col(User.is_list_guest).is_(False))
            .values(created_at=OLD)
        )
        set_instant(monkeypatch, NOW)
        monkeypatch.setattr(settings, "GUEST_MAILS_PER_EVENT_PER_DAY", 2)
        monkeypatch.setattr(settings, "SANDBOX_ENABLED", True)
        monkeypatch.setattr(settings, "SANDBOX_MAX_ACTIVE", 25)

        # Accounts: two new in this week, one in the week before, one waiting.
        new1 = await make_user(
            db_session, "Neu Eins", created_at=NOW - dt.timedelta(days=1)
        )
        new2 = await make_user(
            db_session, "Neu Zwei", created_at=NOW - dt.timedelta(days=3)
        )
        prev1 = await make_user(
            db_session, "Alt Eins", created_at=NOW - dt.timedelta(days=10)
        )
        pending_at = NOW - dt.timedelta(days=20)
        await make_user(
            db_session, "Wartet Noch", approval="pending", created_at=pending_at
        )
        suspended = await make_user(
            db_session, "Gesperrt", active=False, created_at=OLD
        )

        # Active: a rotated row (old created_at, recent last_used_at) counts now.
        db_session.add_all(
            [
                _session(
                    new1,
                    created=NOW - dt.timedelta(days=30),
                    used=NOW - dt.timedelta(days=2),
                ),
                _session(prev1, created=NOW - dt.timedelta(days=9), used=None),
                _session(
                    test_user,
                    created=NOW - dt.timedelta(days=30),
                    used=NOW - dt.timedelta(days=20),
                ),
            ]
        )

        # Bookings, by creation, whatever their status now.
        shift = await add_shift(db_session, test_task, max_bookings=20)
        db_session.add_all(
            [
                _booking(test_user, shift.id, created=NOW - dt.timedelta(days=1)),
                _booking(
                    new1,
                    shift.id,
                    created=NOW - dt.timedelta(days=2),
                    status="cancelled",
                ),
                _booking(prev1, shift.id, created=NOW - dt.timedelta(days=10)),
                _booking(new2, shift.id, created=NOW - dt.timedelta(days=20)),
            ]
        )
        shared_list = await make_shared_list()
        recent_guest = await make_list_guest(
            shared_list, name="Gast Neu", shifts=[shift]
        )
        older_guest = await make_list_guest(
            shared_list, name="Gast Alt", shifts=[shift]
        )
        recent_guest.bookings[0].created_at = NOW - dt.timedelta(hours=5)
        older_guest.bookings[0].created_at = NOW - dt.timedelta(days=8)
        await db_session.flush()
        # The sandbox's accounts and the list guests are made on the real clock,
        # after NOW, where no window would see them anyway. Move them into this
        # week, so it is the filter that keeps them out of the new-account
        # numbers and the weekly series.
        await db_session.execute(
            update(User)
            .where(or_(col(User.is_sandbox), col(User.is_list_guest)))
            .values(created_at=NOW - dt.timedelta(days=1))
        )

        # Events, each on its own clock.
        auckland_running = await make_event(
            db_session,
            "Auckland Lauf",
            start=dt.date(2026, 12, 2),
            end=dt.date(2026, 12, 3),
            timezone="Pacific/Auckland",
            owner=new1,
        )
        await make_event(  # Over in Auckland, though not yet in Berlin.
            db_session,
            "Auckland Vorbei",
            start=dt.date(2026, 11, 28),
            end=dt.date(2026, 12, 1),
            timezone="Pacific/Auckland",
        )
        draft_running = await make_event(
            db_session,
            "Entwurf Läuft",
            start=dt.date(2026, 11, 25),
            end=dt.date(2026, 12, 5),
            status="draft",
            owner=test_admin_user,
        )
        no_owner = await make_event(
            db_session, "Ohne Owner", start=dt.date(2026, 12, 2), owner=suspended
        )
        await make_event(  # Past, so not "without owner" either.
            db_session,
            "Ohne Owner Vorbei",
            start=dt.date(2026, 11, 1),
            owner=suspended,
        )
        # A pending owner is no usable owner either, but an admin beside a
        # suspended owner does not make up for it.
        await add_member(db_session, no_owner, new2, "admin")

        # Guest mail: three in 24 hours on one event reach the ceiling of two;
        # sign-ups and older mails do not count, nor do the sandbox's.
        db_session.add_all(
            [
                *(
                    _mail(
                        draft_running, kind="reminder", at=NOW - dt.timedelta(hours=h)
                    )
                    for h in (1, 2, 3)
                ),
                *(
                    _mail(
                        auckland_running, kind="signup", at=NOW - dt.timedelta(hours=1)
                    )
                    for _ in range(3)
                ),
                _mail(no_owner, kind="confirmation", at=NOW - dt.timedelta(hours=1)),
                *(
                    _mail(no_owner, kind="reminder", at=NOW - dt.timedelta(hours=25))
                    for _ in range(2)
                ),
                *(
                    _mail(
                        sandbox.event, kind="reminder", at=NOW - dt.timedelta(hours=1)
                    )
                    for _ in range(3)
                ),
            ]
        )
        # A file waiting for deletion for two hours: deletes are failing.
        stale = StorageDeletion(key="stale/key")
        stale.created_at = NOW - dt.timedelta(hours=2)
        db_session.add(stale)
        await db_session.flush()

        response = await async_client.get(f"{API}/overview", params={"days": 7})
        assert response.status_code == 200, response.text
        body = response.json()

        kpis = body["kpis"]
        # The three fixture accounts, four new ones and the suspended one.
        assert kpis["accounts_total"] == 8
        assert kpis["accounts_new"] == {"current": 2, "previous": 1}
        assert kpis["active_accounts"] == {"current": 1, "previous": 1}
        assert kpis["bookings"] == {"current": 3, "previous": 2}
        assert kpis["list_signups"] == {"current": 1, "previous": 1}
        assert kpis["events_running"] == 2
        assert kpis["events_upcoming"] == 1
        assert kpis["sandboxes_active"] == 1
        assert kpis["sandboxes_max"] == 25
        assert kpis["sandbox_enabled"] is True

        attention = body["attention"]
        assert attention["pending_registrations"] == {
            "count": 1,
            "oldest_at": pending_at.isoformat(),
            "registration_mode": settings.REGISTRATION_MODE,
            "needs_attention": True,
        }
        assert attention["events_without_owner"] == {
            "count": 1,
            "sample": [{"id": str(no_owner.id), "name": "Ohne Owner"}],
            "needs_attention": True,
        }
        assert attention["guest_mail_limit"] == [
            {
                "event_id": str(draft_running.id),
                "event_name": "Entwurf Läuft",
                "mails_24h": 3,
                "limit": 2,
            }
        ]
        assert attention["storage_deletions"]["count"] == 1
        assert attention["storage_deletions"]["needs_attention"] is True
        assert attention["sandbox"] == {
            "active": 1,
            "max": 25,
            "needs_attention": False,
        }
        assert attention["open_items"] == 4

        weekly = body["weekly_signups"]
        assert len(weekly) == 12
        assert weekly[0]["week_start"] == "2026-09-14"
        assert weekly[-1] == {
            "week_start": "2026-11-30",
            "iso_year": 2026,
            "iso_week": 49,
            "count": 1,
        }
        counts = {w["week_start"]: w["count"] for w in weekly}
        assert counts == {
            "2026-09-14": 0,
            "2026-09-21": 0,
            "2026-09-28": 4,  # three fixture accounts and the suspended one
            "2026-10-05": 0,
            "2026-10-12": 0,
            "2026-10-19": 0,
            "2026-10-26": 0,
            "2026-11-02": 0,
            "2026-11-09": 1,
            "2026-11-16": 1,
            "2026-11-23": 1,
            "2026-11-30": 1,
        }

        assert len(body["recent_activity"]) == 6
        assert body["days"] == 7
        assert body["generated_at"] == NOW.isoformat()

        system = body["system"]
        assert system["migrations_current"] is True
        assert system["db_revision"] in system["code_heads"]
        assert system["app_version"] is None  # APP_VERSION is "dev"

        # Nothing of the sandbox anywhere, nor of the list guests by name.
        raw = json.dumps(body)
        assert str(sandbox.event.id) not in raw
        assert sandbox.event.name not in raw
        assert str(sandbox.guest.id) not in raw
        assert "Gast Neu" not in raw

    async def test_more_to_count_costs_no_more_statements(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
        count_queries: CountQueries,
    ) -> None:
        set_instant(monkeypatch, NOW)
        monkeypatch.setattr(settings, "GUEST_MAILS_PER_EVENT_PER_DAY", 1)

        async def seed(n: int) -> None:
            """``n`` new accounts, each the suspended owner of an upcoming
            event (so it has no usable owner) that is over its mail limit."""
            for i in range(n):
                owner = await make_user(
                    db_session,
                    f"Gesperrt {i}",
                    active=False,
                    created_at=NOW - dt.timedelta(days=1),
                )
                event = await make_event(
                    db_session,
                    f"Ohne Owner {uuid.uuid4().hex[:6]}",
                    start=dt.date(2026, 12, 2),
                    owner=owner,
                )
                db_session.add_all(
                    _mail(event, kind="reminder", at=NOW - dt.timedelta(hours=1))
                    for _ in range(2)
                )
            await db_session.flush()

        async def attention() -> dict[str, Any]:
            response = await async_client.get(f"{API}/overview")
            assert response.status_code == 200, response.text
            return response.json()["attention"]

        await seed(1)
        with count_queries() as few:
            one = await attention()
        await seed(2)
        with count_queries() as many:
            three = await attention()

        assert len(one["events_without_owner"]["sample"]) == 1
        assert len(one["guest_mail_limit"]) == 1
        assert len(three["events_without_owner"]["sample"]) == 3
        assert len(three["guest_mail_limit"]) == 3
        assert few
        assert len(many) == len(few)

    async def test_fresh_storage_queue_needs_no_attention(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        set_instant(monkeypatch, NOW)
        fresh = StorageDeletion(key="fresh/key")
        fresh.created_at = NOW - dt.timedelta(minutes=10)
        db_session.add(fresh)
        await db_session.flush()

        body = (await async_client.get(f"{API}/overview")).json()

        assert body["days"] == 7
        assert body["attention"]["storage_deletions"] == {
            "count": 1,
            "oldest_at": fresh.created_at.isoformat(),
            "backend": settings.STORAGE_BACKEND,
            "needs_attention": False,
        }
        assert body["attention"]["guest_mail_limit"] == []
        assert body["attention"]["open_items"] == 0

    async def test_sandbox_near_the_ceiling_needs_attention(
        self,
        async_client: AsyncClient,
        monkeypatch: pytest.MonkeyPatch,
        test_sandbox: SandboxSetup,
    ) -> None:
        monkeypatch.setattr(settings, "SANDBOX_ENABLED", True)
        monkeypatch.setattr(settings, "SANDBOX_MAX_ACTIVE", 1)

        sandbox = (await async_client.get(f"{API}/overview")).json()["attention"][
            "sandbox"
        ]

        assert sandbox == {"active": 1, "max": 1, "needs_attention": True}

    @pytest.mark.parametrize("days", [0, 366])
    async def test_days_out_of_range(
        self, async_client: AsyncClient, days: int
    ) -> None:
        response = await async_client.get(f"{API}/overview", params={"days": days})
        assert response.status_code == 422


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin", "test_sandbox")
async def test_badge_counts_real_pending_accounts(
    async_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await make_user(db_session, "Wartet", approval="pending")
    await make_user(db_session, "Wartet Auch", approval="pending")
    await make_user(db_session, "Sandbox Wartet", approval="pending", sandbox=True)
    await make_user(db_session, None, approval="pending", list_guest=True)

    response = await async_client.get(f"{API}/badge")

    assert response.status_code == 200
    assert response.json() == {"pending_registrations": 2}
