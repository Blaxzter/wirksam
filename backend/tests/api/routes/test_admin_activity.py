"""``GET /admin/activity`` (the platform feed) and ``GET /admin/audit``.

The feed is seeded with one item of each kind across two local days in
Berlin (20 and 21 November 2026) and one older day (1 October, when the
helpers' accounts were made). Everything a fixture makes on the real clock is
newer than ``BEFORE``, so pages asked for before it see only the seeded items.
"""

import datetime as dt
import json

import pytest
from httpx import AsyncClient
from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.core.config import settings
from app.logic.admin import activity, audit
from app.models.booking import Booking
from app.models.event import Event
from app.models.event_membership import EventMembership
from app.models.help_request import HelpRequest, HelpRequestRecipient
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from tests.fixtures.admin import add_member, make_event, make_user
from tests.fixtures.clock import set_instant
from tests.fixtures.sandbox import SandboxSetup
from tests.fixtures.shared_lists import ListGuestFactory, SharedListFactory

API = "/api/v1/admin"

#: Midnight UTC after the two seeded days (01:00 on 22 November in Berlin).
BEFORE = dt.datetime(2026, 11, 22, 0, 0)
ACCOUNTS_MADE = dt.datetime(2026, 10, 1, 5, 10)  # 07:10 in Berlin (summer time)
D1 = dt.date(2026, 11, 20)
D2 = dt.date(2026, 11, 21)


def _at(day: dt.date, hour: int, minute: int = 0) -> dt.datetime:
    """A naive UTC time on ``day`` (Berlin is an hour ahead in November)."""
    return dt.datetime.combine(day, dt.time(hour, minute))


class Seeded:
    event: Event
    owner: User
    list_id: str
    help_task: Task


@pytest.fixture
async def seeded(
    db_session: AsyncSession,
    make_shared_list: SharedListFactory,
    make_list_guest: ListGuestFactory,
    test_sandbox: SandboxSetup,
) -> Seeded:
    # A demo beside the data, whose own feed items must never show.
    assert test_sandbox.event.is_sandbox
    owner = await make_user(db_session, "Maria Weber", created_at=ACCOUNTS_MADE)
    helpers = [
        await make_user(db_session, f"Helfer {n}", created_at=ACCOUNTS_MADE)
        for n in range(3)
    ]

    # 21 Nov: an event is made, and two accounts register in one hour.
    event = await make_event(
        db_session, "Gemeindefest", owner=owner, created_at=_at(D2, 10)
    )
    await make_user(db_session, "Neu Eins", created_at=_at(D2, 9, 10))
    await make_user(
        db_session, "Neu Zwei", approval="pending", created_at=_at(D2, 9, 40)
    )

    # 20 Nov: two people join (the owner and a list guest do not count) ...
    await add_member(db_session, event, helpers[0], created_at=_at(D1, 8, 10))
    await add_member(db_session, event, helpers[1], "admin", created_at=_at(D1, 8, 30))
    guest_member = await make_user(db_session, None, list_guest=True)
    await add_member(db_session, event, guest_member, created_at=_at(D1, 8, 20))

    task = Task(
        name="Aufbau",
        start_date=dt.date(2026, 12, 10),
        end_date=dt.date(2026, 12, 10),
        status="published",
        event_id=event.id,
        created_by_id=owner.id,
    )
    db_session.add(task)
    await db_session.flush()
    shift = Shift(task_id=task.id, title="Bühne", date=task.start_date, max_bookings=5)
    help_shift = Shift(
        task_id=task.id, title="Hilfe", date=task.start_date, max_bookings=5
    )
    db_session.add_all([shift, help_shift])
    await db_session.flush()

    # ... a help call reaches two of them ...
    help_request = HelpRequest(
        event_id=event.id,
        task_id=task.id,
        shift_id=help_shift.id,
        requested_by_id=owner.id,
        needed=2,
    )
    help_request.created_at = _at(D1, 12)
    db_session.add(help_request)
    await db_session.flush()
    db_session.add_all(
        [
            HelpRequestRecipient(help_request_id=help_request.id, user_id=h.id)
            for h in helpers[:2]
        ]
    )

    # ... and two sign up through a shared list, one of them as a list guest.
    shared_list = await make_shared_list(
        event=event, tasks=[task], created_by=owner, title="Helfer fürs Fest"
    )
    guest = await make_list_guest(shared_list, name="Gerda Gast", shifts=[shift])
    guest.bookings[0].created_at = _at(D1, 15, 5)
    member_booking = Booking(
        shift_id=shift.id,
        user_id=helpers[2].id,
        status="confirmed",
        shared_list_id=shared_list.id,
    )
    member_booking.created_at = _at(D1, 15, 20)
    db_session.add(member_booking)
    await db_session.flush()

    # The list guests and the sandbox's accounts are made on the real clock,
    # after BEFORE. Move them into the hour the two accounts registered in, so
    # it is the filter that keeps them out of ``accounts.registered``.
    await db_session.execute(
        update(User)
        .where(or_(col(User.is_sandbox), col(User.is_list_guest)))
        .values(created_at=_at(D2, 9, 30))
    )

    out = Seeded()
    out.event, out.owner, out.list_id, out.help_task = (
        event,
        owner,
        str(shared_list.id),
        task,
    )
    return out


async def _page(
    client: AsyncClient, *, before: str | None, limit: int
) -> dict[str, object]:
    params: dict[str, str | int] = {"limit": limit}
    if before is not None:
        params["before"] = before
    response = await client.get(f"{API}/activity", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _kinds(page: dict[str, object]) -> list[tuple[str, str]]:
    items = page["items"]
    assert isinstance(items, list)
    return [(i["kind"], i["ts"]) for i in items]  # pyright: ignore[reportUnknownVariableType]


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestFeed:
    async def test_items_of_each_kind(
        self, async_client: AsyncClient, seeded: Seeded
    ) -> None:
        page = await _page(async_client, before=BEFORE.isoformat(), limit=100)
        items = page["items"]
        assert isinstance(items, list)
        event_id = str(seeded.event.id)
        blank = {
            "event_id": None,
            "event_name": None,
            "shared_list_id": None,
            "list_title": None,
            "task_name": None,
            "actor_label": None,
            "count": None,
            "pending_count": None,
            "guest_count": None,
        }
        assert items == [
            {
                **blank,
                "ts": "2026-11-21T10:00:00",
                "day": "2026-11-21",
                "kind": "event.created",
                "event_id": event_id,
                "event_name": "Gemeindefest",
                "actor_label": "M. Weber",
            },
            {
                **blank,
                "ts": "2026-11-21T09:00:00",
                "day": "2026-11-21",
                "kind": "accounts.registered",
                "count": 2,
                "pending_count": 1,
            },
            {
                **blank,
                "ts": "2026-11-20T15:00:00",
                "day": "2026-11-20",
                "kind": "shared_list.signups",
                "event_id": event_id,
                "event_name": "Gemeindefest",
                "shared_list_id": seeded.list_id,
                "list_title": "Helfer fürs Fest",
                "count": 2,
                "guest_count": 1,
            },
            {
                **blank,
                "ts": "2026-11-20T12:00:00",
                "day": "2026-11-20",
                "kind": "help_request.created",
                "event_id": event_id,
                "event_name": "Gemeindefest",
                "task_name": "Aufbau",
                "count": 2,
            },
            {
                **blank,
                "ts": "2026-11-20T08:00:00",
                "day": "2026-11-20",
                "kind": "event.members_joined",
                "event_id": event_id,
                "event_name": "Gemeindefest",
                "count": 2,
            },
            {
                **blank,
                "ts": "2026-10-01T05:00:00",
                "day": "2026-10-01",
                "kind": "accounts.registered",
                "count": 4,
                "pending_count": 0,
            },
        ]
        assert page["next_before"] is None
        raw = json.dumps(page)
        assert "Maria" not in raw
        assert "Gerda" not in raw

    async def test_a_change_of_owner_rewrites_no_past_joins(
        self, async_client: AsyncClient, db_session: AsyncSession, seeded: Seeded
    ) -> None:
        """The creator's membership is left out by when it was made, not by
        today's role: demoting the creator and promoting someone who did join
        leaves every ``event.members_joined`` item as it was."""

        def joins(page: dict[str, object]) -> list[object]:
            items = page["items"]
            assert isinstance(items, list)
            return [i for i in items if i["kind"] == "event.members_joined"]  # pyright: ignore[reportUnknownVariableType]

        before = joins(await _page(async_client, before=BEFORE.isoformat(), limit=100))
        promoted = await db_session.scalar(
            select(EventMembership).where(
                col(EventMembership.event_id) == seeded.event.id,
                col(EventMembership.role) == "admin",
            )
        )
        demoted = await db_session.scalar(
            select(EventMembership).where(
                col(EventMembership.event_id) == seeded.event.id,
                col(EventMembership.user_id) == seeded.owner.id,
            )
        )
        assert promoted is not None and demoted is not None
        promoted.role, demoted.role = "owner", "admin"
        seeded.event.created_by_id = promoted.user_id
        db_session.add_all([promoted, demoted, seeded.event])
        await db_session.flush()

        after = joins(await _page(async_client, before=BEFORE.isoformat(), limit=100))

        assert after == before
        assert [i["count"] for i in after] == [2]  # pyright: ignore[reportIndexIssue,reportCallIssue,reportArgumentType]

    async def test_pages_are_whole_days(
        self, async_client: AsyncClient, seeded: Seeded
    ) -> None:
        # One item asked for: the rest of its day (21 Nov) comes along.
        first = await _page(async_client, before=BEFORE.isoformat(), limit=1)
        assert _kinds(first) == [
            ("event.created", "2026-11-21T10:00:00"),
            ("accounts.registered", "2026-11-21T09:00:00"),
        ]
        # Local midnight of 21 Nov in Berlin, as naive UTC.
        assert first["next_before"] == "2026-11-20T23:00:00"

        second = await _page(async_client, before="2026-11-20T23:00:00", limit=2)
        assert _kinds(second) == [
            ("shared_list.signups", "2026-11-20T15:00:00"),
            ("help_request.created", "2026-11-20T12:00:00"),
            ("event.members_joined", "2026-11-20T08:00:00"),
        ]
        assert second["next_before"] == "2026-11-19T23:00:00"

        # Fewer left than asked for: all of it, and nothing after.
        last = await _page(async_client, before="2026-11-19T23:00:00", limit=2)
        assert _kinds(last) == [("accounts.registered", "2026-10-01T05:00:00")]
        assert last["next_before"] is None

        # Exactly as many left as asked for: still nothing after, and the
        # day starts at midnight of summer time (UTC+2).
        exact = await _page(async_client, before="2026-11-19T23:00:00", limit=1)
        assert _kinds(exact) == [("accounts.registered", "2026-10-01T05:00:00")]
        assert exact["next_before"] is None

    async def test_aware_before_is_read_as_utc(
        self, async_client: AsyncClient, seeded: Seeded
    ) -> None:
        aware = await _page(async_client, before="2026-11-22T01:00:00+01:00", limit=1)
        naive = await _page(async_client, before=BEFORE.isoformat(), limit=1)
        assert aware == naive

    async def test_a_busy_last_day_is_cut_visibly(
        self,
        async_client: AsyncClient,
        seeded: Seeded,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """The cap counts the last day's items only, not the newer days'."""
        monkeypatch.setattr(activity, "DAY_CAP", 2)
        page = await _page(async_client, before=BEFORE.isoformat(), limit=3)
        assert _kinds(page) == [
            ("event.created", "2026-11-21T10:00:00"),
            ("accounts.registered", "2026-11-21T09:00:00"),
            ("shared_list.signups", "2026-11-20T15:00:00"),
            ("help_request.created", "2026-11-20T12:00:00"),
        ]
        assert page["truncated"] is True
        assert page["next_before"] == "2026-11-19T23:00:00"

        whole = await _page(async_client, before=BEFORE.isoformat(), limit=1)
        assert whole["truncated"] is False

    async def test_hours_are_local_in_a_half_hour_zone(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """In Kolkata (UTC+5:30) local midnight is 18:30 UTC: an account made
        just before it and two just after are two hours on two days."""
        monkeypatch.setattr(settings, "EVENT_TIMEZONE", "Asia/Kolkata")
        for minute in (10, 30, 50):
            await make_user(
                db_session, None, created_at=dt.datetime(2026, 9, 10, 18, minute)
            )

        first = await _page(async_client, before="2026-09-11T00:00:00", limit=1)
        assert [(i["ts"], i["day"], i["count"]) for i in first["items"]] == [  # pyright: ignore[reportGeneralTypeIssues,reportUnknownVariableType]
            ("2026-09-10T18:30:00", "2026-09-11", 2)
        ]
        assert first["next_before"] == "2026-09-10T18:30:00"

        second = await _page(async_client, before="2026-09-10T18:30:00", limit=1)
        assert [(i["ts"], i["day"], i["count"]) for i in second["items"]] == [  # pyright: ignore[reportGeneralTypeIssues,reportUnknownVariableType]
            ("2026-09-10T17:30:00", "2026-09-10", 1)
        ]

    async def test_sandbox_never_appears(
        self, async_client: AsyncClient, seeded: Seeded, test_sandbox: SandboxSetup
    ) -> None:
        page = await _page(async_client, before=None, limit=100)
        raw = json.dumps(page)
        assert str(test_sandbox.event.id) not in raw
        assert test_sandbox.event.name not in raw
        # The seeded items are there, behind the fixtures' newer ones.
        assert str(seeded.event.id) in raw

    async def test_overview_shows_the_newest_items(
        self, async_client: AsyncClient, seeded: Seeded
    ) -> None:
        recent = (await async_client.get(f"{API}/overview")).json()["recent_activity"]
        newest = await _page(async_client, before=None, limit=6)
        assert len(recent) == 6
        assert recent == newest["items"][:6]  # pyright: ignore[reportIndexIssue]

    @pytest.mark.parametrize("limit", [0, 101])
    async def test_limit_out_of_range(
        self, async_client: AsyncClient, limit: int
    ) -> None:
        response = await async_client.get(f"{API}/activity", params={"limit": limit})
        assert response.status_code == 422


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestAuditList:
    async def test_newest_first_filtered_and_counted(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
        test_admin_user: User,
    ) -> None:
        start = dt.datetime(2026, 11, 1, 9, 0)
        actions: list[audit.AdminAuditAction] = [
            "event.featured",
            "user.approved",
            "event.unfeatured",
            "event.featured",
        ]
        ids: list[int] = []
        for n, action in enumerate(actions):
            # The last two share a timestamp; the id breaks the tie.
            set_instant(monkeypatch, start + dt.timedelta(minutes=min(n, 2)))
            row = await audit.record(
                db_session,
                actor=test_admin_user,
                action=action,
                target_type="event",
                reason=f"Grund {n}",
                details={"n": n},
            )
            assert row.id is not None
            ids.append(row.id)

        everything = (await async_client.get(f"{API}/audit")).json()
        assert everything["total"] == 4
        assert [i["id"] for i in everything["items"]] == ids[::-1]
        newest = everything["items"][0]
        assert newest == {
            "id": ids[3],
            "created_at": "2026-11-01T09:02:00",
            "actor_id": str(test_admin_user.id),
            "actor_label": "A. U.",
            "action": "event.featured",
            "target_type": "event",
            "target_id": None,
            "target_label": None,
            "reason": "Grund 3",
            "confirmed_by_password": False,
            "details": {"n": 3},
        }

        featured = (
            await async_client.get(f"{API}/audit", params={"action": "event.featured"})
        ).json()
        assert featured["total"] == 2
        assert [i["id"] for i in featured["items"]] == [ids[3], ids[0]]

        page = (
            await async_client.get(f"{API}/audit", params={"skip": 1, "limit": 2})
        ).json()
        assert (page["total"], page["skip"], page["limit"]) == (4, 1, 2)
        assert [i["id"] for i in page["items"]] == [ids[2], ids[1]]

        # Reading the log is not itself logged.
        assert (await async_client.get(f"{API}/audit")).json()["total"] == 4

    async def test_unknown_action_is_refused(self, async_client: AsyncClient) -> None:
        response = await async_client.get(
            f"{API}/audit", params={"action": "user.hacked"}
        )
        assert response.status_code == 422
