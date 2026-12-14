"""Paging the platform feed by whole days, and turning rows into feed items.

A page always ends at a local midnight (``settings.EVENT_TIMEZONE``), so the
screen never splits one day across two pages: it takes the ``limit`` newest
items, then completes the day the last of them fell on. The overview takes
just the newest few (``complete_days=False``).

Names never leave the backend here: the only person named is the owner of a
new event, and only as ``labels.person_label``.
"""

import datetime as dt
from typing import cast

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.crud import admin_activity as crud_activity
from app.logic import clock
from app.logic.admin import labels
from app.schemas.admin import ActivityItem, ActivityKind, ActivityPage


def _local_day(ts: dt.datetime) -> dt.date:
    return clock.utc_to_wall_clock(ts, settings.EVENT_TIMEZONE).date()


def _day_start(ts: dt.datetime) -> dt.datetime:
    """Local midnight (EVENT_TIMEZONE) of the day ``ts`` falls on, as naive UTC."""
    midnight = dt.datetime.combine(_local_day(ts), dt.time())
    return clock.wall_clock_to_utc(midnight, settings.EVENT_TIMEZONE)


def _item(row: crud_activity.FeedRow) -> ActivityItem:
    actor_label = (
        labels.person_label(row.actor_name, row.actor_id)
        if row.actor_id is not None
        else None
    )
    return ActivityItem(
        ts=row.ts,
        day=_local_day(row.ts),
        kind=cast(ActivityKind, row.kind),
        event_id=row.event_id,
        event_name=row.event_name,
        shared_list_id=row.shared_list_id,
        list_title=row.list_title,
        task_name=row.task_name,
        actor_label=actor_label,
        count=row.n,
        pending_count=row.pending_n,
        guest_count=row.guest_n,
    )


def normalise_before(before: dt.datetime | None) -> dt.datetime:
    """``before`` as naive UTC; now when absent. An aware value is converted."""
    if before is None:
        return clock.utc_now()
    if before.tzinfo is not None:
        return before.astimezone(dt.UTC).replace(tzinfo=None)
    return before


async def feed(
    db: AsyncSession,
    *,
    before: dt.datetime | None,
    limit: int,
    complete_days: bool = True,
) -> ActivityPage:
    """A page of the feed, newest first, older than ``before``.

    With ``complete_days``, at least ``limit`` items (when there are that many)
    and then the rest of the last item's local day, at most
    ``crud_activity.PAGE_CAP``; ``next_before`` is that day's midnight, or
    ``None`` when nothing older is left. Without it, the ``limit`` newest
    items in one query and no ``next_before``.
    """
    cutoff = normalise_before(before)
    if not complete_days:
        rows = await crud_activity.newest(db, before=cutoff, limit=limit)
        return ActivityPage(items=[_item(r) for r in rows], next_before=None)

    pivot = await crud_activity.pivot(db, before=cutoff, limit=limit)
    if pivot is None:
        rows = await crud_activity.newest(db, before=cutoff, limit=limit)
        return ActivityPage(items=[_item(r) for r in rows], next_before=None)

    day_start = _day_start(pivot)
    rows = await crud_activity.between(db, start=day_start, before=cutoff)
    more = await crud_activity.any_before(db, before=day_start)
    return ActivityPage(
        items=[_item(r) for r in rows],
        next_before=day_start if more else None,
    )
