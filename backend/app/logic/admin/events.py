"""The superadmin's events: the table rows, and the actions on one event.

A sandbox event does not exist here: every action answers it with
``404 event.not_found`` before any other check, and the table never lists one.
People are named by ``labels.person_label`` ("M. Weber"), never in full.

The two critical actions (assigning an owner, deleting) call
``reauth.require_recent_reauth`` before they write anything, and write an
``admin_audit`` row with the reason and how the password was confirmed.
"""

import uuid
from collections.abc import Sequence
from typing import NoReturn, cast

from fastapi import BackgroundTasks
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import raise_problem
from app.crud import admin_events as crud_admin_events
from app.crud.event import event as crud_event
from app.crud.event_join_request import event_join_request as crud_join_request
from app.crud.event_membership import event_membership as crud_membership
from app.crud.shift import WallClocks, wall_clocks
from app.crud.user import user as crud_user
from app.logic import clock
from app.logic.admin import audit, labels, reauth
from app.models.event import Event
from app.models.user import User
from app.schemas.admin import (
    AdminAssignOwner,
    AdminCriticalConfirm,
    AdminEventCounts,
    AdminEventFilter,
    AdminEventListResponse,
    AdminEventOwner,
    AdminEventRow,
    EventTimeStatus,
    OwnerCandidate,
)
from app.schemas.event import EventStatus, EventVisibility
from app.schemas.event_membership import EventRole


def _not_found() -> NoReturn:
    raise_problem(404, code="event.not_found", detail="Event not found")


async def get_event(db: AsyncSession, event_id: uuid.UUID) -> Event:
    """The event, or ``404 event.not_found`` when it is missing or a sandbox."""
    event = await crud_event.get(db, event_id)
    if event is None or event.is_sandbox:
        _not_found()
    return event


async def lock_event(db: AsyncSession, event_id: uuid.UUID) -> Event:
    """As ``get_event``, with the row locked until commit, so two owner
    changes or a change and a delete of one event run one after the other."""
    event = await crud_event.lock(db, event_id, mode="no_key_update")
    if event is None or event.is_sandbox:
        _not_found()
    return event


def _time_status(event: Event, clocks: WallClocks | None) -> EventTimeStatus:
    """Where the event stands on its own clock; the order of the table's rank.

    ``clocks`` is the snapshot the list filtered and ordered by, so a row never
    contradicts the chip it was found under.
    """
    now = clocks.get(event.timezone) if clocks is not None else None
    today = (now or clock.wall_clock_now(event.timezone)).date()
    if event.start_date <= today <= event.end_date:
        return "running"
    if event.start_date > today:
        return "upcoming"
    return "past"


def _pick_owner(
    owners: Sequence[crud_admin_events.OwnerRow],
) -> crud_admin_events.OwnerRow | None:
    """The active owner who has owned it longest, else the earliest owner."""
    for owner in owners:
        if owner.active:
            return owner
    return owners[0] if owners else None


def booked_percent(booked: int, total: int) -> int | None:
    """The share of places booked, in whole percent; ``None`` without places.

    Rounded, but never to 100 while a place is free and never to 0 once one is
    taken: 199 of 200 is 99, not 100, so the column cannot hide the last free
    place, nor the first booking.
    """
    if not total:
        return None
    percent = round(100 * booked / total)
    if booked < total:
        percent = min(percent, 99)
    if booked > 0:
        percent = max(percent, 1)
    return percent


async def build_rows(
    db: AsyncSession, events: Sequence[Event], *, clocks: WallClocks | None = None
) -> list[AdminEventRow]:
    """The table rows for ``events``, in their order. Four queries for any number."""
    ids = [e.id for e in events]
    owners = await crud_admin_events.owners(db, ids)
    members = await crud_admin_events.member_counts(db, ids)
    slots = await crud_admin_events.slots(db, ids)
    last = await crud_admin_events.last_activity(db, ids)

    rows: list[AdminEventRow] = []
    for event in events:
        event_owners = owners.get(event.id, [])
        picked = _pick_owner(event_owners)
        booked, total = slots.get(event.id, (0, 0))
        rows.append(
            AdminEventRow(
                id=event.id,
                name=event.name,
                is_featured=event.is_featured,
                status=cast(EventStatus, event.status),
                time_status=_time_status(event, clocks),
                visibility=cast(EventVisibility, event.visibility),
                start_date=event.start_date,
                end_date=event.end_date,
                timezone=event.timezone,
                owner=(
                    AdminEventOwner(
                        user_id=picked.user_id,
                        label=labels.person_label(picked.name, picked.user_id),
                        active=picked.active,
                    )
                    if picked is not None
                    else None
                ),
                has_active_owner=any(o.active for o in event_owners),
                member_count=members.get(event.id, 0),
                slots_total=total,
                slots_booked=booked,
                booked_percent=booked_percent(booked, total),
                last_activity_at=last.get(event.id) or event.created_at,
            )
        )
    return rows


async def list_events(
    db: AsyncSession,
    *,
    event_filter: AdminEventFilter,
    q: str | None,
    skip: int,
    limit: int,
) -> AdminEventListResponse:
    """One page of the events table with the chip counts. Seven queries."""
    clocks = await wall_clocks(db)
    counts = await crud_admin_events.counts(db, clocks=clocks, q=q)
    events = await crud_admin_events.page(
        db, clocks=clocks, event_filter=event_filter, q=q, skip=skip, limit=limit
    )
    return AdminEventListResponse(
        items=await build_rows(db, events, clocks=clocks),
        total=counts[event_filter],
        skip=skip,
        limit=limit,
        counts=AdminEventCounts(**counts),
    )


async def owner_candidates(
    db: AsyncSession,
    *,
    admin: User,
    event_id: uuid.UUID,
    q: str,
    reason: str | None,
) -> list[OwnerCandidate]:
    """Who could take the event over, found by part of their name or address.

    A look at personal data, so it is logged (deduped), with the number of
    hits and never the search text.
    """
    event = await get_event(db, event_id)
    rows, total = await crud_admin_events.owner_candidates(db, event_id=event.id, q=q)
    await audit.record_view(
        db,
        actor=admin,
        scope="owner_candidates",
        target_type="event",
        target_id=event.id,
        target_label=event.name,
        reason=reason,
        details={"result_count": total},
    )
    return [
        OwnerCandidate(
            user_id=row.user_id,
            label=labels.person_label(row.name, row.user_id),
            email=row.email or "",
            event_role=cast(EventRole | None, row.event_role),
        )
        for row in rows
    ]


async def assign_owner(
    db: AsyncSession,
    *,
    admin: User,
    session_id: uuid.UUID | None,
    event_id: uuid.UUID,
    body: AdminAssignOwner,
    background_tasks: BackgroundTasks,
) -> AdminEventRow:
    """Make ``body.user_id`` the event's one owner. Critical; flushes.

    The target need not be a member yet: an event without a usable owner
    usually has nobody left to hand it on. Every other owner becomes an admin,
    which also repairs the two owners the old superadmin transfer could leave.
    """
    event = await lock_event(db, event_id)
    # First, before any write: a wrong password commits its audit row.
    confirmation = await reauth.require_recent_reauth(
        db, admin=admin, session_id=session_id, password=body.password
    )

    target = await crud_user.get(db, id=body.user_id)
    if target is None or target.is_sandbox or target.is_list_guest:
        raise_problem(
            404,
            code="user.transfer_target_not_found",
            detail="Transfer target user not found",
        )
    if not target.is_active:
        raise_problem(
            400,
            code="user.transfer_target_inactive",
            detail="Transfer target user is not active",
        )
    if target.approval_status != "approved":
        raise_problem(
            422,
            code="admin.owner_target_unapproved",
            detail="This account has not been approved yet.",
        )

    previous = (await crud_admin_events.owners(db, [event.id])).get(event.id, [])
    others = [o for o in previous if o.user_id != target.id]
    if len(others) < len(previous) and not others:
        raise_problem(
            422,
            code="event.already_owner",
            detail="That user already owns this event",
        )
    previous_role = await crud_membership.get_role(
        db, user_id=target.id, event_id=event.id
    )

    _ = await crud_membership.upsert(
        db, user_id=target.id, event_id=event.id, role="owner"
    )
    await crud_admin_events.demote_other_owners(
        db, event_id=event.id, keep_user_id=target.id
    )
    # As an accepted invitation does: a request left pending would still be
    # listed for the event's admins to decide.
    _ = await crud_join_request.delete_for_user(
        db, user_id=target.id, event_id=event.id
    )
    # Load-bearing: ``events.created_by_id`` is ON DELETE CASCADE. Left on the
    # old owner, deleting that account later would delete the event with it.
    event.created_by_id = target.id
    db.add(event)

    new_owner_label = labels.person_label(target.name, target.id)
    _ = await audit.record(
        db,
        actor=admin,
        action="event.owner_assigned",
        target_type="event",
        target_id=event.id,
        target_label=event.name,
        reason=body.reason,
        confirmed_by_password=True,
        details={
            "reauth": confirmation.method,
            "new_owner_id": str(target.id),
            "new_owner_label": new_owner_label,
            "target_previous_role": previous_role,
            "previous_owner_ids": [str(o.user_id) for o in others],
            "previous_owner_labels": [
                labels.person_label(o.name, o.user_id) for o in others
            ],
        },
    )
    await db.flush()

    if body.notify:
        from app.logic.notifications.triggers import dispatch_event_role_changed

        background_tasks.add_task(
            dispatch_event_role_changed,
            event_id=event.id,
            user_id=target.id,
            role="owner",
        )
    return (await build_rows(db, [event]))[0]


async def delete_event_as_admin(
    db: AsyncSession,
    *,
    admin: User,
    session_id: uuid.UUID | None,
    event_id: uuid.UUID,
    body: AdminCriticalConfirm,
) -> None:
    """Delete an event, logged with a snapshot of what it was. Critical.

    The route commits right after, as the owner's delete does, so a deferred
    constraint fails there and takes the audit row back with it.
    """
    event = await lock_event(db, event_id)
    # First, before any write: a wrong password commits its audit row.
    confirmation = await reauth.require_recent_reauth(
        db, admin=admin, session_id=session_id, password=body.password
    )
    members = await crud_admin_events.member_counts(db, [event.id])
    _ = await audit.record(
        db,
        actor=admin,
        action="event.deleted",
        target_type="event",
        target_id=event.id,
        target_label=event.name,
        reason=body.reason,
        confirmed_by_password=True,
        details={
            "reauth": confirmation.method,
            "start_date": event.start_date.isoformat(),
            "end_date": event.end_date.isoformat(),
            "member_count": members.get(event.id, 0),
        },
    )
    await db.delete(event)


async def set_featured(
    db: AsyncSession, admin: User, event: Event, is_featured: bool
) -> Event:
    """Put an event on the home screen, or take it off. Flushes.

    The rules the featured routes share: a demo can never be featured, and
    only a public event can. Logged only when the flag actually changes.

    A demo is refused whichever way the flag goes. Taking one off is always a
    no-op, and answering it with success would hand the caller the whole demo
    event, which ``PATCH /events/{id}/featured`` returns.
    """
    if event.is_sandbox:
        raise_problem(
            422,
            code="event.sandbox_not_featurable",
            detail="Demo events cannot be featured",
        )
    if is_featured and event.visibility != "public":
        raise_problem(
            422,
            code="event.feature_requires_public",
            detail="Only public events can be featured on the home screen",
        )
    if event.is_featured == is_featured:
        return event
    event.is_featured = is_featured
    db.add(event)
    await db.flush()
    _ = await audit.record(
        db,
        actor=admin,
        action="event.featured" if is_featured else "event.unfeatured",
        target_type="event",
        target_id=event.id,
        target_label=event.name,
    )
    return event


async def acting_as_superadmin(
    db: AsyncSession, user: User, event_id: uuid.UUID
) -> bool:
    """Whether ``user`` gets through an owner-only check only as superadmin.

    True for the platform admin acting on an event they do not own themselves.
    An admin who owns the event is just its owner.
    """
    if not user.is_admin:
        return False
    role = await crud_membership.get_role(db, user_id=user.id, event_id=event_id)
    return role != "owner"


async def refuse_superadmin_on_owner_route(
    db: AsyncSession, user: User, event_id: uuid.UUID, *, admin_route: str
) -> None:
    """``403 event.admin_route_required`` for a superadmin who is not the owner.

    ``DELETE /events/{id}`` and ``POST /events/{id}/transfer-ownership`` are
    the owner's routes. ``require_event_role`` lets the platform role through
    as owner of every event, and without this a superadmin session could
    delete or hand on someone else's event with no reason and no password,
    which the ``/admin`` routes ask for. Called after the visibility and role
    checks and before any write, so the refusal leaves nothing behind.
    """
    if await acting_as_superadmin(db, user, event_id):
        raise_problem(
            403,
            code="event.admin_route_required",
            detail=(
                "You do not own this event. As platform administrator, use "
                f"{admin_route} with a reason and your password."
            ),
        )
