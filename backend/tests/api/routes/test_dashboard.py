"""Route tests for Dashboard endpoints."""

import datetime as dt
from collections.abc import Callable
from typing import Any

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.booking import Booking
from app.models.event import Event
from app.models.event_membership import EventMembership
from app.models.event_team import EventTeam, EventTeamMember
from app.models.location import Location
from app.models.shift import Shift
from app.models.task import Task
from app.models.task_manager import TaskManager
from app.models.user import User
from tests.fixtures.client import act_as
from tests.fixtures.clock import set_instant

TOMORROW = dt.date.today() + dt.timedelta(days=1)
YESTERDAY = dt.date.today() - dt.timedelta(days=1)


async def _add_shift(
    db_session: AsyncSession,
    task: Task,
    *,
    title: str = "Einlass",
    date: dt.date = TOMORROW,
    start: dt.time | None = dt.time(9, 0),
    end: dt.time | None = dt.time(12, 30),
    capacity: int = 2,
    location: Location | None = None,
) -> Shift:
    shift = Shift(
        task_id=task.id,
        title=title,
        date=date,
        start_time=start,
        end_time=end,
        location=location.name if location else "Haupteingang",
        location_id=location.id if location else None,
        max_bookings=capacity,
    )
    db_session.add(shift)
    await db_session.flush()
    await db_session.refresh(shift)
    return shift


async def _book(db_session: AsyncSession, shift: Shift, user: User) -> Booking:
    booking = Booking(shift_id=shift.id, user_id=user.id, status="confirmed")
    db_session.add(booking)
    await db_session.flush()
    await db_session.refresh(booking)
    return booking


@pytest.mark.asyncio
class TestDashboardFeed:
    """The one request /app/home is built from."""

    async def test_returns_every_section(self, async_client: AsyncClient):
        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.status_code == 200
        data = r.json()
        for key in (
            "my_shifts",
            "my_shift_count",
            "my_minutes",
            "open_shifts",
            "open_shift_count",
            "open_places",
            "attention",
            "pending_join_request_count",
            "pending_team_request_count",
        ):
            assert key in data

    async def test_my_shift_carries_its_job_and_event(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_event: Event,
        test_user: User,
    ):
        """A booked shift arrives with everything the row renders."""
        shift = await _add_shift(db_session, test_task)
        await _book(db_session, shift, test_user)

        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.status_code == 200
        data = r.json()
        assert data["my_shift_count"] == 1
        mine = data["my_shifts"][0]
        assert mine["shift_id"] == str(shift.id)
        assert mine["task_name"] == test_task.name
        assert mine["event_name"] == test_event.name
        assert mine["location"] == "Haupteingang"
        assert mine["taken"] == 1
        assert mine["capacity"] == 2
        # 09:00–12:30
        assert data["my_minutes"] == 210

    async def test_shifts_carry_their_venue_location(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_event: Event,
        test_user: User,
    ):
        """The id lets a row point at its spot on the venue map.

        A shift whose place is only free text has nothing to point at, so it
        sends ``null`` rather than leaving the field out.
        """
        stage = Location(event_id=test_event.id, name="Bühne")
        db_session.add(stage)
        await db_session.flush()
        on_stage = await _add_shift(
            db_session, test_task, title="Meine Bühne", location=stage
        )
        await _book(db_session, on_stage, test_user)
        anywhere = await _add_shift(db_session, test_task, title="Mein Irgendwo")
        await _book(db_session, anywhere, test_user)
        await _add_shift(db_session, test_task, title="Offen Bühne", location=stage)
        await _add_shift(db_session, test_task, title="Offen Irgendwo")

        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.status_code == 200
        data = r.json()
        booked = {s["title"]: s for s in data["my_shifts"]}
        assert booked["Meine Bühne"]["location_id"] == str(stage.id)
        assert booked["Meine Bühne"]["location"] == "Bühne"
        assert booked["Mein Irgendwo"]["location_id"] is None
        offered = {s["title"]: s for s in data["open_shifts"]}
        assert offered["Offen Bühne"]["location_id"] == str(stage.id)
        assert offered["Offen Irgendwo"]["location_id"] is None
        assert offered["Offen Irgendwo"]["location"] == "Haupteingang"

    async def test_past_shifts_are_not_upcoming(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_user: User,
    ):
        shift = await _add_shift(db_session, test_task, date=YESTERDAY)
        await _book(db_session, shift, test_user)

        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.json()["my_shift_count"] == 0

    async def test_a_shift_that_has_started_stays_until_it_ends(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_user: User,
        wall_clock: Callable[[dt.datetime], None],
    ):
        """Somebody who opens the dashboard while on duty still sees that duty.

        The feed used to drop a shift the moment it started, so the card said
        "nothing booked yet" to a volunteer standing at their post.
        """
        wall_clock(dt.datetime.combine(TOMORROW, dt.time(12, 0)))
        running = await _add_shift(
            db_session,
            test_task,
            title="Läuft",
            start=dt.time(11, 50),
            end=dt.time(14, 0),
        )
        await _book(db_session, running, test_user)
        untimed = await _add_shift(
            db_session, test_task, title="Ganzer Tag", start=None, end=None
        )
        await _book(db_session, untimed, test_user)
        over = await _add_shift(
            db_session,
            test_task,
            title="Vorbei",
            start=dt.time(9, 0),
            end=dt.time(11, 30),
        )
        await _book(db_session, over, test_user)
        begun = await _add_shift(
            db_session,
            test_task,
            title="Angefangen",
            start=dt.time(11, 50),
            end=dt.time(14, 0),
        )

        r = await async_client.get("/api/v1/dashboard/feed")

        data = r.json()
        assert sorted(s["title"] for s in data["my_shifts"]) == ["Ganzer Tag", "Läuft"]
        assert data["my_shift_count"] == 2
        # Offering a shift that is already under way is another matter: the
        # open list keeps to shifts that have not started.
        assert str(begun.id) not in {s["shift_id"] for s in data["open_shifts"]}

    async def test_last_nights_shift_is_on_until_it_ends(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_user: User,
        wall_clock: Callable[[dt.datetime], None],
    ):
        """22:00-02:00 runs past midnight, so at one in the morning it is on."""
        wall_clock(dt.datetime.combine(TOMORROW, dt.time(1, 0)))
        night = await _add_shift(
            db_session,
            test_task,
            title="Nachtwache",
            date=TOMORROW - dt.timedelta(days=1),
            start=dt.time(22, 0),
            end=dt.time(2, 0),
        )
        await _book(db_session, night, test_user)
        late = await _add_shift(
            db_session,
            test_task,
            title="Spätdienst",
            date=TOMORROW - dt.timedelta(days=1),
            start=dt.time(20, 0),
            end=dt.time(0, 30),
        )
        await _book(db_session, late, test_user)

        r = await async_client.get("/api/v1/dashboard/feed")

        assert [s["title"] for s in r.json()["my_shifts"]] == ["Nachtwache"]

    async def test_open_shifts_offer_what_still_has_room(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
    ):
        shift = await _add_shift(db_session, test_task, title="Kuchentheke")

        r = await async_client.get("/api/v1/dashboard/feed")

        data = r.json()
        assert data["open_shift_count"] == 1
        assert data["open_places"] == 2
        offered = data["open_shifts"][0]
        assert offered["shift_id"] == str(shift.id)
        assert offered["places_left"] == 2
        assert offered["task_name"] == test_task.name

    async def test_open_shifts_skip_the_ones_i_am_already_on(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_user: User,
    ):
        """Offering somebody a shift they already hold reads as a bug."""
        mine = await _add_shift(db_session, test_task, title="Meine")
        await _book(db_session, mine, test_user)
        other = await _add_shift(db_session, test_task, title="Andere")

        r = await async_client.get("/api/v1/dashboard/feed")

        data = r.json()
        offered_ids = [s["shift_id"] for s in data["open_shifts"]]
        assert offered_ids == [str(other.id)]

    async def test_open_shifts_skip_full_ones(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_admin_user: User,
        test_event_admin_user: User,
    ):
        full = await _add_shift(db_session, test_task, title="Voll", capacity=2)
        await _book(db_session, full, test_admin_user)
        await _book(db_session, full, test_event_admin_user)

        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.json()["open_shift_count"] == 0

    async def test_open_shifts_skip_draft_tasks(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_draft_task: Task,
    ):
        """A draft is the organiser's workbench, not an offer."""
        await _add_shift(db_session, test_draft_task, title="Noch nicht fertig")

        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.json()["open_shift_count"] == 0

    async def test_selected_event_scopes_the_open_shifts(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_draft_event: Event,
        test_user: User,
    ):
        """Two events, one selected: only that one's work is offered."""
        elsewhere = Task(
            name="Anderes Event",
            start_date=TOMORROW,
            end_date=TOMORROW,
            status="published",
            event_id=test_draft_event.id,
            created_by_id=test_user.id,
        )
        db_session.add(elsewhere)
        await db_session.flush()
        await _add_shift(db_session, elsewhere, title="Woanders")
        await _add_shift(db_session, test_task, title="Hier")

        test_user.selected_event_id = test_task.event_id
        db_session.add(test_user)
        await db_session.flush()

        r = await async_client.get("/api/v1/dashboard/feed")

        data = r.json()
        assert data["event_id"] == str(test_task.event_id)
        assert [s["title"] for s in data["open_shifts"]] == ["Hier"]

    async def test_my_shifts_ignore_the_selected_event(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_draft_event: Event,
        test_user: User,
    ):
        """A duty you promised to turn up to is never hidden by the switcher."""
        elsewhere = Task(
            name="Anderes Event",
            start_date=TOMORROW,
            end_date=TOMORROW,
            status="published",
            event_id=test_draft_event.id,
            created_by_id=test_user.id,
        )
        db_session.add(elsewhere)
        await db_session.flush()
        shift = await _add_shift(db_session, elsewhere, title="Woanders")
        await _book(db_session, shift, test_user)

        test_user.selected_event_id = test_task.event_id
        db_session.add(test_user)
        await db_session.flush()

        r = await async_client.get("/api/v1/dashboard/feed")

        data = r.json()
        assert [s["title"] for s in data["my_shifts"]] == ["Woanders"]

    async def test_a_plain_member_gets_no_attention_block(
        self,
        async_client: AsyncClient,
        test_task: Task,
    ):
        """``test_user`` is a member of the fixture event, not an admin."""
        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.json()["attention"] is None

    async def test_attention_counts_the_gaps_for_an_organiser(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_admin_user: User,
        test_user: User,
        as_event_admin: None,
    ):
        # The ``test_draft_task`` fixture is dated in the past, and a draft
        # nobody can still run is not something to chase anyone about.
        db_session.add(
            Task(
                name="Noch nicht veroeffentlicht",
                start_date=TOMORROW,
                end_date=TOMORROW,
                status="draft",
                event_id=test_task.event_id,
                created_by_id=test_user.id,
            )
        )
        empty = await _add_shift(db_session, test_task, title="Niemand", capacity=2)
        short = await _add_shift(db_session, test_task, title="Halb", capacity=2)
        await _book(db_session, short, test_admin_user)
        assert empty.id != short.id

        r = await async_client.get("/api/v1/dashboard/feed")

        attention = r.json()["attention"]
        assert attention is not None
        assert attention["empty_shifts_soon"] == 1
        assert attention["short_shifts_soon"] == 1
        assert attention["draft_tasks"] == 1

    async def test_attention_horizon_excludes_the_far_future(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        as_event_admin: None,
    ):
        """A gap a month out is not yet anybody's problem."""
        await _add_shift(
            db_session,
            test_task,
            title="Weit weg",
            date=dt.date.today() + dt.timedelta(days=30),
        )

        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.json()["attention"]["empty_shifts_soon"] == 0

    async def test_attention_leaves_out_shifts_that_are_over(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_admin_user: User,
        as_event_admin: None,
        wall_clock: Callable[[dt.datetime], None],
    ):
        """The task list behind the two counts shows nothing that has ended."""
        wall_clock(dt.datetime.combine(TOMORROW, dt.time(12, 0)))
        times = {
            "over": (dt.time(9, 0), dt.time(12, 0)),
            "on": (dt.time(11, 0), dt.time(13, 0)),
            "all day": (None, None),
            "past midnight": (dt.time(10, 0), dt.time(2, 0)),
        }
        for title, (start, end) in times.items():
            await _add_shift(
                db_session, test_task, title=f"empty {title}", start=start, end=end
            )
            short = await _add_shift(
                db_session, test_task, title=f"short {title}", start=start, end=end
            )
            await _book(db_session, short, test_admin_user)

        r = await async_client.get("/api/v1/dashboard/feed")

        attention = r.json()["attention"]
        assert attention["empty_shifts_soon"] == 3
        assert attention["short_shifts_soon"] == 3

    async def test_attention_judges_each_shift_on_its_own_clock(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_event: Event,
        as_event_admin: None,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """At 12:00 UTC a shift until 13:30 is over in Berlin, not in London."""
        set_instant(monkeypatch, dt.datetime(2026, 7, 1, 12, 0))
        await _add_shift(
            db_session,
            test_task,
            date=dt.date(2026, 7, 1),
            start=dt.time(9, 0),
            end=dt.time(13, 30),
        )

        counts = {}
        for zone in ("Europe/Berlin", "Europe/London"):
            test_event.timezone = zone
            await db_session.flush()
            r = await async_client.get("/api/v1/dashboard/feed")
            counts[zone] = r.json()["attention"]["empty_shifts_soon"]

        assert counts == {"Europe/Berlin": 0, "Europe/London": 1}

    async def test_reports_pending_join_requests(
        self, async_client: AsyncClient, as_admin: None
    ):
        """The dashboard surfaces join requests waiting on this user."""
        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.status_code == 200
        assert r.json()["pending_join_request_count"] == 0

    async def test_someone_in_no_event_sees_nothing_on_offer(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        as_outsider: None,
    ):
        """An empty visibility list means nothing, never everything."""
        await _add_shift(db_session, test_task, title="Nicht fuer dich")

        r = await async_client.get("/api/v1/dashboard/feed")

        data = r.json()
        assert data["open_shift_count"] == 0
        assert data["attention"] is None


@pytest.mark.asyncio
class TestDashboardSidebar:
    async def test_dashboard_sidebar(self, async_client: AsyncClient):
        """Test the sidebar data endpoint."""
        r = await async_client.get("/api/v1/dashboard/sidebar")

        assert r.status_code == 200
        data = r.json()
        assert "events" in data
        assert "tasks" in data
        assert "bookings" in data


#: The event wall clock for the sidebar tests: before ``test_event`` (10-14 June).
SIDEBAR_NOW = dt.datetime(2026, 6, 1, 10, 0)


async def _sidebar_task(
    db_session: AsyncSession,
    event: Event,
    creator: User,
    name: str,
    *,
    start: dt.date,
    status: str = "published",
) -> Task:
    task = Task(
        name=name,
        start_date=start,
        end_date=dt.date(2026, 6, 14),
        status=status,
        created_by_id=creator.id,
        event_id=event.id,
    )
    db_session.add(task)
    await db_session.flush()
    return task


@pytest.mark.asyncio
class TestSidebarTasksInCharge:
    """A person in charge finds their task in the sidebar, full or not."""

    @pytest_asyncio.fixture
    async def in_charge(
        self,
        db_session: AsyncSession,
        test_event: Event,
        test_draft_event: Event,
        test_user: User,
        wall_clock: Callable[[dt.datetime], None],
    ) -> User:
        """The cast: ``in_charge`` runs a full task and a draft here, and holds
        a stale row in ``test_draft_event``, which they are not a member of.
        ``test_user`` is a plain member of both events."""
        wall_clock(SIDEBAR_NOW)
        manager = await _applicant(db_session, "sidebar-in-charge")
        db_session.add(
            EventMembership(user_id=manager.id, event_id=test_event.id, role="member")
        )
        open_task = await _sidebar_task(
            db_session, test_event, test_user, "Offen", start=dt.date(2026, 6, 1)
        )
        await _add_shift(db_session, open_task, date=dt.date(2026, 6, 2))
        full = await _sidebar_task(
            db_session, test_event, test_user, "Voll", start=dt.date(2026, 6, 3)
        )
        taken = await _add_shift(db_session, full, date=dt.date(2026, 6, 3), capacity=1)
        await _book(db_session, taken, test_user)
        draft = await _sidebar_task(
            db_session,
            test_event,
            test_user,
            "Entwurf",
            start=dt.date(2026, 6, 4),
            status="draft",
        )
        stale = await _sidebar_task(
            db_session, test_draft_event, test_user, "Fremd", start=dt.date(2026, 6, 1)
        )
        await _add_shift(db_session, stale, date=dt.date(2026, 6, 2))
        for task in (full, draft, stale):
            db_session.add(TaskManager(task_id=task.id, user_id=manager.id))
        await db_session.flush()
        return manager

    async def _tasks(
        self, client: AsyncClient, app: FastAPI, user: User
    ) -> list[dict[str, Any]]:
        with act_as(app, user):
            r = await client.get("/api/v1/dashboard/sidebar")
        assert r.status_code == 200, r.text
        return r.json()["tasks"]

    async def test_their_tasks_come_first_and_marked(
        self, async_client: AsyncClient, app: FastAPI, in_charge: User
    ) -> None:
        tasks = await self._tasks(async_client, app, in_charge)

        assert [t["name"] for t in tasks] == ["Voll", "Entwurf", "Offen"]
        assert [t["is_managed"] for t in tasks] == [True, True, False]
        voll = tasks[0]
        assert voll["open_shifts"] == 0
        assert voll["next_shift_date"] is None
        assert tasks[1]["status"] == "draft"

    async def test_a_row_in_an_event_they_left_gives_nothing(
        self, async_client: AsyncClient, app: FastAPI, in_charge: User
    ) -> None:
        tasks = await self._tasks(async_client, app, in_charge)
        assert "Fremd" not in [t["name"] for t in tasks]

    async def test_a_plain_member_gets_only_what_is_open(
        self,
        async_client: AsyncClient,
        app: FastAPI,
        in_charge: User,
        test_user: User,
    ) -> None:
        tasks = await self._tasks(async_client, app, test_user)

        names = [t["name"] for t in tasks]
        assert "Voll" not in names
        assert "Entwurf" not in names
        assert {"Offen", "Fremd"} <= set(names)
        assert not any(t["is_managed"] for t in tasks)


# ---------------------------------------------------------------------------
# Teams (#179)
# ---------------------------------------------------------------------------


async def _team(
    db_session: AsyncSession, event: Event, name: str = "Kasse"
) -> EventTeam:
    team = EventTeam(event_id=event.id, name=name, requires_approval=True)
    db_session.add(team)
    await db_session.flush()
    await db_session.refresh(team)
    return team


async def _in_team(
    db_session: AsyncSession,
    team: EventTeam,
    user: User,
    *,
    status: str = "approved",
    role: str = "member",
) -> None:
    db_session.add(
        EventTeamMember(team_id=team.id, user_id=user.id, status=status, role=role)
    )
    await db_session.flush()


async def _applicant(db_session: AsyncSession, tag: str) -> User:
    user = User(
        subject=f"local|{tag}",
        email=f"{tag}@example.com",
        name=f"Applicant {tag}",
        roles=[],
        is_active=True,
    )
    db_session.add(user)
    await db_session.flush()
    await db_session.refresh(user)
    return user


@pytest.mark.asyncio
class TestDashboardTeams:
    """Team gates on the open list, and the team requests waiting on the user."""

    async def test_open_shifts_leave_out_what_a_team_locks(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_event: Event,
    ):
        """A suggestion the user cannot take is a dead end, so it is not made."""
        team = await _team(db_session, test_event)
        test_task.team_id = team.id
        db_session.add(test_task)
        await _add_shift(db_session, test_task, title="Nur fuer die Kasse")

        r = await async_client.get("/api/v1/dashboard/feed")

        data = r.json()
        assert data["open_shift_count"] == 0
        assert data["open_shifts"] == []

    async def test_open_shifts_include_a_team_the_user_is_in(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_event: Event,
        test_user: User,
    ):
        team = await _team(db_session, test_event)
        await _in_team(db_session, team, test_user)
        test_task.team_id = team.id
        db_session.add(test_task)
        shift = await _add_shift(db_session, test_task, title="Kasse frueh")

        r = await async_client.get("/api/v1/dashboard/feed")

        assert [s["shift_id"] for s in r.json()["open_shifts"]] == [str(shift.id)]

    async def test_a_pending_request_does_not_unlock_the_shift(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_event: Event,
        test_user: User,
    ):
        team = await _team(db_session, test_event)
        await _in_team(db_session, team, test_user, status="pending")
        test_task.team_id = team.id
        db_session.add(test_task)
        await _add_shift(db_session, test_task)

        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.json()["open_shift_count"] == 0

    async def test_event_admin_still_sees_locked_shifts(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_task: Task,
        test_event: Event,
        as_event_admin: None,
    ):
        """An event admin passes every team gate, so nothing is hidden from them."""
        team = await _team(db_session, test_event)
        test_task.team_id = team.id
        db_session.add(test_task)
        await _add_shift(db_session, test_task)

        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.json()["open_shift_count"] == 1

    async def test_event_admin_counts_every_team_request(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        as_event_admin: None,
    ):
        kasse = await _team(db_session, test_event, "Kasse")
        bar = await _team(db_session, test_event, "Bar")
        await _in_team(
            db_session, kasse, await _applicant(db_session, "a1"), status="pending"
        )
        await _in_team(
            db_session, bar, await _applicant(db_session, "a2"), status="pending"
        )
        # Already decided: nothing left to do about these.
        await _in_team(db_session, bar, await _applicant(db_session, "a3"))
        await _in_team(
            db_session, bar, await _applicant(db_session, "a4"), status="declined"
        )

        r = await async_client.get("/api/v1/dashboard/feed")

        data = r.json()
        assert data["pending_team_request_count"] == 2
        assert data["attention"]["pending_team_requests"] == 2

    async def test_team_lead_counts_only_their_own_team(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_user: User,
    ):
        """``test_user`` is a plain event member who leads one team."""
        kasse = await _team(db_session, test_event, "Kasse")
        bar = await _team(db_session, test_event, "Bar")
        await _in_team(db_session, kasse, test_user, role="lead")
        await _in_team(
            db_session, kasse, await _applicant(db_session, "b1"), status="pending"
        )
        await _in_team(
            db_session, bar, await _applicant(db_session, "b2"), status="pending"
        )

        r = await async_client.get("/api/v1/dashboard/feed")

        data = r.json()
        assert data["pending_team_request_count"] == 1
        # A lead is not an organiser: the count, but no attention block.
        assert data["attention"] is None

    async def test_plain_member_has_no_team_requests_to_decide(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_user: User,
    ):
        kasse = await _team(db_session, test_event)
        # Being an ordinary member of the team is not enough to decide.
        await _in_team(db_session, kasse, test_user)
        await _in_team(
            db_session, kasse, await _applicant(db_session, "c1"), status="pending"
        )

        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.json()["pending_team_request_count"] == 0

    async def test_attention_is_scoped_to_the_event_in_view(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_draft_event: Event,
        test_event_admin_user: User,
        as_event_admin: None,
    ):
        """The to-do list is about the event in view; the badge is about all."""
        here = await _team(db_session, test_event, "Hier")
        there = await _team(db_session, test_draft_event, "Dort")
        await _in_team(
            db_session, here, await _applicant(db_session, "d1"), status="pending"
        )
        await _in_team(
            db_session, there, await _applicant(db_session, "d2"), status="pending"
        )
        test_event_admin_user.selected_event_id = test_event.id
        db_session.add(test_event_admin_user)
        await db_session.flush()

        r = await async_client.get("/api/v1/dashboard/feed")

        data = r.json()
        assert data["pending_team_request_count"] == 2
        assert data["attention"]["pending_team_requests"] == 1

    async def test_superadmin_counts_requests_outside_demo_events(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        as_admin: None,
    ):
        team = await _team(db_session, test_event)
        await _in_team(
            db_session, team, await _applicant(db_session, "e1"), status="pending"
        )

        r = await async_client.get("/api/v1/dashboard/feed")

        assert r.json()["pending_team_request_count"] == 1
