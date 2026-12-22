"""The superadmin's critical actions on accounts and list guests.

Suspending, reinstating, granting or revoking the platform role, deleting an
account, handing on what it created, and erasing a list guest. Each one looks
its target up first (``404`` for a sandbox visitor or, on the account routes, a
list guest, before any other check) and asks every other question about the
target (one's own account, an heir that cannot take over, content still owned),
so that a refusal never spends a typed password. Only then does it call
``reauth.require_recent_reauth``, before it writes anything, because a wrong
password commits its ``reauth.failed`` row. Each writes one ``admin_audit``
row with the reason and how the password was confirmed.

``managed_user`` and ``settle_created_tasks`` are shared with
``app.api.routes.users``.
"""

import logging
import uuid

from fastapi import BackgroundTasks
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import raise_problem
from app.crud.booking import booking as crud_booking
from app.crud.event import event as crud_event
from app.crud.event_team import event_team as crud_team
from app.crud.shared_list_guest import shared_list_guest as crud_guest
from app.crud.task import task as crud_task
from app.crud.task_manager import task_manager as crud_task_manager
from app.crud.user import user as crud_user
from app.logic import clock, vouchers
from app.logic.admin import audit, labels, reauth
from app.logic.shared_lists.erase import erase_guests
from app.models.user import User
from app.schemas.admin import (
    AdminCriticalConfirm,
    AdminDeleteUser,
    AdminSetPlatformAdmin,
    AdminSuspendUser,
    AdminTransferContent,
)
from app.schemas.user import OwnershipTransferResult

logger = logging.getLogger(__name__)

ADMIN_ROLE = "admin"


async def managed_user(session: AsyncSession, user_id: uuid.UUID) -> User:
    """The account a superadmin route acts on; ``404 user.not_found`` for a
    sandbox visitor, which is invisible to everyone, the superadmin included,
    and for a shared-list guest, who is no account to manage here: guests have
    their own routes, and the audit log must never hold a guest's name, which
    every account hook would write as its label."""
    user = await crud_user.get(session, id=user_id)
    if user is None or user.is_sandbox or user.is_list_guest:
        raise_problem(404, code="user.not_found", detail="User not found")
    return user


def refuse_self(admin: User, user: User) -> None:
    """``409 admin.self_target`` when a superadmin aims a lock-out action
    (suspending, revoking the platform role, deleting) at their own account.

    Asked after the lookup and before the password check, like every other
    refusal about the target. It also keeps the platform from losing its last
    administrator this way: the last one can only act on others. Deleting
    one's own account stays possible through ``DELETE /users/me``.
    """
    if user.id == admin.id:
        raise_problem(
            409,
            code="admin.self_target",
            detail=(
                "Your own account cannot be suspended, lose the admin role or be "
                "deleted here; another administrator has to do it."
            ),
        )


async def settle_created_tasks(session: AsyncSession, user_id: uuid.UUID) -> None:
    """Freeze what volunteers earned on the tasks ``user_id`` created.

    Deleting the account cascades to those tasks, and with them their shifts,
    which would take the vouchers earned there back. Earned is earned
    (``app.logic.vouchers.settle_earnings``).
    """
    by_zone = await crud_task.ids_created_by_zone(session, user_id=user_id)
    for zone, task_ids in by_zone.items():
        await vouchers.settle_earnings(
            session, now=clock.wall_clock_now(zone), task_ids=task_ids
        )


async def get_valid_transfer_target(
    session: AsyncSession,
    *,
    source_user_id: uuid.UUID,
    target_user_id: uuid.UUID,
) -> User:
    """Validate that ``target_user_id`` may take over ownership from the source."""
    if source_user_id == target_user_id:
        raise_problem(
            400,
            code="user.transfer_same_user",
            detail="Ownership cannot be transferred to the same user",
        )
    target = await crud_user.get(session, id=target_user_id)
    # A sandbox visitor is invisible here, and its TTL purge would take every
    # event handed to it along (``events.created_by_id`` cascades). A list
    # guest is no account that can run an event, and its name must not reach
    # the audit row's ``to_label``.
    if not target or target.is_sandbox or target.is_list_guest:
        raise_problem(
            404,
            code="user.transfer_target_not_found",
            detail="Transfer target user not found",
        )
    # A pending or rejected account cannot sign in to use what it would own.
    if not target.is_active or target.approval_status != "approved":
        raise_problem(
            400,
            code="user.transfer_target_inactive",
            detail="Transfer target user is not active",
        )
    return target


async def _record(
    session: AsyncSession,
    *,
    admin: User,
    action: audit.AdminAuditAction,
    user: User,
    body: AdminCriticalConfirm,
    confirmation: reauth.Confirmation,
    details: dict[str, object] | None = None,
) -> None:
    _ = await audit.record(
        session,
        actor=admin,
        action=action,
        target_type="user",
        target_id=user.id,
        target_label=labels.person_label(user.name, user.id),
        reason=body.reason,
        confirmed_by_password=True,
        details={"reauth": confirmation.method, **(details or {})},
    )


async def suspend(
    session: AsyncSession,
    *,
    admin: User,
    session_id: uuid.UUID | None,
    user_id: uuid.UUID,
    body: AdminSuspendUser,
    background_tasks: BackgroundTasks,
) -> User:
    """Suspend an account. Critical; flushes.

    The audit row's reason is the superadmin's; the message the person reads
    is stored on the account (``rejection_reason``) and never in the log.
    Suspending a suspended account changes nothing and writes nothing. One's
    own account is refused (``refuse_self``).
    """
    user = await managed_user(session, user_id)
    refuse_self(admin, user)
    confirmation = await reauth.require_recent_reauth(
        session, admin=admin, session_id=session_id, password=body.password
    )
    if not user.is_active:
        return user
    user.is_active = False
    user.rejection_reason = body.message
    session.add(user)
    await session.flush()
    await session.refresh(user)
    await _record(
        session,
        admin=admin,
        action="user.suspended",
        user=user,
        body=body,
        confirmation=confirmation,
        details={"notified": body.message is not None},
    )
    if body.message is not None:
        from app.logic.notifications.triggers import dispatch_user_suspended

        background_tasks.add_task(
            dispatch_user_suspended, user_id=user.id, reason=body.message
        )
    return user


async def reinstate(
    session: AsyncSession,
    *,
    admin: User,
    session_id: uuid.UUID | None,
    user_id: uuid.UUID,
    body: AdminCriticalConfirm,
    background_tasks: BackgroundTasks,
) -> User:
    """Lift a suspension and its message. Critical; flushes. An account that
    is not suspended stays as it is, and nothing is written."""
    user = await managed_user(session, user_id)
    confirmation = await reauth.require_recent_reauth(
        session, admin=admin, session_id=session_id, password=body.password
    )
    if user.is_active:
        return user
    user.is_active = True
    user.rejection_reason = None
    session.add(user)
    await session.flush()
    await session.refresh(user)
    await _record(
        session,
        admin=admin,
        action="user.reinstated",
        user=user,
        body=body,
        confirmation=confirmation,
    )
    from app.logic.notifications.triggers import dispatch_user_reinstated

    background_tasks.add_task(dispatch_user_reinstated, user_id=user.id)
    return user


async def set_platform_admin(
    session: AsyncSession,
    *,
    admin: User,
    session_id: uuid.UUID | None,
    user_id: uuid.UUID,
    body: AdminSetPlatformAdmin,
) -> User:
    """Grant or revoke the platform role. Critical; flushes. Asking for what
    already holds changes nothing and writes nothing.

    Revoking one's own role is refused (``refuse_self``), so the last
    superadmin cannot lock the platform out this way.
    """
    user = await managed_user(session, user_id)
    if not body.is_admin:
        refuse_self(admin, user)
    confirmation = await reauth.require_recent_reauth(
        session, admin=admin, session_id=session_id, password=body.password
    )
    if user.is_admin == body.is_admin:
        return user
    roles = [r for r in user.roles if r != ADMIN_ROLE]
    if body.is_admin:
        roles.append(ADMIN_ROLE)
    # A new list, so the change is seen on the JSON column.
    user.roles = roles
    session.add(user)
    await session.flush()
    await session.refresh(user)
    await _record(
        session,
        admin=admin,
        action="user.admin_granted" if body.is_admin else "user.admin_revoked",
        user=user,
        body=body,
        confirmation=confirmation,
    )
    return user


async def _hand_over(
    session: AsyncSession, *, source: User, target: User
) -> OwnershipTransferResult:
    """Reassign every event and task ``source`` created to ``target``.

    The source account survives but has left every one of those events (its
    owner row moved to the target), so what hung off that membership goes, as
    when anyone leaves: team rows, being in charge of a task, and the bookings
    on shifts still to come (which would otherwise go on earning hours and
    vouchers). Otherwise re-inviting the person would quietly restore the
    first two.
    """
    events_transferred, owned_event_ids = await crud_event.reassign_owner(
        session, from_user_id=source.id, to_user_id=target.id
    )
    zones = await crud_event.zones_by_id(session, owned_event_ids)
    for event_id in owned_event_ids:
        await crud_team.remove_user_from_event_teams(
            session, user_id=source.id, event_id=event_id
        )
        await crud_task_manager.remove_user_from_event_tasks(
            session, user_id=source.id, event_id=event_id
        )
        await crud_booking.cancel_unfinished_bookings_in_event(
            session,
            user_id=source.id,
            event_id=event_id,
            now=clock.wall_clock_now(zones.get(event_id)),
        )
    tasks_transferred = await crud_task.reassign_owner(
        session, from_user_id=source.id, to_user_id=target.id
    )
    logger.info(
        "Transferred ownership from user %s to user %s (%d events, %d tasks)",
        source.id,
        target.id,
        events_transferred,
        tasks_transferred,
    )
    return OwnershipTransferResult(
        events_transferred=events_transferred,
        tasks_transferred=tasks_transferred,
    )


async def transfer_content(
    session: AsyncSession,
    *,
    admin: User,
    session_id: uuid.UUID | None,
    user_id: uuid.UUID,
    body: AdminTransferContent,
) -> OwnershipTransferResult:
    """Hand everything an account created to another one. Critical; flushes."""
    source = await managed_user(session, user_id)
    target = await get_valid_transfer_target(
        session, source_user_id=source.id, target_user_id=body.to_user_id
    )
    confirmation = await reauth.require_recent_reauth(
        session, admin=admin, session_id=session_id, password=body.password
    )
    result = await _hand_over(session, source=source, target=target)
    await _record(
        session,
        admin=admin,
        action="user.content_transferred",
        user=source,
        body=body,
        confirmation=confirmation,
        details={
            "to_user_id": str(target.id),
            "to_label": labels.person_label(target.name, target.id),
            "events": result.events_transferred,
            "tasks": result.tasks_transferred,
        },
    )
    return result


async def delete_user(
    session: AsyncSession,
    *,
    admin: User,
    session_id: uuid.UUID | None,
    user_id: uuid.UUID,
    body: AdminDeleteUser,
) -> None:
    """Delete an account. Critical; the route commits right after.

    One that still owns events or tasks is refused with ``409
    user.owns_content`` unless ``transfer_to_user_id`` names who takes them
    over, in the same transaction. One's own account is refused
    (``refuse_self``); ``DELETE /users/me`` is the way to delete it.
    """
    user = await managed_user(session, user_id)
    refuse_self(admin, user)
    owned_events = await crud_event.count_owned_by(session, user_id=user.id)
    owned_tasks = await crud_task.count_owned_by(session, user_id=user.id)
    target: User | None = None
    if owned_events or owned_tasks:
        if body.transfer_to_user_id is None:
            raise_problem(
                409,
                code="user.owns_content",
                detail=(
                    f"User still owns {owned_events} event(s) and "
                    f"{owned_tasks} task(s). Provide transfer_to_user_id to "
                    "reassign them before deletion."
                ),
            )
        target = await get_valid_transfer_target(
            session, source_user_id=user.id, target_user_id=body.transfer_to_user_id
        )
    confirmation = await reauth.require_recent_reauth(
        session, admin=admin, session_id=session_id, password=body.password
    )

    transferred_to: uuid.UUID | None = None
    if target is not None:
        await crud_event.reassign_owner(
            session, from_user_id=user.id, to_user_id=target.id
        )
        await crud_task.reassign_owner(
            session, from_user_id=user.id, to_user_id=target.id
        )
        transferred_to = target.id
        logger.info(
            "Reassigned %d event(s) and %d task(s) from user %s to user %s "
            "before deletion",
            owned_events,
            owned_tasks,
            user.id,
            target.id,
        )

    # A no-op today: the tasks this user created were handed over above, or
    # the delete was refused. It stays so that earned vouchers survive if
    # that refusal ever goes.
    await settle_created_tasks(session, user.id)
    # Before the delete, while the name is still there to snapshot; no
    # foreign key ties the row to the user.
    await _record(
        session,
        admin=admin,
        action="user.deleted",
        user=user,
        body=body,
        confirmation=confirmation,
        details={"transferred_to": str(transferred_to) if transferred_to else None},
    )
    await session.delete(user)


async def erase_list_guest(
    session: AsyncSession,
    *,
    admin: User,
    session_id: uuid.UUID | None,
    guest_user_id: uuid.UUID,
    body: AdminCriticalConfirm,
) -> None:
    """Erase one guest's data, as their own "Meine Daten löschen" does. Critical.

    404 ``guest_signup.not_found`` also for a guest that a confirmation
    merged into its address's guest account while this waited for its row:
    the sign-ups are the account's now, and the search finds them there by
    their names.
    """
    # Locked first, as on every path that changes a guest, and only then
    # read: a merge holding the row deletes the user before it lets go. One
    # whose event was deleted has no row left to lock.
    guest = await crud_guest.get_for_update(session, user_id=guest_user_id)
    user = await session.get(User, guest_user_id)
    # A demo's guest does not exist here, as no sandbox row does under
    # ``/admin``: its id must not outlive the demo's purge in the audit log.
    event = await crud_event.get(session, id=guest.event_id) if guest else None
    if (
        user is None
        or not user.is_list_guest
        or (event is not None and event.is_sandbox)
    ):
        raise_problem(404, code="guest_signup.not_found", detail="Guest not found")
    confirmation = await reauth.require_recent_reauth(
        session, admin=admin, session_id=session_id, password=body.password
    )
    await erase_guests(session, user_ids=[guest_user_id], now=clock.utc_now())
    # The guest's id only: a list guest's row never carries a label.
    _ = await audit.record(
        session,
        actor=admin,
        action="list_guest.erased",
        target_type="list_guest",
        target_id=guest_user_id,
        reason=body.reason,
        confirmed_by_password=True,
        details={"reauth": confirmation.method},
    )
