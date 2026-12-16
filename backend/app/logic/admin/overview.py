"""The superadmin overview: key numbers, what needs attention, sign-ups per
week, the newest feed items and the system block.

A fixed number of aggregate queries (``crud/admin_overview.py``), however big
the platform is. Sandbox data and list guests appear in none of the numbers.
"""

import datetime as dt
import math

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.crud import admin_events as crud_admin_events
from app.crud import admin_overview as crud_overview
from app.crud.shift import wall_clocks
from app.logic import clock
from app.logic.admin import activity, system
from app.logic.sandbox.cleanup import count_active
from app.schemas.admin import (
    AdminAttention,
    AdminBadge,
    AdminKpis,
    AdminOverview,
    EventRef,
    EventsWithoutOwner,
    GuestMailLimitHit,
    PendingRegistrations,
    PeriodCount,
    SandboxLoad,
    StorageQueue,
    WeeklySignups,
)

#: How many ISO weeks the sign-up chart shows, this one included.
WEEKS = 12
#: How many feed items the overview shows.
RECENT_ITEMS = 6
#: A file waiting longer than this for deletion means deletes are failing:
#: the queue is drained every minute.
STORAGE_STALE = dt.timedelta(hours=1)
#: Share of ``SANDBOX_MAX_ACTIVE`` from which the sandbox needs attention.
SANDBOX_NEAR_FULL = 0.8


async def badge(db: AsyncSession) -> AdminBadge:
    """The count on the admin navigation badge. One query."""
    return AdminBadge(
        pending_registrations=await crud_overview.pending_registrations(db)
    )


def _weeks(today: dt.date) -> list[dt.date]:
    """The Mondays of the last ``WEEKS`` ISO weeks, oldest first."""
    this_monday = today - dt.timedelta(days=today.weekday())
    return [this_monday - dt.timedelta(weeks=n) for n in range(WEEKS - 1, -1, -1)]


async def _weekly_signups(db: AsyncSession) -> list[WeeklySignups]:
    zone = settings.EVENT_TIMEZONE
    mondays = _weeks(clock.wall_clock_now(zone).date())
    start_utc = clock.wall_clock_to_utc(
        dt.datetime.combine(mondays[0], dt.time()), zone
    )
    counts = await crud_overview.weekly_signups(db, start_utc=start_utc, zone=zone)
    out: list[WeeklySignups] = []
    for monday in mondays:
        iso = monday.isocalendar()
        out.append(
            WeeklySignups(
                week_start=monday,
                iso_year=iso.year,
                iso_week=iso.week,
                count=counts.get(monday, 0),
            )
        )
    return out


async def overview(db: AsyncSession, *, days: int) -> AdminOverview:
    """The whole overview for a period of ``days``."""
    now = clock.utc_now()
    window = crud_overview.Window.ending(now, days)
    clocks = await wall_clocks(db)

    accounts = await crud_overview.accounts(db, window)
    active_now, active_before = await crud_overview.active_accounts(db, window)
    bookings = await crud_overview.bookings(db, window)
    events = await crud_admin_events.counts(db, clocks=clocks, q=None)
    sample = await crud_overview.events_without_owner_sample(db, clocks)
    mail_hits = await crud_overview.guest_mail_limit_hits(db, now=now)
    storage_count, storage_oldest = await crud_overview.storage_queue(db)
    sandboxes = await count_active(db, now=now)
    weekly = await _weekly_signups(db)
    recent = await activity.feed(
        db, before=None, limit=RECENT_ITEMS, complete_days=False
    )
    system_block = await system.system_status(db)

    pending = PendingRegistrations(
        count=accounts.pending,
        oldest_at=accounts.oldest_pending_at,
        registration_mode=settings.REGISTRATION_MODE,
        needs_attention=accounts.pending > 0,
    )
    without_owner = EventsWithoutOwner(
        count=events["no_owner"],
        sample=[EventRef(id=event_id, name=name) for event_id, name in sample],
        needs_attention=events["no_owner"] > 0,
    )
    limit = settings.GUEST_MAILS_PER_EVENT_PER_DAY
    mail_limit = [
        GuestMailLimitHit(event_id=event_id, event_name=name, mails_24h=n, limit=limit)
        for event_id, name, n in mail_hits
    ]
    storage = StorageQueue(
        count=storage_count,
        oldest_at=storage_oldest,
        backend=settings.STORAGE_BACKEND,
        needs_attention=(
            storage_count > 0
            and storage_oldest is not None
            and storage_oldest < now - STORAGE_STALE
        ),
    )
    sandbox = SandboxLoad(
        active=sandboxes,
        max=settings.SANDBOX_MAX_ACTIVE,
        needs_attention=(
            settings.SANDBOX_ENABLED
            and sandboxes >= math.ceil(SANDBOX_NEAR_FULL * settings.SANDBOX_MAX_ACTIVE)
        ),
    )
    open_items = sum(
        (
            pending.needs_attention,
            without_owner.needs_attention,
            bool(mail_limit),
            storage.needs_attention,
            sandbox.needs_attention,
        )
    )

    return AdminOverview(
        days=days,
        generated_at=now,
        kpis=AdminKpis(
            accounts_total=accounts.total,
            accounts_new=PeriodCount(
                current=accounts.new_current, previous=accounts.new_previous
            ),
            active_accounts=PeriodCount(current=active_now, previous=active_before),
            events_running=events["running"],
            events_upcoming=events["upcoming"],
            bookings=PeriodCount(current=bookings.current, previous=bookings.previous),
            list_signups=PeriodCount(
                current=bookings.list_current, previous=bookings.list_previous
            ),
            sandboxes_active=sandboxes,
            sandboxes_max=settings.SANDBOX_MAX_ACTIVE,
            sandbox_enabled=settings.SANDBOX_ENABLED,
        ),
        attention=AdminAttention(
            open_items=open_items,
            pending_registrations=pending,
            events_without_owner=without_owner,
            guest_mail_limit=mail_limit,
            storage_deletions=storage,
            sandbox=sandbox,
        ),
        weekly_signups=weekly,
        recent_activity=recent.items,
        system=system_block,
    )
