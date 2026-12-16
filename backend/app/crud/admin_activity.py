# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false
# Labelled column-level selects in a UNION produce types basedpyright cannot resolve.
"""The platform feed: what happened lately, rebuilt from the tables themselves.

One ``UNION ALL`` over five sources, each shaped to the same columns
(``_COLUMNS``; a branch names only those it has):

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

An hour is a local one (``EVENT_TIMEZONE``), so in a zone a half hour off UTC
no hour straddles the local midnight the feed pages by. Sandbox data appears
nowhere (excluded through the event, since a sandbox's list guests are not
``is_sandbox``), and list guests only as numbers. What cannot be rebuilt
(publishing, cloning, sandbox starts, deletions, approvals) is not here; see
docs/ADMIN.md.
"""

import datetime as dt
import uuid
from dataclasses import dataclass
from typing import Any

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

from app.core.config import settings
from app.crud.admin_events import real_account
from app.models.booking import Booking
from app.models.event import Event
from app.models.event_membership import EventMembership
from app.models.help_request import HelpRequest, HelpRequestRecipient
from app.models.shared_list import SharedList
from app.models.task import Task
from app.models.user import User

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


#: The feed's columns in ``UNION`` order, each with the type its NULL takes in
#: a branch that lacks it. The names are ``FeedRow``'s.
_COLUMNS: dict[str, sa.types.TypeEngine[Any]] = {
    "ts": sa.DateTime(),
    "kind": sa.String(),
    "event_id": sa.Uuid(),
    "event_name": sa.String(),
    "shared_list_id": sa.Uuid(),
    "list_title": sa.String(),
    "task_name": sa.String(),
    "actor_id": sa.Uuid(),
    "actor_name": sa.String(),
    "n": sa.Integer(),
    "pending_n": sa.Integer(),
    "guest_n": sa.Integer(),
}


def _branch(kind: str, **given: ColumnElement[Any] | Mapped[Any]) -> sa.Select[Any]:
    """One source of the feed: ``given`` by name, a typed NULL for the rest."""
    unknown = given.keys() - _COLUMNS.keys()
    if unknown:
        raise ValueError(f"not a feed column: {sorted(unknown)}")
    given["kind"] = literal(kind, sa.String)
    return select(
        *(
            given[name].label(name)
            if name in given
            else sa.cast(sa.null(), type_).label(name)
            for name, type_ in _COLUMNS.items()
        )
    )


def _hour(
    column: ColumnElement[dt.datetime] | Mapped[dt.datetime],
) -> ColumnElement[dt.datetime]:
    """The start of the local hour (``EVENT_TIMEZONE``) a naive UTC time falls
    in, as naive UTC."""
    # Literals, not bound parameters: the same expression goes into GROUP BY,
    # and two placeholders would not count as the same expression there. The
    # zone is a validated IANA name (``config.parse_timezone``).
    utc = literal_column("'UTC'")
    zone = literal_column(f"'{settings.EVENT_TIMEZONE}'")
    local = func.timezone(zone, func.timezone(utc, column))
    return func.timezone(
        utc, func.timezone(zone, func.date_trunc(literal_column("'hour'"), local))
    )


def feed_subquery() -> Subquery:
    """Every feed item, sandbox and personal data left out, as one subquery."""
    events_created = (
        _branch(
            "event.created",
            ts=col(Event.created_at),
            event_id=col(Event.id),
            event_name=col(Event.name),
            actor_id=col(Event.created_by_id),
            actor_name=col(User.name),
        )
        .select_from(Event)
        .outerjoin(User, col(User.id) == col(Event.created_by_id))
        .where(col(Event.is_sandbox).is_(False))
    )

    account_hour = _hour(col(User.created_at))
    accounts = (
        _branch(
            "accounts.registered",
            ts=account_hour,
            n=sa.cast(func.count(), sa.Integer),
            pending_n=sa.cast(
                func.count().filter(col(User.approval_status) == "pending"),
                sa.Integer,
            ),
        )
        .select_from(User)
        .where(real_account())
        .group_by(account_hour)
    )

    signup_hour = _hour(col(Booking.created_at))
    signups = (
        _branch(
            "shared_list.signups",
            ts=signup_hour,
            event_id=col(Event.id),
            event_name=col(Event.name),
            shared_list_id=col(SharedList.id),
            list_title=col(SharedList.title),
            n=sa.cast(func.count(), sa.Integer),
            guest_n=sa.cast(func.count().filter(col(User.is_list_guest)), sa.Integer),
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
        _branch(
            "help_request.created",
            ts=col(HelpRequest.created_at),
            event_id=col(Event.id),
            event_name=col(Event.name),
            task_name=col(Task.name),
            n=sa.cast(recipients, sa.Integer),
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
        _branch(
            "event.members_joined",
            ts=join_hour,
            event_id=col(Event.id),
            event_name=col(Event.name),
            n=sa.cast(func.count(), sa.Integer),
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
            and_(col(User.id) == col(EventMembership.user_id), real_account()),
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


async def newest(db: AsyncSession, *, before: dt.datetime, limit: int) -> list[FeedRow]:
    """The ``limit`` newest items before ``before``, newest first. One query.

    The kind and ids break ties, so a cut through items of one time is the
    same on every call.
    """
    feed = feed_subquery()
    result = await db.execute(
        select(feed)
        .where(feed.c.ts < before)
        .order_by(
            feed.c.ts.desc(),
            feed.c.kind,
            feed.c.event_id.asc().nulls_last(),
            feed.c.shared_list_id.asc().nulls_last(),
        )
        .limit(limit)
    )
    return [FeedRow(**row) for row in result.mappings()]


async def any_before(db: AsyncSession, *, before: dt.datetime) -> bool:
    """Whether there is anything older than ``before``. One query."""
    feed = feed_subquery()
    return bool(await db.scalar(select(exists().where(feed.c.ts < before))))
