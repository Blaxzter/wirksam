"""The aggregate reads behind the superadmin overview.

A fixed number of queries, each one aggregate: accounts, active accounts,
bookings and list sign-ups, events, the guest-mail ceiling, the storage queue
and new accounts per week. Sandbox data and list guests are left out of every
number (a sandbox's list guests are not ``is_sandbox``, so bookings are also
filtered through their task).

The windows: the current period is ``[now - d, now)``, the previous one
``[now - 2d, now - d)``.
"""

import datetime as dt
import uuid
from dataclasses import dataclass

import sqlalchemy as sa
from sqlalchemy import and_, func, literal_column, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.core.config import settings
from app.crud.admin_events import no_owner_cond, time_conditions
from app.crud.shift import WallClocks
from app.models.auth_session import AuthSession
from app.models.booking import Booking
from app.models.event import Event
from app.models.shared_list import GuestActivityLog
from app.models.shift import Shift
from app.models.stored_object import StorageDeletion
from app.models.task import Task
from app.models.user import User

#: How many events the "no owner" attention block names.
NO_OWNER_SAMPLE = 3


@dataclass(frozen=True, slots=True)
class Window:
    """The current and the previous period, as naive UTC bounds."""

    now: dt.datetime
    start: dt.datetime
    previous_start: dt.datetime

    @classmethod
    def ending(cls, now: dt.datetime, days: int) -> "Window":
        span = dt.timedelta(days=days)
        return cls(now=now, start=now - span, previous_start=now - 2 * span)


def _real_accounts() -> list[sa.ColumnElement[bool]]:
    return [col(User.is_sandbox).is_(False), col(User.is_list_guest).is_(False)]


async def pending_registrations(db: AsyncSession) -> int:
    """Registrations waiting for approval: the admin badge. One query."""
    total = await db.scalar(
        select(func.count())
        .select_from(User)
        .where(col(User.approval_status) == "pending", *_real_accounts())
    )
    return int(total or 0)


@dataclass(frozen=True, slots=True)
class AccountStats:
    total: int
    new_current: int
    new_previous: int
    pending: int
    oldest_pending_at: dt.datetime | None


async def accounts(db: AsyncSession, window: Window) -> AccountStats:
    """Accounts in all, new in each period, and the approval queue. One query.

    Pending counts whatever ``REGISTRATION_MODE`` is now: rows left from an
    earlier mode still wait.
    """
    created = col(User.created_at)
    pending = col(User.approval_status) == "pending"
    row = (
        await db.execute(
            select(
                func.count(),
                func.count().filter(created >= window.start),
                func.count().filter(
                    created >= window.previous_start, created < window.start
                ),
                func.count().filter(pending),
                func.min(created).filter(pending),
            )
            .select_from(User)
            .where(*_real_accounts())
        )
    ).one()
    return AccountStats(
        total=int(row[0]),
        new_current=int(row[1]),
        new_previous=int(row[2]),
        pending=int(row[3]),
        oldest_pending_at=row[4],
    )


async def active_accounts(db: AsyncSession, window: Window) -> tuple[int, int]:
    """Accounts active in each period: signed in, or refreshed a session. One query.

    ``coalesce(last_used_at, created_at)``, not ``created_at``: a session row
    that a refresh rotated in inherits the original sign-in time. A fresh
    registration signs in, so it counts as active.
    """
    act = func.coalesce(col(AuthSession.last_used_at), col(AuthSession.created_at))
    user_id = col(AuthSession.user_id)
    row = (
        await db.execute(
            select(
                func.count(sa.distinct(user_id)).filter(act >= window.start),
                func.count(sa.distinct(user_id)).filter(
                    act >= window.previous_start, act < window.start
                ),
            )
            .select_from(AuthSession)
            .join(
                User,
                and_(col(User.id) == user_id, *_real_accounts()),
            )
            .where(act >= window.previous_start)
        )
    ).one()
    return int(row[0]), int(row[1])


@dataclass(frozen=True, slots=True)
class BookingStats:
    current: int
    previous: int
    list_current: int
    list_previous: int


async def bookings(db: AsyncSession, window: Window) -> BookingStats:
    """Bookings created in each period, whatever their status now, and those
    of them made through a shared list. One query.

    The task join is what keeps a sandbox's seeded guest bookings out: those
    guests are not ``is_sandbox``.
    """
    created = col(Booking.created_at)
    current = created >= window.start
    previous = and_(created >= window.previous_start, created < window.start)
    via_list = col(Booking.shared_list_id).is_not(None)
    row = (
        await db.execute(
            select(
                func.count().filter(current),
                func.count().filter(previous),
                func.count().filter(current, via_list),
                func.count().filter(previous, via_list),
            )
            .select_from(Booking)
            .join(User, col(User.id) == col(Booking.user_id))
            .outerjoin(Shift, col(Shift.id) == col(Booking.shift_id))
            .outerjoin(Task, col(Task.id) == col(Shift.task_id))
            .where(
                created >= window.previous_start,
                col(User.is_sandbox).is_(False),
                func.coalesce(col(Task.is_sandbox), False).is_(False),
            )
        )
    ).one()
    return BookingStats(
        current=int(row[0]),
        previous=int(row[1]),
        list_current=int(row[2]),
        list_previous=int(row[3]),
    )


@dataclass(frozen=True, slots=True)
class EventStats:
    running: int
    upcoming: int
    without_owner: int


async def events(db: AsyncSession, clocks: WallClocks) -> EventStats:
    """Events running, coming, and not over without a usable owner. One query.

    Every status counts; each event is judged on its own clock.
    """
    conds = time_conditions(clocks)
    row = (
        await db.execute(
            select(
                func.count().filter(conds.running),
                func.count().filter(conds.upcoming),
                func.count().filter(and_(no_owner_cond(), ~conds.past)),
            )
            .select_from(Event)
            .where(col(Event.is_sandbox).is_(False))
        )
    ).one()
    return EventStats(
        running=int(row[0]), upcoming=int(row[1]), without_owner=int(row[2])
    )


async def events_without_owner_sample(
    db: AsyncSession, clocks: WallClocks
) -> list[tuple[uuid.UUID, str]]:
    """The first few events without a usable owner that are not over, soonest
    first. One query."""
    conds = time_conditions(clocks)
    result = await db.execute(
        select(col(Event.id), col(Event.name))
        .where(col(Event.is_sandbox).is_(False), no_owner_cond(), ~conds.past)
        .order_by(col(Event.start_date), col(Event.id))
        .limit(NO_OWNER_SAMPLE)
    )
    return [(event_id, name) for event_id, name in result]


async def guest_mail_limit_hits(
    db: AsyncSession, *, now: dt.datetime
) -> list[tuple[uuid.UUID, str, int]]:
    """Events whose guest mail reached the per-event ceiling in the last 24
    hours (a rolling window, as ``guest_quota`` counts it). One query.

    Grouped by event only, never by address: the hash is still per person.
    """
    result = await db.execute(
        select(col(Event.id), col(Event.name), func.count())
        .select_from(GuestActivityLog)
        .join(
            Event,
            and_(
                col(Event.id) == col(GuestActivityLog.event_id),
                col(Event.is_sandbox).is_(False),
            ),
        )
        .where(
            col(GuestActivityLog.kind) != "signup",
            col(GuestActivityLog.created_at) > now - dt.timedelta(hours=24),
        )
        .group_by(col(Event.id), col(Event.name))
        .having(func.count() >= settings.GUEST_MAILS_PER_EVENT_PER_DAY)
        .order_by(func.count().desc(), col(Event.name))
    )
    return [(event_id, name, int(n)) for event_id, name, n in result]


async def storage_queue(db: AsyncSession) -> tuple[int, dt.datetime | None]:
    """Files waiting for deletion, and since when the oldest waits. One query."""
    row = (
        await db.execute(
            select(func.count(), func.min(col(StorageDeletion.created_at))).select_from(
                StorageDeletion
            )
        )
    ).one()
    return int(row[0]), row[1]


async def weekly_signups(
    db: AsyncSession, *, start_utc: dt.datetime, zone: str
) -> dict[dt.date, int]:
    """New accounts per local ISO week (keyed by its Monday) since
    ``start_utc``. One query; weeks without any are absent."""
    local = func.timezone(
        zone, func.timezone(literal_column("'UTC'"), col(User.created_at))
    )
    week = sa.cast(func.date_trunc(literal_column("'week'"), local), sa.Date).label(
        "wk"
    )
    # Bucketed in a subquery, so the outer GROUP BY names a column rather than
    # repeating an expression with a bound zone in it.
    inner = (
        select(week)
        .where(col(User.created_at) >= start_utc, *_real_accounts())
        .subquery()
    )
    result = await db.execute(select(inner.c.wk, func.count()).group_by(inner.c.wk))
    return {wk: int(n) for wk, n in result}
