"""The reads behind the superadmin's events table and its two event actions.

Every query here leaves sandbox events out (``events.is_sandbox IS false``):
a demo belongs to its visitor alone, the superadmin included. A page costs a
fixed number of queries however many events it shows: the counts, the page,
and one grouped query each for owners, members, slots and last activity
(``app.logic.admin.events.build_rows`` puts them together).

"Past", "running" and "upcoming" are judged on each event's own clock
(``crud.shift.wall_clocks`` / ``on_own_clock``), and every status counts.
"""

import datetime as dt
import uuid
from collections import defaultdict
from collections.abc import Collection
from dataclasses import dataclass
from typing import Any

from sqlalchemy import (
    ColumnElement,
    ScalarSelect,
    and_,
    case,
    exists,
    func,
    or_,
    select,
    update,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped
from sqlmodel import col

from app.crud.search import like_pattern
from app.crud.shift import WallClocks, on_own_clock
from app.models.booking import Booking
from app.models.event import Event
from app.models.event_membership import EventMembership
from app.models.help_request import HelpRequest
from app.models.shared_list import SharedList
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from app.schemas.admin import AdminEventFilter

#: How many people the owner search returns.
OWNER_CANDIDATE_LIMIT = 10


def real_account() -> ColumnElement[bool]:
    """The ``User`` row is a person's account: no sandbox visitor, no list guest."""
    return and_(col(User.is_sandbox).is_(False), col(User.is_list_guest).is_(False))


def active_account() -> ColumnElement[bool]:
    """The ``User`` row can act as an owner: active, approved, a real account."""
    return and_(
        col(User.is_active).is_(True),
        col(User.approval_status) == "approved",
        real_account(),
    )


def no_owner_cond() -> ColumnElement[bool]:
    """The ``Event`` row has no owner who could act: none at all, or only
    suspended, unapproved (or otherwise unusable) ones.

    The one definition the overview's attention block and the events table's
    "no owner" filter share; both also leave past events out.
    """
    return ~exists(
        select(1)
        .select_from(EventMembership)
        .join(User, col(User.id) == col(EventMembership.user_id))
        .where(
            col(EventMembership.event_id) == col(Event.id),
            col(EventMembership.role) == "owner",
            active_account(),
        )
    )


@dataclass(frozen=True, slots=True)
class TimeConditions:
    """Where an ``Event`` row stands on its own clock."""

    running: ColumnElement[bool]
    upcoming: ColumnElement[bool]
    past: ColumnElement[bool]


def time_conditions(clocks: WallClocks) -> TimeConditions:
    """Running, upcoming and past, each judged on the event's own clock."""
    zone = col(Event.timezone)
    return TimeConditions(
        running=on_own_clock(
            clocks,
            zone,
            lambda now: and_(
                col(Event.start_date) <= now.date(),
                col(Event.end_date) >= now.date(),
            ),
        ),
        upcoming=on_own_clock(
            clocks, zone, lambda now: col(Event.start_date) > now.date()
        ),
        past=on_own_clock(clocks, zone, lambda now: col(Event.end_date) < now.date()),
    )


def _base_filters(q: str | None) -> list[ColumnElement[bool]]:
    filters: list[ColumnElement[bool]] = [col(Event.is_sandbox).is_(False)]
    if q:
        filters.append(col(Event.name).ilike(like_pattern(q)))
    return filters


def _filter_condition(
    conds: TimeConditions, event_filter: AdminEventFilter
) -> ColumnElement[bool] | None:
    if event_filter == "running":
        return conds.running
    if event_filter == "upcoming":
        return conds.upcoming
    if event_filter == "past":
        return conds.past
    if event_filter == "no_owner":
        return and_(no_owner_cond(), ~conds.past)
    return None


async def counts(
    db: AsyncSession, *, clocks: WallClocks, q: str | None
) -> dict[AdminEventFilter, int]:
    """How many events each filter chip finds, under the same search. One query."""
    conds = time_conditions(clocks)
    row = (
        await db.execute(
            select(
                func.count(),
                func.count().filter(conds.running),
                func.count().filter(conds.upcoming),
                func.count().filter(conds.past),
                func.count().filter(and_(no_owner_cond(), ~conds.past)),
            )
            .select_from(Event)
            .where(*_base_filters(q))
        )
    ).one()
    return {
        "all": int(row[0]),
        "running": int(row[1]),
        "upcoming": int(row[2]),
        "past": int(row[3]),
        "no_owner": int(row[4]),
    }


async def page(
    db: AsyncSession,
    *,
    clocks: WallClocks,
    event_filter: AdminEventFilter,
    q: str | None,
    skip: int,
    limit: int,
) -> list[Event]:
    """One page of the table: running first, then upcoming (both soonest
    first), then past (most recently ended first)."""
    conds = time_conditions(clocks)
    filters = _base_filters(q)
    extra = _filter_condition(conds, event_filter)
    if extra is not None:
        filters.append(extra)
    rank = case((conds.running, 0), (conds.upcoming, 1), else_=2)
    result = await db.execute(
        select(Event)
        .where(*filters)
        .order_by(
            rank,
            case((rank < 2, col(Event.start_date))).asc().nulls_last(),
            col(Event.end_date).desc(),
            col(Event.id),
        )
        .offset(skip)
        .limit(limit)
    )
    return list(result.scalars().all())


@dataclass(frozen=True, slots=True)
class OwnerRow:
    """One owner of an event, with what the table needs of the person."""

    user_id: uuid.UUID
    name: str | None
    #: Whether this owner could act (``active_account``).
    active: bool


async def owners(
    db: AsyncSession, event_ids: Collection[uuid.UUID]
) -> dict[uuid.UUID, list[OwnerRow]]:
    """Every owner row of these events, earliest membership first. One query."""
    if not event_ids:
        return {}
    result = await db.execute(
        select(
            col(EventMembership.event_id),
            col(User.id),
            col(User.name),
            active_account().label("active"),
        )
        .join(User, col(User.id) == col(EventMembership.user_id))
        .where(
            col(EventMembership.event_id).in_(event_ids),
            col(EventMembership.role) == "owner",
        )
        .order_by(col(EventMembership.created_at), col(User.id))
    )
    out: dict[uuid.UUID, list[OwnerRow]] = defaultdict(list)
    for event_id, user_id, name, active in result:
        out[event_id].append(OwnerRow(user_id=user_id, name=name, active=active))
    return out


async def member_counts(
    db: AsyncSession, event_ids: Collection[uuid.UUID]
) -> dict[uuid.UUID, int]:
    """Members per event, list guests not counted. One query."""
    if not event_ids:
        return {}
    result = await db.execute(
        select(col(EventMembership.event_id), func.count())
        .join(User, col(User.id) == col(EventMembership.user_id))
        .where(
            col(EventMembership.event_id).in_(event_ids),
            col(User.is_list_guest).is_(False),
        )
        .group_by(col(EventMembership.event_id))
    )
    return {event_id: int(n) for event_id, n in result}


async def slots(
    db: AsyncSession, event_ids: Collection[uuid.UUID]
) -> dict[uuid.UUID, tuple[int, int]]:
    """``(booked, total)`` shift places per event. One query.

    Confirmed bookings only (guest sign-ups are confirmed bookings, so they
    count), capped at each shift's capacity before summing: an over-booked
    shift must not hide a free place in another (``crud/venue_map.py``). Every
    task counts, whatever its status.
    """
    if not event_ids:
        return {}
    booked = (
        select(func.count())
        .where(
            col(Booking.shift_id) == col(Shift.id),
            col(Booking.status) == "confirmed",
        )
        .correlate(Shift)
        .scalar_subquery()
    )
    result = await db.execute(
        select(
            col(Task.event_id),
            func.coalesce(func.sum(func.least(booked, col(Shift.max_bookings))), 0),
            func.coalesce(func.sum(col(Shift.max_bookings)), 0),
        )
        .select_from(Shift)
        .join(Task, col(Task.id) == col(Shift.task_id))
        .where(col(Task.event_id).in_(event_ids))
        .group_by(col(Task.event_id))
    )
    out: dict[uuid.UUID, tuple[int, int]] = {}
    for event_id, booked_sum, total in result:
        if event_id is not None:
            out[event_id] = (int(booked_sum), int(total))
    return out


async def last_activity(
    db: AsyncSession, event_ids: Collection[uuid.UUID]
) -> dict[uuid.UUID, dt.datetime]:
    """The newest thing that happened in each event. One query.

    The latest ``created_at`` of the event itself and of its memberships,
    tasks, shifts, bookings, shared lists and help calls. ``events.updated_at``
    would be useless: nothing ever bumps it. Postgres ``GREATEST`` skips NULLs,
    so a source the event has none of does not matter.
    """
    if not event_ids:
        return {}

    def newest(
        column: ColumnElement[dt.datetime] | Mapped[dt.datetime],
        *where: ColumnElement[bool],
    ) -> ScalarSelect[Any]:
        return select(func.max(column)).where(*where).correlate(Event).scalar_subquery()

    memberships = newest(
        col(EventMembership.created_at), col(EventMembership.event_id) == col(Event.id)
    )
    tasks = newest(col(Task.created_at), col(Task.event_id) == col(Event.id))
    shifts = (
        select(func.max(col(Shift.created_at)))
        .join(Task, col(Task.id) == col(Shift.task_id))
        .where(col(Task.event_id) == col(Event.id))
        .correlate(Event)
        .scalar_subquery()
    )
    bookings = (
        select(func.max(col(Booking.created_at)))
        .join(Shift, col(Shift.id) == col(Booking.shift_id))
        .join(Task, col(Task.id) == col(Shift.task_id))
        .where(col(Task.event_id) == col(Event.id))
        .correlate(Event)
        .scalar_subquery()
    )
    lists = newest(
        col(SharedList.created_at), col(SharedList.event_id) == col(Event.id)
    )
    help_calls = newest(
        col(HelpRequest.created_at), col(HelpRequest.event_id) == col(Event.id)
    )
    result = await db.execute(
        select(
            col(Event.id),
            func.greatest(
                col(Event.created_at),
                memberships,
                tasks,
                shifts,
                bookings,
                lists,
                help_calls,
            ),
        ).where(col(Event.id).in_(event_ids))
    )
    return {row[0]: row[1] for row in result}


@dataclass(frozen=True, slots=True)
class CandidateRow:
    user_id: uuid.UUID
    name: str | None
    email: str | None
    event_role: str | None


async def owner_candidates(
    db: AsyncSession, *, event_id: uuid.UUID, q: str
) -> tuple[list[CandidateRow], int]:
    """Accounts that could own the event, by part of their name or address,
    and how many match in all. One query.

    Only real, active, approved accounts (no list guests, no sandbox
    visitors), with their role in this event if they have one.
    """
    pattern = like_pattern(q)
    result = await db.execute(
        select(
            col(User.id),
            col(User.name),
            col(User.email),
            col(EventMembership.role),
            func.count().over(),
        )
        .outerjoin(
            EventMembership,
            and_(
                col(EventMembership.user_id) == col(User.id),
                col(EventMembership.event_id) == event_id,
            ),
        )
        .where(
            active_account(),
            or_(col(User.name).ilike(pattern), col(User.email).ilike(pattern)),
        )
        .order_by(col(User.name).asc().nulls_last(), col(User.id))
        .limit(OWNER_CANDIDATE_LIMIT)
    )
    rows = result.all()
    total = int(rows[0][4]) if rows else 0
    return [
        CandidateRow(user_id=user_id, name=name, email=email, event_role=role)
        for user_id, name, email, role, _ in rows
    ], total


async def demote_other_owners(
    db: AsyncSession, *, event_id: uuid.UUID, keep_user_id: uuid.UUID
) -> None:
    """Make every owner of the event but ``keep_user_id`` an admin. One statement."""
    await db.execute(
        update(EventMembership)
        .where(
            col(EventMembership.event_id) == event_id,
            col(EventMembership.role) == "owner",
            col(EventMembership.user_id) != keep_user_id,
        )
        .values(role="admin")
        .execution_options(synchronize_session="fetch")
    )
