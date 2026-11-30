"""Who in an event is free for a stretch of time.

Every use of the availability members enter goes through
:func:`event_candidates`: the suggestions for an open shift, the people a help
call goes to, the reasons in the member picker. A member is *free* when

- their availability covers the stretch, wholly or in part (:data:`Coverage`),
- they have no confirmed shift, of any event, that overlaps it
  (``booking_conflicts``, so two zones compare as instants), and
- the task's team requirement, if any, lets them book (``permissions``).

Availability times carry no zone, like shift times: they are read on the
event's wall clock. An end at or before the start runs into the next day, as
for shifts (#85), and ``23:59:59``, which the grid sends for "until midnight",
is read as midnight.

See docs/plans/2026-11-29-availability-in-use.md.
"""

import datetime as dt
import uuid
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Literal, Protocol

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.crud.booking import booking as crud_booking
from app.crud.event_membership import event_membership as crud_membership
from app.crud.event_team import event_team as crud_team
from app.crud.shift import shift as crud_shift
from app.crud.shift import wall_clocks
from app.crud.user_availability import user_availability as crud_user_availability
from app.logic import clock
from app.logic.booking_conflicts import (
    BookedShift,
    Interval,
    find_collision,
    load_booked_shifts_of_users,
)
from app.logic.work_hours import shift_minutes
from app.models.event import Event
from app.models.event_membership import EventMembership
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from app.models.user_availability import UserAvailability, UserAvailabilityDate

#: How a member's availability meets a stretch of time: all of it, some of it,
#: none of it, or the member has entered no availability for the event.
Coverage = Literal["full", "partial", "none", "unknown"]

#: Best first, for sorting.
_COVERAGE_RANK: dict[Coverage, int] = {"full": 0, "partial": 1, "unknown": 2, "none": 3}

#: What the grid sends for "until midnight": ``dt.time`` cannot say 24:00.
END_OF_DAY = dt.time(23, 59, 59)

_DAY = dt.timedelta(days=1)


def _ends(day: dt.date, start: dt.time | None, end: dt.time | None) -> dt.datetime:
    """When a stretch starting on ``day`` ends: midnight without an end (or
    with :data:`END_OF_DAY`), the next day for an end at or before the start."""
    if end is None or end == END_OF_DAY:
        return dt.datetime.combine(day + _DAY, dt.time())
    ends = dt.datetime.combine(day, end)
    if start is not None and end <= start:
        ends += _DAY
    return ends


def stretch(day: dt.date, start: dt.time | None, end: dt.time | None) -> Interval:
    """The ``[start, end)`` of a stretch of ``day``; the whole day without times.

    A shift without times is a stretch of its whole day too, here: it has no
    interval of its own (it never clashes), but it is still on that day.
    """
    return dt.datetime.combine(day, start or dt.time()), _ends(day, start, end)


def availability_intervals(
    availability: UserAvailability,
    dates: Iterable[UserAvailabilityDate],
    *,
    around: Interval,
) -> list[Interval] | None:
    """The member's available stretches that could touch ``around``.

    ``None`` means "always" (``fully_available``, or a daily window without
    times). ``dates`` are the availability's ``available_dates``.
    """
    kind = availability.availability_type
    if kind == "fully_available":
        return None
    if kind == "time_range":
        start, end = availability.default_start_time, availability.default_end_time
        if start is None and end is None:
            return None
        # From the day before: an evening window reaches into ``around``'s day.
        day = around[0].date() - _DAY
        out: list[Interval] = []
        while day <= around[1].date():
            out.append(stretch(day, start, end))
            day += _DAY
        return out
    return [stretch(d.slot_date, d.start_time, d.end_time) for d in dates]


def coverage_of(intervals: list[Interval] | None, target: Interval) -> Coverage:
    """How ``intervals`` (``None``: always) cover ``target``."""
    if intervals is None:
        return "full"
    covered = dt.timedelta()
    cursor = target[0]
    for start, end in sorted(intervals):
        start, end = max(start, cursor), min(end, target[1])
        if end > start:
            covered += end - start
            cursor = end
    if covered <= dt.timedelta():
        return "none"
    return "full" if covered >= target[1] - target[0] else "partial"


@dataclass
class Candidate:
    """One member of the event, judged against one stretch of time."""

    user: User
    membership: EventMembership
    coverage: Coverage
    open_for_assignment: bool
    #: The confirmed shift that overlaps the stretch, if any.
    busy_with: BookedShift | None
    #: The task's team requirement lets them book.
    may_book: bool
    #: Minutes of confirmed shifts in this event, for spreading the work.
    booked_minutes: int
    #: They said they are on site and have time right now (use case 8).
    on_site: bool = False

    @property
    def role(self) -> str:
        return self.membership.role

    @property
    def is_free(self) -> bool:
        return (
            self.coverage in ("full", "partial")
            and self.busy_with is None
            and self.may_book
        )


def _sort_key(c: Candidate) -> tuple[int, int, int, int, int, str]:
    return (
        0 if c.is_free else 1,
        # On site beats planned: they said so today, not days ago.
        0 if c.on_site else 1,
        0 if c.open_for_assignment else 1,
        _COVERAGE_RANK[c.coverage],
        c.booked_minutes,
        (c.user.name or "").lower(),
    )


def live_stretch(
    membership: EventMembership, zone: str, now_utc: dt.datetime
) -> Interval | None:
    """From now until ``on_site_until``, on the event's wall clock, while the
    member's "on site and free" has not run out; else None."""
    until = membership.on_site_until
    if until is None or until <= now_utc:
        return None
    return (
        clock.utc_to_wall_clock(now_utc, zone),
        clock.utc_to_wall_clock(until, zone),
    )


async def _booked_minutes(
    session: AsyncSession, event_id: uuid.UUID
) -> dict[uuid.UUID, int]:
    """Minutes of confirmed shifts in the event, by user."""
    out: dict[uuid.UUID, int] = defaultdict(int)
    for user_id, start, end in await crud_booking.confirmed_times_by_user(
        session, event_id=event_id
    ):
        out[user_id] += shift_minutes(start, end)
    return out


async def event_candidates(
    session: AsyncSession,
    *,
    event: Event,
    interval: Interval,
    task: Task | None = None,
    shift_id: uuid.UUID | None = None,
    untimed: bool = False,
    user_ids: Sequence[uuid.UUID] | None = None,
) -> list[Candidate]:
    """Every member of ``event`` judged against ``interval``, free ones first.

    ``interval`` is on the event's wall clock. ``task`` brings in its team
    requirement; ``shift_id`` is the shift being filled, whose own bookings are
    not a clash with it. ``untimed`` is a shift without times: ``interval`` is
    then its whole day, and, as when booking, nothing clashes with it.
    ``user_ids`` narrows the list to those members. Free
    members come first, then those open for assignment, the best coverage and
    the fewest booked minutes.
    """
    members = await crud_membership.askable_members(session, event_id=event.id)
    if user_ids is not None:
        wanted = set(user_ids)
        members = [(u, r) for u, r in members if u.id in wanted]
    if not members:
        return []

    availabilities = await crud_user_availability.by_user_for_event(
        session, event_id=event.id
    )
    team_ids = (
        await crud_team.approved_user_ids(session, team_id=task.team_id)
        if task is not None and task.team_id is not None
        else None
    )
    booked = await load_booked_shifts_of_users(
        session,
        user_ids=[u.id for u, _ in members],
        date_from=interval[0].date(),
        date_to=interval[1].date(),
        clocks=await wall_clocks(session),
    )
    minutes = await _booked_minutes(session, event.id)
    zone = event.timezone or settings.EVENT_TIMEZONE
    # find_collision skips the shift being filled; a stretch with no shift of
    # its own (a help call before its shift exists) skips nothing.
    own_shift = shift_id or uuid.UUID(int=0)

    now_utc = clock.utc_now()
    out: list[Candidate] = []
    for user, membership in members:
        availability = availabilities.get(user.id)
        live = live_stretch(membership, zone, now_utc)
        coverage: Coverage
        if availability is None and live is None:
            coverage = "unknown"
        else:
            intervals = (
                availability_intervals(
                    availability, availability.available_dates, around=interval
                )
                if availability is not None
                else []
            )
            if intervals is not None and live is not None:
                intervals = [*intervals, live]
            coverage = coverage_of(intervals, interval)
        out.append(
            Candidate(
                user=user,
                membership=membership,
                coverage=coverage,
                open_for_assignment=bool(
                    availability and availability.open_for_assignment
                ),
                busy_with=None
                if untimed
                else find_collision(own_shift, interval, zone, booked.get(user.id, [])),
                may_book=(
                    team_ids is None
                    or membership.role in ("owner", "admin")
                    or user.id in team_ids
                ),
                booked_minutes=minutes.get(user.id, 0),
                on_site=live is not None,
            )
        )
    out.sort(key=_sort_key)
    return out


def shift_stretch(shift: Shift) -> Interval:
    """The stretch a shift asks people for: its times, or its whole day."""
    return stretch(shift.date, shift.start_time, shift.end_time)


async def shift_candidates(
    session: AsyncSession,
    *,
    event: Event,
    task: Task,
    shift: Shift,
    user_ids: Sequence[uuid.UUID] | None = None,
) -> list[Candidate]:
    """:func:`event_candidates` for filling ``shift``."""
    return await event_candidates(
        session,
        event=event,
        interval=shift_stretch(shift),
        task=task,
        shift_id=shift.id,
        untimed=shift.start_time is None or shift.end_time is None,
        user_ids=user_ids,
    )


class _CoverageEntry(Protocol):
    date: dt.date
    start_time: dt.time | None
    end_time: dt.time | None
    event_id: uuid.UUID | None
    my_availability: Coverage | None


async def mark_my_coverage(
    session: AsyncSession, *, user_id: uuid.UUID, entries: Sequence[_CoverageEntry]
) -> None:
    """Set ``my_availability`` on shifts: how the user's own availability for
    each shift's event covers it. Left ``None`` where they entered none, so a
    client says nothing rather than "doesn't fit". One query for the lot."""
    event_ids = {e.event_id for e in entries if e.event_id is not None}
    if not event_ids:
        return
    mine = await crud_user_availability.by_event_for_user(
        session, user_id=user_id, event_ids=event_ids
    )
    for entry in entries:
        availability = mine.get(entry.event_id) if entry.event_id else None
        if availability is None:
            continue
        target = stretch(entry.date, entry.start_time, entry.end_time)
        entry.my_availability = coverage_of(
            availability_intervals(
                availability, availability.available_dates, around=target
            ),
            target,
        )


async def without_time_for_task(
    session: AsyncSession, *, event_id: uuid.UUID, task_id: uuid.UUID
) -> set[uuid.UUID]:
    """Members whose availability leaves no time for any shift of the task.

    For ``task.published``: telling them about a task they could not take is
    noise. Someone who entered no availability is never in here, nor is anyone
    when the task has no shifts yet.
    """
    targets = [
        stretch(d, s, e)
        for d, s, e in await crud_shift.times_for_task(session, task_id=task_id)
    ]
    if not targets:
        return set()
    out: set[uuid.UUID] = set()
    availabilities = await crud_user_availability.by_user_for_event(
        session, event_id=event_id
    )
    for user_id, availability in availabilities.items():
        around = (min(t[0] for t in targets), max(t[1] for t in targets))
        intervals = availability_intervals(
            availability, availability.available_dates, around=around
        )
        if all(coverage_of(intervals, t) == "none" for t in targets):
            out.add(user_id)
    return out


@dataclass(frozen=True)
class HourNeed:
    """One hour of the event that still needs people (use case 6)."""

    start: dt.datetime
    #: Open places on shifts running in that hour.
    needed: int
    #: Members whose availability covers the hour and who have no shift then.
    available: int


_HOUR = dt.timedelta(hours=1)


async def staffing_needs(session: AsyncSession, *, event: Event) -> list[HourNeed]:
    """Every hour still ahead with open places, next to who would have time.

    Open places are counted on published tasks' timed shifts. "Would have time"
    is the planned availability (and a live "on site" that covers the hour),
    without a confirmed shift overlapping the hour, of any event. The hour of a
    shift is any hour it touches, so a 10:30-12:00 shift needs people at 10 and
    11. In memory after four queries, so a big event stays one request.
    """
    zone = event.timezone or settings.EVENT_TIMEZONE
    shifts = await crud_shift.timed_published_in_event(session, event_id=event.id)
    if not shifts:
        return []
    confirmed = await crud_booking.confirmed_counts(
        session, slot_ids=[s.id for s in shifts]
    )

    # The hours still ahead: a gap last Tuesday is nothing anyone can fill.
    this_hour = clock.wall_clock_now(zone).replace(minute=0, second=0, microsecond=0)
    needed: dict[dt.datetime, int] = defaultdict(int)
    for shift in shifts:
        open_places = shift.max_bookings - confirmed.get(shift.id, 0)
        if open_places <= 0:
            continue
        start, end = stretch(shift.date, shift.start_time, shift.end_time)
        hour = max(start.replace(minute=0, second=0, microsecond=0), this_hour)
        while hour < end:
            needed[hour] += open_places
            hour += _HOUR
    if not needed:
        return []

    first, last = min(needed), max(needed) + _HOUR
    members = await crud_membership.askable_members(session, event_id=event.id)
    availabilities = await crud_user_availability.by_user_for_event(
        session, event_id=event.id
    )
    booked = await load_booked_shifts_of_users(
        session,
        user_ids=[u.id for u, _ in members],
        date_from=first.date(),
        date_to=last.date(),
        clocks=await wall_clocks(session),
    )
    now_utc = clock.utc_now()
    covers: list[tuple[list[Interval] | None, list[BookedShift]]] = []
    for user, membership in members:
        availability = availabilities.get(user.id)
        live = live_stretch(membership, zone, now_utc)
        if availability is None and live is None:
            continue
        intervals = (
            availability_intervals(
                availability, availability.available_dates, around=(first, last)
            )
            if availability is not None
            else []
        )
        if intervals is not None and live is not None:
            intervals = [*intervals, live]
        covers.append((intervals, booked.get(user.id, [])))

    out: list[HourNeed] = []
    for hour in sorted(needed):
        slot = (hour, hour + _HOUR)
        free = sum(
            1
            for intervals, theirs in covers
            if coverage_of(intervals, slot) == "full"
            and find_collision(uuid.UUID(int=0), slot, zone, theirs) is None
        )
        out.append(HourNeed(start=hour, needed=needed[hour], available=free))
    return out


async def free_for_shift(
    session: AsyncSession,
    *,
    event: Event,
    task: Task,
    shift: Shift,
    leave_out: uuid.UUID | None = None,
) -> int:
    """How many members would have time for ``shift``, leaving out whoever is
    on it already. For the notices that say so (an unfilled shift starting
    soon, a late cancellation). ``leave_out`` is someone who does not count
    either: who just cancelled has time by their availability, and still
    cannot come."""
    bookers = await crud_booking.confirmed_bookers(session, slot_ids=[shift.id])
    booked = {user_id for user_id, _, _ in bookers.get(shift.id, [])}
    found = await shift_candidates(session, event=event, task=task, shift=shift)
    if leave_out is not None:
        booked.add(leave_out)
    return sum(1 for c in found if c.is_free and c.user.id not in booked)
