# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false
# Labelled column-level selects in a UNION produce types basedpyright cannot resolve.
"""The platform feed: what happened lately, rebuilt from the tables themselves.

One ``UNION ALL`` over five sources, each shaped to the same columns:

* ``event.created``: one row per event (the actor is its *current* owner,
  ``events.created_by_id``, which moves with ownership);
* ``accounts.registered``: new accounts per hour, with how many still wait;
* ``shared_list.signups``: bookings through a shared list, per list and hour,
  with how many came from list guests;
* ``help_request.created``: one row per help call, with how many people it
  reached;
* ``event.members_joined``: new members per event and hour, leaving out the
  membership made together with the event (its creator's), by time rather
  than by today's role, so a later change of owner rewrites no past item.

Sandbox data appears nowhere (excluded through the event, since a sandbox's
list guests are not ``is_sandbox``), and list guests only as numbers.
What cannot be rebuilt (publishing, cloning, sandbox starts, deletions,
approvals) is not here; see docs/ADMIN.md.
"""

import datetime as dt
import uuid
from dataclasses import dataclass

import sqlalchemy as sa
from sqlalchemy import (
    ColumnElement,
    Subquery,
    and_,
    exists,
    func,
    literal,
    literal_column,
    select,
    union_all,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped
from sqlmodel import col

from app.models.booking import Booking
from app.models.event import Event
from app.models.event_membership import EventMembership
from app.models.help_request import HelpRequest, HelpRequestRecipient
from app.models.shared_list import SharedList
from app.models.task import Task
from app.models.user import User

#: The most rows one page returns, however busy its days were.
PAGE_CAP = 500

#: A membership made this close to its event's creation is the creator's,
#: made in the same request, and no join. Told apart by time because the role
#: does not stay put: an ownership change demotes the creator and promotes
#: someone who did join, and filtering on today's ``owner`` would move both in
#: and out of past feed items.
WITH_EVENT = dt.timedelta(minutes=1)


@dataclass(frozen=True, slots=True)
class FeedRow:
    ts: dt.datetime
    kind: str
    event_id: uuid.UUID | None
    event_name: str | None
    shared_list_id: uuid.UUID | None
    list_title: str | None
    task_name: str | None
    actor_id: uuid.UUID | None
    actor_name: str | None
    n: int | None
    pending_n: int | None
    guest_n: int | None


def _hour(
    column: ColumnElement[dt.datetime] | Mapped[dt.datetime],
) -> ColumnElement[dt.datetime]:
    # A literal, not a bound parameter: the same expression goes into GROUP BY,
    # and two placeholders would not count as the same expression there.
    return func.date_trunc(literal_column("'hour'"), column)


def _null_uuid() -> ColumnElement[uuid.UUID]:
    return sa.cast(sa.null(), sa.Uuid)


def _null_str() -> ColumnElement[str]:
    return sa.cast(sa.null(), sa.String)


def _null_int() -> ColumnElement[int]:
    return sa.cast(sa.null(), sa.Integer)


def feed_subquery() -> Subquery:
    """Every feed item, sandbox and personal data left out, as one subquery."""
    events_created = (
        select(
            col(Event.created_at).label("ts"),
            literal("event.created", sa.String).label("kind"),
            col(Event.id).label("event_id"),
            col(Event.name).label("event_name"),
            _null_uuid().label("shared_list_id"),
            _null_str().label("list_title"),
            _null_str().label("task_name"),
            col(Event.created_by_id).label("actor_id"),
            col(User.name).label("actor_name"),
            _null_int().label("n"),
            _null_int().label("pending_n"),
            _null_int().label("guest_n"),
        )
        .select_from(Event)
        .outerjoin(User, col(User.id) == col(Event.created_by_id))
        .where(col(Event.is_sandbox).is_(False))
    )

    account_hour = _hour(col(User.created_at))
    accounts = (
        select(
            account_hour.label("ts"),
            literal("accounts.registered", sa.String).label("kind"),
            _null_uuid().label("event_id"),
            _null_str().label("event_name"),
            _null_uuid().label("shared_list_id"),
            _null_str().label("list_title"),
            _null_str().label("task_name"),
            _null_uuid().label("actor_id"),
            _null_str().label("actor_name"),
            sa.cast(func.count(), sa.Integer).label("n"),
            sa.cast(
                func.count().filter(col(User.approval_status) == "pending"),
                sa.Integer,
            ).label("pending_n"),
            _null_int().label("guest_n"),
        )
        .where(col(User.is_sandbox).is_(False), col(User.is_list_guest).is_(False))
        .group_by(account_hour)
    )

    signup_hour = _hour(col(Booking.created_at))
    signups = (
        select(
            signup_hour.label("ts"),
            literal("shared_list.signups", sa.String).label("kind"),
            col(Event.id).label("event_id"),
            col(Event.name).label("event_name"),
            col(SharedList.id).label("shared_list_id"),
            col(SharedList.title).label("list_title"),
            _null_str().label("task_name"),
            _null_uuid().label("actor_id"),
            _null_str().label("actor_name"),
            sa.cast(func.count(), sa.Integer).label("n"),
            _null_int().label("pending_n"),
            sa.cast(func.count().filter(col(User.is_list_guest)), sa.Integer).label(
                "guest_n"
            ),
        )
        .select_from(Booking)
        .join(SharedList, col(SharedList.id) == col(Booking.shared_list_id))
        .join(
            Event,
            and_(
                col(Event.id) == col(SharedList.event_id),
                col(Event.is_sandbox).is_(False),
            ),
        )
        .join(User, col(User.id) == col(Booking.user_id))
        .group_by(
            signup_hour,
            col(SharedList.id),
            col(SharedList.title),
            col(Event.id),
            col(Event.name),
        )
    )

    recipients = (
        select(func.count())
        .select_from(HelpRequestRecipient)
        .where(col(HelpRequestRecipient.help_request_id) == col(HelpRequest.id))
        .correlate(HelpRequest)
        .scalar_subquery()
    )
    help_calls = (
        select(
            col(HelpRequest.created_at).label("ts"),
            literal("help_request.created", sa.String).label("kind"),
            col(Event.id).label("event_id"),
            col(Event.name).label("event_name"),
            _null_uuid().label("shared_list_id"),
            _null_str().label("list_title"),
            col(Task.name).label("task_name"),
            _null_uuid().label("actor_id"),
            _null_str().label("actor_name"),
            sa.cast(recipients, sa.Integer).label("n"),
            _null_int().label("pending_n"),
            _null_int().label("guest_n"),
        )
        .select_from(HelpRequest)
        .join(
            Event,
            and_(
                col(Event.id) == col(HelpRequest.event_id),
                col(Event.is_sandbox).is_(False),
            ),
        )
        .outerjoin(Task, col(Task.id) == col(HelpRequest.task_id))
    )

    join_hour = _hour(col(EventMembership.created_at))
    members = (
        select(
            join_hour.label("ts"),
            literal("event.members_joined", sa.String).label("kind"),
            col(Event.id).label("event_id"),
            col(Event.name).label("event_name"),
            _null_uuid().label("shared_list_id"),
            _null_str().label("list_title"),
            _null_str().label("task_name"),
            _null_uuid().label("actor_id"),
            _null_str().label("actor_name"),
            sa.cast(func.count(), sa.Integer).label("n"),
            _null_int().label("pending_n"),
            _null_int().label("guest_n"),
        )
        .select_from(EventMembership)
        .join(
            Event,
            and_(
                col(Event.id) == col(EventMembership.event_id),
                col(Event.is_sandbox).is_(False),
            ),
        )
        .join(
            User,
            and_(
                col(User.id) == col(EventMembership.user_id),
                col(User.is_list_guest).is_(False),
                col(User.is_sandbox).is_(False),
            ),
        )
        .where(
            sa.not_(
                col(EventMembership.created_at).between(
                    col(Event.created_at) - WITH_EVENT,
                    col(Event.created_at) + WITH_EVENT,
                )
            )
        )
        .group_by(join_hour, col(Event.id), col(Event.name))
    )

    return union_all(events_created, accounts, signups, help_calls, members).subquery(
        "feed"
    )


def _rows(result: sa.Result[tuple[object, ...]]) -> list[FeedRow]:
    return [FeedRow(*row) for row in result.all()]  # pyright: ignore[reportArgumentType]


def _newest_first(feed: Subquery) -> tuple[ColumnElement[object], ...]:
    # The kind and ids break ties, so a page boundary is the same on every call.
    return (
        feed.c.ts.desc(),
        feed.c.kind,
        feed.c.event_id.asc().nulls_last(),
        feed.c.shared_list_id.asc().nulls_last(),
    )


async def newest(db: AsyncSession, *, before: dt.datetime, limit: int) -> list[FeedRow]:
    """The ``limit`` newest items before ``before``. One query."""
    feed = feed_subquery()
    result = await db.execute(
        select(feed)
        .where(feed.c.ts < before)
        .order_by(*_newest_first(feed))
        .limit(limit)
    )
    return _rows(result)


async def pivot(
    db: AsyncSession, *, before: dt.datetime, limit: int
) -> dt.datetime | None:
    """The time of the ``limit``-th newest item before ``before``, if there are
    that many. One query."""
    feed = feed_subquery()
    return await db.scalar(
        select(feed.c.ts)
        .where(feed.c.ts < before)
        .order_by(feed.c.ts.desc())
        .offset(limit - 1)
        .limit(1)
    )


async def between(
    db: AsyncSession, *, start: dt.datetime, before: dt.datetime
) -> list[FeedRow]:
    """Every item in ``[start, before)``, newest first, at most ``PAGE_CAP``."""
    feed = feed_subquery()
    result = await db.execute(
        select(feed)
        .where(feed.c.ts >= start, feed.c.ts < before)
        .order_by(*_newest_first(feed))
        .limit(PAGE_CAP)
    )
    return _rows(result)


async def any_before(db: AsyncSession, *, before: dt.datetime) -> bool:
    """Whether there is anything older than ``before``. One query."""
    feed = feed_subquery()
    return bool(await db.scalar(select(exists().where(feed.c.ts < before))))
