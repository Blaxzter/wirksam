"""Helpers for the superadmin tests (plain functions, not fixtures, like
``add_shift`` in ``guest_signups.py``).

The fixture events are owned by ``test_admin_user``, which makes them useless
for "the superadmin acting on someone else's event"; these build people and
events inline, with exactly the owner a test needs. ``created_at`` is a plain
``Base`` default (the real clock, not ``clock.utc_now``), so a test that counts
by time passes it explicitly.
"""

import datetime as dt
import uuid
from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.models.admin_audit import AdminAudit
from app.models.event import Event
from app.models.event_membership import EventMembership
from app.models.user import User
from tests.fixtures.users import TEST_USER_PASSWORD_HASH

#: 11:30 UTC on Tuesday 1 December 2026: 12:30 in Berlin, and already
#: 00:30 on 2 December in Auckland (UTC+13), so the two zones disagree on the date.
NOW = dt.datetime(2026, 12, 1, 11, 30)


async def make_user(
    db: AsyncSession,
    name: str | None,
    *,
    email: str | None = None,
    active: bool = True,
    approval: str = "approved",
    sandbox: bool = False,
    list_guest: bool = False,
    roles: Sequence[str] = (),
    created_at: dt.datetime | None = None,
    password_hash: str | None = TEST_USER_PASSWORD_HASH,
) -> User:
    """An account; a list guest or sandbox visitor when asked for one."""
    tag = uuid.uuid4().hex[:10]
    prefix = "listguest" if list_guest else "sandbox" if sandbox else "local"
    user = User(
        subject=f"{prefix}|{tag}",
        email=None if list_guest else (email or f"{tag}@example.org"),
        name=name,
        password_hash=None if list_guest or sandbox else password_hash,
        email_verified=True,
        roles=list(roles),
        is_active=active,
        approval_status=approval,
        is_sandbox=sandbox,
        is_list_guest=list_guest,
    )
    if created_at is not None:
        user.created_at = created_at
    db.add(user)
    await db.flush()
    return user


async def make_event(
    db: AsyncSession,
    name: str,
    *,
    start: dt.date = dt.date(2026, 12, 10),
    end: dt.date | None = None,
    owner: User | None = None,
    timezone: str = "Europe/Berlin",
    status: str = "published",
    visibility: str = "public",
    created_at: dt.datetime | None = None,
) -> Event:
    """An event, with ``owner`` (if any) as its creator and owner member."""
    event = Event(
        name=name,
        start_date=start,
        end_date=end or start,
        status=status,
        visibility=visibility,
        timezone=timezone,
        created_by_id=owner.id if owner else None,
    )
    if created_at is not None:
        event.created_at = created_at
    db.add(event)
    await db.flush()
    if owner is not None:
        await add_member(db, event, owner, "owner", created_at=created_at)
    return event


async def add_member(
    db: AsyncSession,
    event: Event,
    user: User,
    role: str = "member",
    *,
    created_at: dt.datetime | None = None,
) -> EventMembership:
    membership = EventMembership(user_id=user.id, event_id=event.id, role=role)
    if created_at is not None:
        membership.created_at = created_at
    db.add(membership)
    await db.flush()
    return membership


async def audit_rows(db: AsyncSession, action: str | None = None) -> list[AdminAudit]:
    """Every audit row (of ``action``), oldest first."""
    query = select(AdminAudit).order_by(col(AdminAudit.id))
    if action is not None:
        query = query.where(col(AdminAudit.action) == action)
    return list((await db.execute(query)).scalars().all())


async def role_of(db: AsyncSession, event: Event, user: User) -> str | None:
    """The user's membership role in the event, read fresh from the database."""
    return await db.scalar(
        select(col(EventMembership.role))
        .where(
            col(EventMembership.event_id) == event.id,
            col(EventMembership.user_id) == user.id,
        )
        .execution_options(populate_existing=True)
    )
