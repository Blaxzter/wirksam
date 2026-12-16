"""The superadmin's events: the table, the owner search, and the three actions
(assign an owner, delete, feature).

Requests go through ``async_client`` under ``as_admin``, which carries no
bearer token and so no session: there is never a re-auth grace here, and a
critical action needs the password every time (``test_admin_reauth.py``
covers the grace). The clock is frozen at ``NOW`` (1 December 2026).
"""

import datetime as dt
import json
import uuid

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.crud.admin_events import OWNER_CANDIDATE_LIMIT
from app.crud.event_join_request import event_join_request as crud_join_request
from app.logic.notifications import triggers
from app.models.booking import Booking
from app.models.event import Event
from app.models.event_membership import EventMembership
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from tests.fixtures.admin import (
    NOW,
    add_member,
    audit_rows,
    make_event,
    make_user,
    role_of,
)
from tests.fixtures.clock import set_instant
from tests.fixtures.sandbox import SandboxSetup
from tests.fixtures.shared_lists import CountQueries
from tests.fixtures.users import TEST_USER_PASSWORD

API = "/api/v1/admin"
REASON = "Owner hat sich abgemeldet"


@pytest.fixture(autouse=True)
def _frozen(monkeypatch: pytest.MonkeyPatch) -> None:
    set_instant(monkeypatch, NOW)


async def _task(db: AsyncSession, event: Event, name: str = "Aufbau") -> Task:
    task = Task(
        name=name,
        start_date=event.start_date,
        end_date=event.end_date,
        status="published",
        event_id=event.id,
        created_by_id=event.created_by_id,
    )
    db.add(task)
    await db.flush()
    return task


async def _shift(db: AsyncSession, task: Task, *, max_bookings: int) -> Shift:
    shift = Shift(
        task_id=task.id,
        title=f"Schicht {uuid.uuid4().hex[:4]}",
        date=task.start_date,
        max_bookings=max_bookings,
    )
    db.add(shift)
    await db.flush()
    return shift


async def _book(
    db: AsyncSession,
    shift: Shift,
    user: User,
    *,
    status: str = "confirmed",
    created_at: dt.datetime | None = None,
) -> Booking:
    booking = Booking(shift_id=shift.id, user_id=user.id, status=status)
    if created_at is not None:
        booking.created_at = created_at
    db.add(booking)
    await db.flush()
    return booking


async def _list(client: AsyncClient, **params: str | int) -> dict[str, object]:
    response = await client.get(f"{API}/events", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _names(body: dict[str, object]) -> list[str]:
    items = body["items"]
    assert isinstance(items, list)
    return [item["name"] for item in items]  # pyright: ignore[reportUnknownVariableType]


def _row(body: dict[str, object], event: Event) -> dict[str, object]:
    items = body["items"]
    assert isinstance(items, list)
    [row] = [i for i in items if i["id"] == str(event.id)]  # pyright: ignore[reportUnknownVariableType]
    return row  # pyright: ignore[reportUnknownVariableType]


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestEventTable:
    @pytest.fixture
    async def events(
        self, db_session: AsyncSession, test_user: User, test_sandbox: SandboxSetup
    ) -> dict[str, Event]:
        owner = await make_user(db_session, "Olga Owner")
        suspended = await make_user(db_session, "Sina Sperre", active=False)
        made = {
            "run_late": await make_event(
                db_session,
                "Stadtfest läuft",
                start=dt.date(2026, 11, 30),
                end=dt.date(2026, 12, 3),
                owner=owner,
            ),
            "run_early": await make_event(
                db_session,
                "Adventsmarkt läuft",
                start=dt.date(2026, 11, 27),
                end=dt.date(2026, 12, 20),
                owner=owner,
                status="draft",
            ),
            "up_soon": await make_event(
                db_session,
                "Konzert bald",
                start=dt.date(2026, 12, 5),
                owner=suspended,
                visibility="private",
            ),
            "up_later": await make_event(
                db_session, "Stadtfest später", start=dt.date(2027, 3, 1), owner=owner
            ),
            "past": await make_event(
                db_session,
                "Sommerfest vorbei",
                start=dt.date(2026, 7, 1),
                end=dt.date(2026, 7, 3),
                status="archived",
            ),
        }
        return made

    async def test_filters_counts_and_order(
        self, async_client: AsyncClient, events: dict[str, Event]
    ) -> None:
        body = await _list(async_client)
        assert body["counts"] == {
            "all": 5,
            "running": 2,
            "upcoming": 2,
            "past": 1,
            # The upcoming event whose only owner is suspended; the past one
            # has none at all and does not count.
            "no_owner": 1,
        }
        assert body["total"] == 5
        # Running, then upcoming (both soonest first), then past.
        assert _names(body) == [
            "Adventsmarkt läuft",
            "Stadtfest läuft",
            "Konzert bald",
            "Stadtfest später",
            "Sommerfest vorbei",
        ]

        expected = {
            "running": ["Adventsmarkt läuft", "Stadtfest läuft"],
            "upcoming": ["Konzert bald", "Stadtfest später"],
            "past": ["Sommerfest vorbei"],
            "no_owner": ["Konzert bald"],
        }
        for name, names in expected.items():
            filtered = await _list(async_client, filter=name)
            assert _names(filtered) == names, name
            assert filtered["total"] == len(names)
            assert filtered["counts"] == body["counts"]

        row = _row(body, events["run_early"])
        assert row["status"] == "draft"
        assert row["time_status"] == "running"
        assert _row(body, events["past"])["status"] == "archived"
        assert _row(body, events["up_soon"])["visibility"] == "private"

    async def test_search_and_pages(
        self, async_client: AsyncClient, events: dict[str, Event]
    ) -> None:
        body = await _list(async_client, q="stadtfest")
        assert _names(body) == ["Stadtfest läuft", "Stadtfest später"]
        assert body["counts"] == {
            "all": 2,
            "running": 1,
            "upcoming": 1,
            "past": 0,
            "no_owner": 0,
        }
        # Owner names are not searched.
        assert (await _list(async_client, q="Olga"))["total"] == 0

        page = await _list(async_client, skip=2, limit=2)
        assert _names(page) == ["Konzert bald", "Stadtfest später"]
        assert (page["total"], page["skip"], page["limit"]) == (5, 2, 2)

    async def test_sandbox_is_absent(
        self,
        async_client: AsyncClient,
        events: dict[str, Event],
        test_sandbox: SandboxSetup,
    ) -> None:
        body = await _list(async_client, limit=100)
        assert str(test_sandbox.event.id) not in json.dumps(body)
        searched = await _list(async_client, q=test_sandbox.event.name)
        assert searched["total"] == 0

    async def test_bad_filter_is_refused(self, async_client: AsyncClient) -> None:
        response = await async_client.get(f"{API}/events", params={"filter": "mine"})
        assert response.status_code == 422


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestEventRow:
    async def test_members_slots_owner_and_activity(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        gone = await make_user(db_session, "Maria Weber", active=False)
        owner = await make_user(db_session, "Jonas Becker")
        event = await make_event(
            db_session,
            "Gemeindefest",
            start=dt.date(2026, 12, 12),
            owner=gone,
            created_at=NOW - dt.timedelta(days=30),
        )
        # The active owner who joined later is preferred over the suspended one.
        await add_member(
            db_session, event, owner, "owner", created_at=NOW - dt.timedelta(days=20)
        )
        members = [await make_user(db_session, f"Helfer {n}") for n in range(3)]
        for member in members:
            await add_member(
                db_session, event, member, created_at=NOW - dt.timedelta(days=10)
            )
        guest = await make_user(db_session, None, list_guest=True)
        await add_member(
            db_session, event, guest, created_at=NOW - dt.timedelta(days=5)
        )

        task = await _task(db_session, event)
        task.created_at = NOW - dt.timedelta(days=9)
        full = await _shift(db_session, task, max_bookings=2)
        empty = await _shift(db_session, task, max_bookings=2)
        full.created_at = empty.created_at = NOW - dt.timedelta(days=9)
        # Three confirmed on a place for two count as two; a cancellation not at all.
        for member in members:
            await _book(db_session, full, member, created_at=NOW - dt.timedelta(days=8))
        await _book(
            db_session,
            empty,
            owner,
            status="cancelled",
            created_at=NOW - dt.timedelta(days=7),
        )
        await db_session.flush()

        row = _row(await _list(async_client), event)
        assert row["owner"] == {
            "user_id": str(owner.id),
            "label": "J. Becker",
            "active": True,
        }
        assert row["has_active_owner"] is True
        assert row["member_count"] == 5  # two owners and three helpers, no guest
        assert (row["slots_total"], row["slots_booked"]) == (4, 2)
        assert row["booked_percent"] == 50
        # The guest's membership is the newest thing in the event.
        assert row["last_activity_at"] == (NOW - dt.timedelta(days=5)).isoformat()

        later = NOW - dt.timedelta(hours=1)
        await _book(db_session, empty, members[0], created_at=later)
        row = _row(await _list(async_client), event)
        assert row["last_activity_at"] == later.isoformat()
        assert (row["slots_booked"], row["booked_percent"]) == (3, 75)

        raw = json.dumps(row)
        assert "Jonas" not in raw and "Maria" not in raw

    async def test_suspended_owner_and_no_places(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        gone = await make_user(db_session, "Maria Weber", active=False)
        created = NOW - dt.timedelta(days=3)
        event = await make_event(db_session, "Leer", owner=gone, created_at=created)

        row = _row(await _list(async_client), event)

        assert row["owner"] == {
            "user_id": str(gone.id),
            "label": "M. Weber",
            "active": False,
        }
        assert row["has_active_owner"] is False
        assert (row["slots_total"], row["slots_booked"]) == (0, 0)
        assert row["booked_percent"] is None
        # Nothing happened since it was made (with its owner).
        assert row["last_activity_at"] == created.isoformat()

    async def test_overbooked_shift_caps_at_full(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        event = await make_event(db_session, "Voll")
        task = await _task(db_session, event)
        shift = await _shift(db_session, task, max_bookings=1)
        for n in range(3):
            await _book(db_session, shift, await make_user(db_session, f"Gast {n}"))

        row = _row(await _list(async_client), event)

        assert row["owner"] is None
        assert row["has_active_owner"] is False
        assert (row["slots_total"], row["slots_booked"], row["booked_percent"]) == (
            1,
            1,
            100,
        )

    async def test_one_free_place_in_many_is_not_full(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        """199 of 200 would round to 100 and 1 of 300 to 0; the rows must still
        show the free place and the booking."""
        barely = await make_event(db_session, "Kaum gebucht")
        wide = await _shift(
            db_session, await _task(db_session, barely), max_bookings=300
        )
        await _book(db_session, wide, await make_user(db_session, "Erster Gast"))
        event = await make_event(db_session, "Fast voll")
        task = await _task(db_session, event)
        shift = await _shift(db_session, task, max_bookings=200)
        guests = [
            User(subject=f"local|fast-voll-{n}", name=f"Gast {n}") for n in range(199)
        ]
        db_session.add_all(guests)
        await db_session.flush()
        db_session.add_all(
            [
                Booking(shift_id=shift.id, user_id=g.id, status="confirmed")
                for g in guests
            ]
        )
        await db_session.flush()

        page = await _list(async_client)

        row = _row(page, event)
        assert (row["slots_total"], row["slots_booked"], row["booked_percent"]) == (
            200,
            199,
            99,
        )
        row = _row(page, barely)
        assert (row["slots_total"], row["slots_booked"], row["booked_percent"]) == (
            300,
            1,
            1,
        )

    async def test_page_costs_the_same_for_five_or_twenty_five(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        count_queries: CountQueries,
    ) -> None:
        async def seed(n: int) -> None:
            for i in range(n):
                owner = await make_user(db_session, f"Owner {i}")
                event = await make_event(
                    db_session, f"Fest {uuid.uuid4().hex[:6]}", owner=owner
                )
                await add_member(db_session, event, await make_user(db_session, None))
                task = await _task(db_session, event)
                await _book(
                    db_session, await _shift(db_session, task, max_bookings=3), owner
                )

        await seed(5)
        with count_queries() as few:
            assert len((await _list(async_client))["items"]) == 5  # pyright: ignore[reportArgumentType]
        await seed(20)
        with count_queries() as many:
            assert len((await _list(async_client))["items"]) == 25  # pyright: ignore[reportArgumentType]

        assert few
        assert len(many) == len(few)


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestOwnerCandidates:
    async def test_only_usable_accounts_with_their_role(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_admin_user: User,
    ) -> None:
        event = await make_event(db_session, "Kandidatenfest")
        helper = await make_user(db_session, "Anna Kandidat", email="anna@example.org")
        await add_member(db_session, event, helper, "admin")
        stranger = await make_user(db_session, "Bert Fremd", email="kandi@example.org")
        await make_user(db_session, "Kandidat Gast", list_guest=True)
        await make_user(db_session, "Kandidat Sandbox", sandbox=True)
        await make_user(db_session, "Kandidat Gesperrt", active=False)
        await make_user(db_session, "Kandidat Wartend", approval="pending")

        response = await async_client.get(
            f"{API}/events/{event.id}/owner-candidates",
            params={"q": "KANDI", "reason": "Owner gesucht"},
        )

        assert response.status_code == 200, response.text
        assert response.json() == [
            {
                "user_id": str(helper.id),
                "label": "A. Kandidat",
                "email": "anna@example.org",
                "event_role": "admin",
            },
            {
                "user_id": str(stranger.id),
                "label": "B. Fremd",
                "email": "kandi@example.org",
                "event_role": None,
            },
        ]

        [view] = await audit_rows(db_session, "personal_data.viewed")
        assert view.actor_id == test_admin_user.id
        assert view.actor_label == "A. U."
        assert (view.target_type, view.target_id, view.target_label) == (
            "event",
            event.id,
            "Kandidatenfest",
        )
        assert view.reason == "Owner gesucht"
        assert view.details == {"scope": "owner_candidates", "result_count": 2}
        assert "kandi" not in json.dumps(view.details).lower()

        # A second search within ten minutes writes no second row.
        again = await async_client.get(
            f"{API}/events/{event.id}/owner-candidates", params={"q": "anna"}
        )
        assert again.status_code == 200
        assert len(await audit_rows(db_session, "personal_data.viewed")) == 1

    async def test_result_count_is_every_match(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        event = await make_event(db_session, "Viele")
        for n in range(OWNER_CANDIDATE_LIMIT + 2):
            await make_user(db_session, f"Viel Treffer{n:02d}")

        response = await async_client.get(
            f"{API}/events/{event.id}/owner-candidates", params={"q": "treffer"}
        )

        assert response.status_code == 200, response.text
        assert len(response.json()) == OWNER_CANDIDATE_LIMIT
        [view] = await audit_rows(db_session, "personal_data.viewed")
        assert view.details["result_count"] == OWNER_CANDIDATE_LIMIT + 2

    async def test_query_too_short(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        event = await make_event(db_session, "Kurz")
        response = await async_client.get(
            f"{API}/events/{event.id}/owner-candidates", params={"q": "an"}
        )
        assert response.status_code == 422

    async def test_sandbox_event_is_not_found(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_sandbox: SandboxSetup,
    ) -> None:
        response = await async_client.get(
            f"{API}/events/{test_sandbox.event.id}/owner-candidates",
            params={"q": "sandbox"},
        )
        assert response.status_code == 404
        assert response.json()["code"] == "event.not_found"
        assert await audit_rows(db_session) == []


async def _assign(
    client: AsyncClient,
    event: Event,
    user: User,
    *,
    password: str | None = TEST_USER_PASSWORD,
    reason: str = REASON,
    notify: bool = False,
) -> Response:
    body: dict[str, object] = {
        "user_id": str(user.id),
        "reason": reason,
        "notify": notify,
    }
    if password is not None:
        body["password"] = password
    return await client.post(f"{API}/events/{event.id}/owner", json=body)


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestAssignOwner:
    @pytest.fixture
    async def two_owners(self, db_session: AsyncSession) -> tuple[Event, User, User]:
        """An event left with two owners, as the old superadmin transfer could."""
        first = await make_user(db_session, "Erika Erste", active=False)
        second = await make_user(db_session, "Zora Zweite")
        event = await make_event(
            db_session, "Zwei Owner", owner=first, created_at=NOW - dt.timedelta(days=9)
        )
        await add_member(
            db_session, event, second, "owner", created_at=NOW - dt.timedelta(days=8)
        )
        return event, first, second

    async def test_without_password_or_grace_changes_nothing(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        two_owners: tuple[Event, User, User],
    ) -> None:
        event, first, second = two_owners
        target = await make_user(db_session, "Theo Neu")

        response = await _assign(async_client, event, target, password=None)

        assert response.status_code == 403
        body = response.json()
        assert body["code"] == "admin.reauth_required"
        assert body["grace_minutes"] == 10
        assert await role_of(db_session, event, target) is None
        assert await role_of(db_session, event, first) == "owner"
        assert await role_of(db_session, event, second) == "owner"
        assert await audit_rows(db_session) == []

    async def test_wrong_password_is_logged(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        two_owners: tuple[Event, User, User],
        test_admin_user: User,
    ) -> None:
        event, _first, _second = two_owners
        target = await make_user(db_session, "Theo Neu")

        response = await _assign(async_client, event, target, password="falsch")

        assert response.status_code == 403
        assert response.json()["code"] == "admin.password_incorrect"
        assert await role_of(db_session, event, target) is None
        [failed] = await audit_rows(db_session)
        assert failed.action == "reauth.failed"
        assert failed.actor_id == test_admin_user.id
        assert failed.target_type == "session"
        assert failed.target_id is None  # no session under the header-less client

    async def test_assigns_one_owner_and_demotes_the_rest(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        two_owners: tuple[Event, User, User],
    ) -> None:
        event, first, second = two_owners
        target = await make_user(db_session, "Theo Neumann")
        await add_member(db_session, event, target, "member")

        response = await _assign(async_client, event, target)

        assert response.status_code == 200, response.text
        row = response.json()
        assert row["id"] == str(event.id)
        assert row["owner"] == {
            "user_id": str(target.id),
            "label": "T. Neumann",
            "active": True,
        }
        assert row["has_active_owner"] is True
        assert await role_of(db_session, event, target) == "owner"
        assert await role_of(db_session, event, first) == "admin"
        assert await role_of(db_session, event, second) == "admin"
        await db_session.refresh(event)
        assert event.created_by_id == target.id

        [entry] = await audit_rows(db_session)
        assert entry.action == "event.owner_assigned"
        assert (entry.target_type, entry.target_id, entry.target_label) == (
            "event",
            event.id,
            "Zwei Owner",
        )
        assert entry.reason == REASON
        assert entry.confirmed_by_password is True
        assert entry.details == {
            "reauth": "password",
            "new_owner_id": str(target.id),
            "new_owner_label": "T. Neumann",
            "target_previous_role": "member",
            "previous_owner_ids": [str(first.id), str(second.id)],
            "previous_owner_labels": ["E. Erste", "Z. Zweite"],
        }

    @pytest.mark.parametrize("notify", [True, False])
    async def test_notifies_the_new_owner_when_asked(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
        two_owners: tuple[Event, User, User],
        notify: bool,
    ) -> None:
        sent: list[dict[str, object]] = []

        async def record(**kwargs: object) -> None:
            sent.append(kwargs)

        monkeypatch.setattr(triggers, "dispatch_event_role_changed", record)
        event, _first, _second = two_owners
        target = await make_user(db_session, "Theo Neu")

        response = await _assign(async_client, event, target, notify=notify)

        assert response.status_code == 200, response.text
        expected = [{"event_id": event.id, "user_id": target.id, "role": "owner"}]
        assert sent == (expected if notify else [])

    async def test_non_member_becomes_owner(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        two_owners: tuple[Event, User, User],
    ) -> None:
        event, _first, _second = two_owners
        target = await make_user(db_session, "Nora Nichtmitglied")

        response = await _assign(async_client, event, target)

        assert response.status_code == 200, response.text
        assert await role_of(db_session, event, target) == "owner"
        [entry] = await audit_rows(db_session)
        assert entry.details["target_previous_role"] is None

    async def test_pending_join_request_goes(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        two_owners: tuple[Event, User, User],
    ) -> None:
        """Left pending, an event admin could approve it and demote the owner."""
        event, _first, _second = two_owners
        target = await make_user(db_session, "Jana Anfrage")
        _ = await crud_join_request.upsert_pending(
            db_session, user_id=target.id, event_id=event.id, message=None
        )

        response = await _assign(async_client, event, target)

        assert response.status_code == 200, response.text
        assert (
            await crud_join_request.get(
                db_session, user_id=target.id, event_id=event.id
            )
            is None
        )

    async def test_event_without_any_owner(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        event = await make_event(db_session, "Verwaist")
        target = await make_user(db_session, "Nora Neu")

        response = await _assign(async_client, event, target)

        assert response.status_code == 200, response.text
        [entry] = await audit_rows(db_session)
        assert entry.details["previous_owner_ids"] == []

    async def test_sandbox_event_is_not_found(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_sandbox: SandboxSetup,
    ) -> None:
        target = await make_user(db_session, "Theo Neu")
        # Even without a password: the 404 comes before the re-auth gate.
        response = await _assign(
            async_client, test_sandbox.event, target, password=None
        )
        assert response.status_code == 404
        assert response.json()["code"] == "event.not_found"
        assert await audit_rows(db_session) == []

    async def test_missing_event_is_not_found(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        target = await make_user(db_session, "Theo Neu")
        response = await async_client.post(
            f"{API}/events/{uuid.uuid4()}/owner",
            json={"user_id": str(target.id), "reason": REASON},
        )
        assert response.status_code == 404

    @pytest.mark.parametrize(
        ("kind", "status", "code"),
        [
            ("guest", 404, "user.transfer_target_not_found"),
            ("sandbox", 404, "user.transfer_target_not_found"),
            ("missing", 404, "user.transfer_target_not_found"),
            ("inactive", 400, "user.transfer_target_inactive"),
            ("pending", 422, "admin.owner_target_unapproved"),
        ],
    )
    async def test_unusable_target(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        two_owners: tuple[Event, User, User],
        kind: str,
        status: int,
        code: str,
    ) -> None:
        event, first, _second = two_owners
        if kind == "missing":
            target = User(id=uuid.uuid4(), subject="local|nobody", roles=[])
        else:
            target = await make_user(
                db_session,
                "Theo Ziel",
                list_guest=kind == "guest",
                sandbox=kind == "sandbox",
                active=kind != "inactive",
                approval="pending" if kind == "pending" else "approved",
            )

        response = await _assign(async_client, event, target)

        assert response.status_code == status
        assert response.json()["code"] == code
        assert await role_of(db_session, event, first) == "owner"
        assert await audit_rows(db_session, "event.owner_assigned") == []

    async def test_sole_owner_already(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        owner = await make_user(db_session, "Olga Owner")
        event = await make_event(db_session, "Schon Owner", owner=owner)

        response = await _assign(async_client, event, owner)

        assert response.status_code == 422
        assert response.json()["code"] == "event.already_owner"

    async def test_one_of_two_owners_becomes_the_only_one(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        two_owners: tuple[Event, User, User],
    ) -> None:
        event, first, second = two_owners

        response = await _assign(async_client, event, second)

        assert response.status_code == 200, response.text
        assert await role_of(db_session, event, second) == "owner"
        assert await role_of(db_session, event, first) == "admin"
        [entry] = await audit_rows(db_session)
        assert entry.details["target_previous_role"] == "owner"
        assert entry.details["previous_owner_ids"] == [str(first.id)]

    @pytest.mark.parametrize("reason", ["", "  ", "ab", "  ab  ", "x" * 501])
    async def test_reason_is_required(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        two_owners: tuple[Event, User, User],
        reason: str,
    ) -> None:
        event, _first, _second = two_owners
        target = await make_user(db_session, "Theo Neu")

        response = await _assign(async_client, event, target, reason=reason)

        assert response.status_code == 422
        assert await audit_rows(db_session) == []

    async def test_reason_is_stored_stripped(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        two_owners: tuple[Event, User, User],
    ) -> None:
        event, _first, _second = two_owners
        target = await make_user(db_session, "Theo Neu")

        response = await _assign(async_client, event, target, reason="  Grund  ")

        assert response.status_code == 200
        [entry] = await audit_rows(db_session)
        assert entry.reason == "Grund"


async def _delete(
    client: AsyncClient,
    event_id: uuid.UUID,
    *,
    password: str | None = TEST_USER_PASSWORD,
    reason: str = "Doppelt angelegt",
) -> Response:
    body: dict[str, object] = {"reason": reason}
    if password is not None:
        body["password"] = password
    return await client.request("DELETE", f"{API}/events/{event_id}", json=body)


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestDeleteEvent:
    async def test_without_password_or_grace(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        event = await make_event(db_session, "Bleibt")

        response = await _delete(async_client, event.id, password=None)

        assert response.status_code == 403
        assert response.json()["code"] == "admin.reauth_required"
        assert await db_session.get(Event, event.id) is not None
        assert await audit_rows(db_session) == []

    async def test_wrong_password(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        event = await make_event(db_session, "Bleibt")

        response = await _delete(async_client, event.id, password="falsch")

        assert response.status_code == 403
        assert response.json()["code"] == "admin.password_incorrect"
        assert await db_session.get(Event, event.id) is not None
        assert [r.action for r in await audit_rows(db_session)] == ["reauth.failed"]

    async def test_deletes_and_keeps_the_tasks(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        owner = await make_user(db_session, "Olga Owner")
        event = await make_event(
            db_session,
            "Weg damit",
            start=dt.date(2026, 12, 10),
            end=dt.date(2026, 12, 12),
            owner=owner,
        )
        await add_member(db_session, event, await make_user(db_session, "Helfer"))
        task = await _task(db_session, event)
        event_id = event.id

        response = await _delete(async_client, event_id)

        assert response.status_code == 204, response.text
        assert await db_session.get(Event, event_id) is None
        await db_session.refresh(task)
        assert task.event_id is None
        memberships = await db_session.scalar(
            select(col(EventMembership.id)).where(
                col(EventMembership.event_id) == event_id
            )
        )
        assert memberships is None

        [entry] = await audit_rows(db_session)
        assert entry.action == "event.deleted"
        assert (entry.target_type, entry.target_id, entry.target_label) == (
            "event",
            event_id,
            "Weg damit",
        )
        assert entry.reason == "Doppelt angelegt"
        assert entry.confirmed_by_password is True
        assert entry.details == {
            "reauth": "password",
            "start_date": "2026-12-10",
            "end_date": "2026-12-12",
            "member_count": 2,
        }

    async def test_sandbox_event_is_not_found(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_sandbox: SandboxSetup,
    ) -> None:
        response = await _delete(async_client, test_sandbox.event.id)

        assert response.status_code == 404
        assert response.json()["code"] == "event.not_found"
        assert await db_session.get(Event, test_sandbox.event.id) is not None
        assert await audit_rows(db_session) == []

    async def test_reason_is_required(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        event = await make_event(db_session, "Bleibt")
        response = await _delete(async_client, event.id, reason=" ")
        assert response.status_code == 422
        missing = await async_client.request(
            "DELETE", f"{API}/events/{event.id}", json={"password": TEST_USER_PASSWORD}
        )
        assert missing.status_code == 422
        assert await db_session.get(Event, event.id) is not None


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestFeatured:
    async def _put(
        self, client: AsyncClient, event_id: uuid.UUID, on: bool
    ) -> Response:
        return await client.put(
            f"{API}/events/{event_id}/featured", json={"is_featured": on}
        )

    async def test_audited_only_on_change(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        owner = await make_user(db_session, "Olga Owner")
        event = await make_event(db_session, "Hervorgehoben", owner=owner)

        first = await self._put(async_client, event.id, True)
        assert first.status_code == 200, first.text
        assert first.json()["is_featured"] is True
        assert first.json()["owner"]["label"] == "O. Owner"
        assert (await self._put(async_client, event.id, True)).status_code == 200
        assert (await self._put(async_client, event.id, False)).json()[
            "is_featured"
        ] is False
        assert (await self._put(async_client, event.id, False)).status_code == 200

        rows = await audit_rows(db_session)
        assert [r.action for r in rows] == ["event.featured", "event.unfeatured"]
        assert all(
            (r.target_type, r.target_id, r.target_label, r.confirmed_by_password)
            == ("event", event.id, "Hervorgehoben", False)
            for r in rows
        )

    async def test_private_event_cannot_be_featured(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        event = await make_event(db_session, "Privat", visibility="private")

        response = await self._put(async_client, event.id, True)

        assert response.status_code == 422
        assert response.json()["code"] == "event.feature_requires_public"
        # Taking one off is always allowed (and here changes nothing).
        assert (await self._put(async_client, event.id, False)).status_code == 200
        assert await audit_rows(db_session) == []

    async def test_sandbox_is_not_found_rather_than_refused(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_sandbox: SandboxSetup,
    ) -> None:
        response = await self._put(async_client, test_sandbox.event.id, True)

        assert response.status_code == 404
        assert response.json()["code"] == "event.not_found"
        assert await audit_rows(db_session) == []
