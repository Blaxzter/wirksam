"""The platform superadmin's API: overview, events, feed, audit log, re-auth.

Every route here sits behind the router-level ``require_superuser``, the same
object ``CurrentSuperuser`` wraps, so the test fixtures' overrides apply to it
too; a handler that needs the user also declares ``admin: CurrentSuperuser``,
which FastAPI resolves once per request.

The rules every route follows:

* Sandbox data does not exist here. An action on a sandbox event answers
  ``404 event.not_found`` before any other check.
* List guests appear only as counts, and people only by an abbreviated label
  (``app.logic.admin.labels``).
* Every change and every look at personal data writes ``admin_audit`` through
  ``app.logic.admin.audit``.
* A critical action (an event's owner or deletion; suspending, reinstating,
  the platform role, deleting or handing on an account; erasing a list guest)
  takes ``reason`` and, unless this device confirmed the password in the last
  ten minutes, ``password``, and calls ``reauth.require_recent_reauth`` before
  it writes anything.
"""

import datetime as dt
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, Query, status

from app.api.deps import CurrentSuperuser, DBDep, RequestSessionId, require_superuser
from app.crud.admin_audit import admin_audit as crud_admin_audit
from app.logic.admin import activity, audit, events, overview, reauth
from app.logic.admin import users as admin_users
from app.logic.admin.audit import AdminAuditAction
from app.models.user import User
from app.schemas.admin import (
    ActivityPage,
    AdminAssignOwner,
    AdminAuditPage,
    AdminAuditRead,
    AdminBadge,
    AdminCriticalConfirm,
    AdminDeleteUser,
    AdminEventFilter,
    AdminEventListResponse,
    AdminEventRow,
    AdminOverview,
    AdminReauthRequest,
    AdminReauthStatus,
    AdminSetFeatured,
    AdminSetPlatformAdmin,
    AdminSuspendUser,
    AdminTransferContent,
    OwnerCandidate,
)
from app.schemas.user import OwnershipTransferResult, UserRead

router = APIRouter(
    prefix="/admin",
    tags=["admin"],
    dependencies=[Depends(require_superuser)],
)


@router.get("/badge", response_model=AdminBadge)
async def get_badge(session: DBDep) -> AdminBadge:
    """The number on the admin navigation badge: registrations waiting."""
    return await overview.badge(session)


@router.get("/overview", response_model=AdminOverview)
async def get_overview(
    session: DBDep,
    days: int = Query(7, ge=1, le=365, description="Length of the period"),
) -> AdminOverview:
    """Key numbers for the last ``days`` against the ``days`` before, what
    needs attention, new accounts per week, the newest feed items and the
    system block."""
    return await overview.overview(session, days=days)


@router.get("/events", response_model=AdminEventListResponse)
async def list_events(
    session: DBDep,
    event_filter: AdminEventFilter = Query("all", alias="filter"),
    q: str | None = Query(None, max_length=100, description="Part of the name"),
    skip: int = Query(0, ge=0),
    limit: int = Query(25, ge=1, le=100),
) -> AdminEventListResponse:
    """Every event on the platform (sandboxes aside), with owner, members,
    places booked and last activity, and the count behind each filter."""
    return await events.list_events(
        session, event_filter=event_filter, q=q, skip=skip, limit=limit
    )


@router.get("/events/{event_id}/owner-candidates", response_model=list[OwnerCandidate])
async def list_owner_candidates(
    event_id: uuid.UUID,
    session: DBDep,
    admin: CurrentSuperuser,
    q: str = Query(min_length=3, max_length=100),
    reason: str | None = Query(None, max_length=500),
) -> list[OwnerCandidate]:
    """Up to ten accounts that could own the event, by name or address.

    Logged as a look at personal data (without the search text).
    """
    return await events.owner_candidates(
        session, admin=admin, event_id=event_id, q=q, reason=reason
    )


@router.post("/events/{event_id}/owner", response_model=AdminEventRow)
async def assign_event_owner(
    event_id: uuid.UUID,
    body: AdminAssignOwner,
    session: DBDep,
    admin: CurrentSuperuser,
    session_id: RequestSessionId,
    background_tasks: BackgroundTasks,
) -> AdminEventRow:
    """Make someone the event's one owner; every other owner becomes admin.
    Critical: needs a reason, and the password unless recently confirmed."""
    return await events.assign_owner(
        session,
        admin=admin,
        session_id=session_id,
        event_id=event_id,
        body=body,
        background_tasks=background_tasks,
    )


@router.delete("/events/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_event(
    event_id: uuid.UUID,
    body: AdminCriticalConfirm,
    session: DBDep,
    admin: CurrentSuperuser,
    session_id: RequestSessionId,
) -> None:
    """Delete an event. Critical: needs a reason, and the password unless
    recently confirmed. Its tasks stay, without an event."""
    await events.delete_event_as_admin(
        session, admin=admin, session_id=session_id, event_id=event_id, body=body
    )
    # Committed here, as the owner's delete does, so a deferred constraint
    # (``tasks.location_id``) fails in this request and takes the audit row
    # back with the delete.
    await session.commit()


@router.put("/events/{event_id}/featured", response_model=AdminEventRow)
async def set_event_featured(
    event_id: uuid.UUID,
    body: AdminSetFeatured,
    session: DBDep,
    admin: CurrentSuperuser,
) -> AdminEventRow:
    """Put a public event on the home screen, or take it off."""
    event = await events.get_event(session, event_id)
    event = await events.set_featured(session, admin, event, body.is_featured)
    return (await events.build_rows(session, [event]))[0]


@router.post("/users/{user_id}/suspend", response_model=UserRead)
async def suspend_user(
    user_id: uuid.UUID,
    body: AdminSuspendUser,
    session: DBDep,
    admin: CurrentSuperuser,
    session_id: RequestSessionId,
    background_tasks: BackgroundTasks,
) -> User:
    """Suspend an account, optionally with a message the person reads.
    Critical: needs a reason, and the password unless recently confirmed."""
    return await admin_users.suspend(
        session,
        admin=admin,
        session_id=session_id,
        user_id=user_id,
        body=body,
        background_tasks=background_tasks,
    )


@router.post("/users/{user_id}/reinstate", response_model=UserRead)
async def reinstate_user(
    user_id: uuid.UUID,
    body: AdminCriticalConfirm,
    session: DBDep,
    admin: CurrentSuperuser,
    session_id: RequestSessionId,
    background_tasks: BackgroundTasks,
) -> User:
    """Lift a suspension. Critical: needs a reason, and the password unless
    recently confirmed."""
    return await admin_users.reinstate(
        session,
        admin=admin,
        session_id=session_id,
        user_id=user_id,
        body=body,
        background_tasks=background_tasks,
    )


@router.put("/users/{user_id}/platform-admin", response_model=UserRead)
async def set_platform_admin(
    user_id: uuid.UUID,
    body: AdminSetPlatformAdmin,
    session: DBDep,
    admin: CurrentSuperuser,
    session_id: RequestSessionId,
) -> User:
    """Grant or revoke the platform ``admin`` role. Critical: needs a reason,
    and the password unless recently confirmed."""
    return await admin_users.set_platform_admin(
        session, admin=admin, session_id=session_id, user_id=user_id, body=body
    )


@router.post(
    "/users/{user_id}/transfer-ownership", response_model=OwnershipTransferResult
)
async def transfer_user_content(
    user_id: uuid.UUID,
    body: AdminTransferContent,
    session: DBDep,
    admin: CurrentSuperuser,
    session_id: RequestSessionId,
) -> OwnershipTransferResult:
    """Hand every event and task an account created to another account.
    Critical: needs a reason, and the password unless recently confirmed."""
    return await admin_users.transfer_content(
        session, admin=admin, session_id=session_id, user_id=user_id, body=body
    )


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(
    user_id: uuid.UUID,
    body: AdminDeleteUser,
    session: DBDep,
    admin: CurrentSuperuser,
    session_id: RequestSessionId,
) -> None:
    """Delete an account; ``409 user.owns_content`` while it still owns events
    or tasks and no ``transfer_to_user_id`` is given. Critical: needs a reason,
    and the password unless recently confirmed."""
    await admin_users.delete_user(
        session, admin=admin, session_id=session_id, user_id=user_id, body=body
    )
    # Committed here, as the event delete does, so a deferred constraint fails
    # in this request and takes the audit row back with the delete.
    await session.commit()


@router.post(
    "/list-guests/{guest_user_id}/erase", status_code=status.HTTP_204_NO_CONTENT
)
async def erase_list_guest(
    guest_user_id: uuid.UUID,
    body: AdminCriticalConfirm,
    session: DBDep,
    admin: CurrentSuperuser,
    session_id: RequestSessionId,
) -> None:
    """Erase one shared-list guest's data. Critical: needs a reason, and the
    password unless recently confirmed."""
    await admin_users.erase_list_guest(
        session,
        admin=admin,
        session_id=session_id,
        guest_user_id=guest_user_id,
        body=body,
    )


@router.get("/activity", response_model=ActivityPage)
async def list_activity(
    session: DBDep,
    before: dt.datetime | None = Query(
        None, description="Older than this (naive UTC); now when absent"
    ),
    limit: int = Query(30, ge=1, le=100),
) -> ActivityPage:
    """The platform feed, in whole local days, newest first."""
    return await activity.feed(session, before=before, limit=limit)


@router.get("/audit", response_model=AdminAuditPage)
async def list_audit(
    session: DBDep,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    action: AdminAuditAction | None = Query(None),
) -> AdminAuditPage:
    """The superadmin audit log, newest first. Reading it is not logged."""
    rows, total = await crud_admin_audit.page(
        session, skip=skip, limit=limit, action=action
    )
    return AdminAuditPage(
        items=[AdminAuditRead.model_validate(r) for r in rows],
        total=total,
        skip=skip,
        limit=limit,
    )


@router.post("/reauth", response_model=AdminReauthStatus)
async def confirm_password(
    body: AdminReauthRequest,
    session: DBDep,
    admin: CurrentSuperuser,
    session_id: RequestSessionId,
) -> AdminReauthStatus:
    """Confirm the password, so critical actions from this device go through
    without asking again for ten minutes."""
    until = await reauth.reauthenticate(
        session, admin=admin, session_id=session_id, password=body.password
    )
    _ = await audit.record(
        session,
        actor=admin,
        action="reauth.confirmed",
        target_type="session",
        target_id=session_id,
        confirmed_by_password=True,
    )
    return AdminReauthStatus(valid_until=until)


@router.get("/reauth", response_model=AdminReauthStatus)
async def get_reauth_status(
    session: DBDep,
    admin: CurrentSuperuser,
    session_id: RequestSessionId,
) -> AdminReauthStatus:
    """Until when this device's password confirmation holds, if it does."""
    return AdminReauthStatus(
        valid_until=await reauth.valid_until(
            session, admin=admin, session_id=session_id
        )
    )
