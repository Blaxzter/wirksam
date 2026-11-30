"""Notification trigger helpers called from route handlers via BackgroundTasks.

Each function opens its own DB session since BackgroundTasks run after
the request session is closed.
"""

import datetime as dt
import uuid
from functools import partial

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import async_session
from app.core.logger import get_logger
from app.crud.booking import CancelledBooking
from app.logic.notifications.messages import get_message, shift_times
from app.logic.notifications.service import EmailBodyFactory, NotificationService
from app.schemas.notification import NotificationData

logger = get_logger(__name__)


async def dispatch_booking_confirmed(
    *,
    booking_id: uuid.UUID,
    user_id: uuid.UUID,
    slot_title: str,
    slot_date: dt.date | None = None,
    slot_start_time: dt.time | None = None,
    slot_end_time: dt.time | None = None,
    slot_location: str | None = None,
    slot_zone: str | None = None,
    task_name: str | None = None,
    slot_id: uuid.UUID,
    task_id: uuid.UUID,
    event_id: uuid.UUID | None = None,
) -> None:
    """Notify user that their booking was confirmed."""
    try:
        async with async_session() as db:
            svc = NotificationService(db)
            scope_chain = _build_scope_chain(slot_id, task_id, event_id)

            def _factory(lang: str) -> tuple[str, str]:
                return get_message(
                    "booking.confirmed",
                    lang,
                    slot_title=slot_title,
                    task_name=task_name or "",
                    date=slot_date.strftime("%d.%m.%Y") if slot_date else "",
                    **shift_times(slot_start_time, slot_end_time, slot_zone),
                    location=slot_location or "",
                )

            await svc.notify(
                recipient_ids=[user_id],
                type_code="booking.confirmed",
                message_factory=_factory,
                data={
                    "booking_id": str(booking_id),
                    "slot_id": str(slot_id),
                    "task_id": str(task_id),
                },
                scope_chain=scope_chain,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch booking.confirmed notification")


async def dispatch_booking_cobooked(
    *,
    slot_id: uuid.UUID,
    slot_title: str,
    task_id: uuid.UUID,
    event_id: uuid.UUID | None = None,
    new_user_name: str | None,
    existing_user_ids: list[uuid.UUID],
) -> None:
    """Notify existing bookers that someone else also booked their shift."""
    if not existing_user_ids:
        return
    try:
        async with async_session() as db:
            svc = NotificationService(db)
            scope_chain = _build_scope_chain(slot_id, task_id, event_id)
            name = new_user_name or "Someone"
            await svc.notify(
                recipient_ids=existing_user_ids,
                type_code="booking.shift_cobooked",
                message_factory=lambda lang, _name=name: get_message(
                    "booking.shift_cobooked", lang, name=_name, slot_title=slot_title
                ),
                data={
                    "slot_id": str(slot_id),
                    "task_id": str(task_id),
                },
                scope_chain=scope_chain,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch booking.slot_cobooked notification")


async def dispatch_booking_cancelled_by_user(
    *,
    booking_id: uuid.UUID,
    user_id: uuid.UUID,
    slot_title: str,
    slot_id: uuid.UUID,
    task_id: uuid.UUID,
    event_id: uuid.UUID | None = None,
) -> None:
    """Notify user that their booking cancellation was processed."""
    try:
        async with async_session() as db:
            svc = NotificationService(db)
            scope_chain = _build_scope_chain(slot_id, task_id, event_id)
            await svc.notify(
                recipient_ids=[user_id],
                type_code="booking.cancelled_by_user",
                message_factory=lambda lang: get_message(
                    "booking.cancelled_by_user", lang, slot_title=slot_title
                ),
                data={
                    "booking_id": str(booking_id),
                    "slot_id": str(slot_id),
                    "task_id": str(task_id),
                },
                scope_chain=scope_chain,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch booking.cancelled_by_user notification")


def _cancelled_by_admin_message(
    lang: str,
    *,
    bookings: list[CancelledBooking],
    task_name: str,
    reason: str | None,
) -> tuple[str, str]:
    """One person's notice: the shift and its day, or how many when several."""
    if lang == "de":
        task_label = f" in der Aufgabe „{task_name}“"
        detail = f" Grund: {reason}" if reason else ""
    else:
        task_label = f" in the task “{task_name}”"
        detail = f" Reason: {reason}" if reason else ""
    if len(bookings) > 1:
        return get_message(
            "booking.cancelled_by_admin.many",
            lang,
            count=str(len(bookings)),
            task_label=task_label,
            detail=detail,
        )
    return get_message(
        "booking.cancelled_by_admin",
        lang,
        slot_title=bookings[0].shift_title,
        date=bookings[0].shift_date.strftime("%d.%m.%Y"),
        task_label=task_label,
        detail=detail,
    )


async def dispatch_booking_cancelled_by_admin(
    *,
    cancelled: list[CancelledBooking],
    actor_id: uuid.UUID,
    task_id: uuid.UUID,
    task_name: str,
    task_is_open: bool,
    now: dt.datetime,
    event_id: uuid.UUID | None = None,
    reason: str | None = None,
    is_sandbox: bool = False,
) -> None:
    """Tell people their bookings ended because someone removed the shifts.

    Queued wherever an organiser or a person in charge removes shifts: deleting
    a shift, a batch or a task, and regenerating. Each person hears once per
    action however many of their shifts went, and the person who did it not at
    all. A demo tells nobody, and neither does a shift that is already over
    (``now`` is the event's wall clock): tidying up last year's task must not
    write to everyone who worked it.

    The notice opens the task when ``task_is_open``, meaning it still exists and
    the person can read it. Otherwise it opens My Bookings, where the cancelled
    booking is listed with its reason.
    """
    if is_sandbox:
        return
    by_person: dict[uuid.UUID, list[CancelledBooking]] = {}
    for booking in cancelled:
        if booking.user_id != actor_id and booking.shift_ends_at > now:
            by_person.setdefault(booking.user_id, []).append(booking)
    if not by_person:
        return
    try:
        async with async_session() as db:
            svc = NotificationService(db)
            for user_id, bookings in by_person.items():
                data: NotificationData = {
                    "booking_id": str(bookings[0].booking_id),
                    # Every booking the notice is about: a guest's mail names
                    # exactly these (``guest_mail``), since the shifts are gone.
                    "booking_ids": ",".join(str(b.booking_id) for b in bookings),
                }
                if task_is_open:
                    data["task_id"] = str(task_id)
                await svc.notify(
                    recipient_ids=[user_id],
                    type_code="booking.cancelled_by_admin",
                    message_factory=partial(
                        _cancelled_by_admin_message,
                        bookings=bookings,
                        task_name=task_name,
                        reason=reason,
                    ),
                    data=data,
                    scope_chain=_build_scope_chain(None, task_id, event_id),
                )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch booking.cancelled_by_admin notification")


async def dispatch_shift_time_changed(
    *,
    slot_id: uuid.UUID,
    slot_title: str,
    task_id: uuid.UUID,
    event_id: uuid.UUID | None = None,
    booked_user_ids: list[uuid.UUID],
) -> None:
    """Notify bookers that a shift's time was changed."""
    if not booked_user_ids:
        return
    try:
        async with async_session() as db:
            svc = NotificationService(db)
            scope_chain = _build_scope_chain(slot_id, task_id, event_id)
            await svc.notify(
                recipient_ids=booked_user_ids,
                type_code="shift.time_changed",
                message_factory=lambda lang: get_message(
                    "shift.time_changed", lang, slot_title=slot_title
                ),
                data={
                    "slot_id": str(slot_id),
                    "task_id": str(task_id),
                },
                scope_chain=scope_chain,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch shift.time_changed notification")


async def dispatch_task_published(
    *,
    task_id: uuid.UUID,
    task_name: str,
    event_id: uuid.UUID | None = None,
    is_sandbox: bool = False,
) -> None:
    """Notify the active members of the task's event that it was published.

    Deliberately not everyone on the platform, for the same reason as
    ``dispatch_event_published``: with open signup and private events, it would
    put task names in front of strangers. A task without an event has nobody to
    tell.

    ``is_sandbox`` is a hard stop: a demo guest publishing a seeded task, which
    the manager tour walks them through, has no need for an e-mail about it.

    Members whose availability leaves no time for any of its shifts are left
    out (``availability.without_time_for_task``); whoever entered none still
    hears about it.
    """
    if is_sandbox or event_id is None:
        return
    try:
        from sqlalchemy import select
        from sqlmodel import col

        from app.logic.availability import without_time_for_task
        from app.models.event_membership import EventMembership
        from app.models.user import User

        async with async_session() as db:
            result = await db.execute(
                select(col(EventMembership.user_id))
                .join(User, col(User.id) == col(EventMembership.user_id))
                .where(
                    col(EventMembership.event_id) == event_id,
                    col(User.is_active) == True,  # noqa: E712
                )
            )
            busy = await without_time_for_task(db, event_id=event_id, task_id=task_id)
            user_ids = [uid for uid in result.scalars().all() if uid not in busy]

            if user_ids:
                svc = NotificationService(db)
                await svc.notify(
                    recipient_ids=user_ids,
                    type_code="task.published",
                    message_factory=lambda lang: get_message(
                        "task.published", lang, task_name=task_name
                    ),
                    data={"task_id": str(task_id)},
                    scope_chain=[("task", task_id), ("event", event_id)],
                )
                await db.commit()
    except Exception:
        logger.exception("Failed to dispatch task.published notification")


# ── People in charge ──────────────────────────────────────────────


async def dispatch_task_manager_added(
    *, task_id: uuid.UUID, user_ids: list[uuid.UUID], actor_id: uuid.UUID
) -> None:
    """Tell people an organiser has put them in charge of a task.

    Queued by ``POST /tasks/{id}/managers``, ``POST /tasks/with-shifts`` and
    ``POST /tasks/{id}/managers/invite`` when the address is a member's, one
    call per task with everyone it names. Never for someone who names
    themselves (the actor is dropped here as well as at the call sites), on
    clone (``event.cloned`` already tells the new roster, and a notice per task
    would bury it), or when someone accepts an invitation to be in charge
    (they just did it themselves).
    """
    await _dispatch_task_manager_change(
        type_code="task.manager_added",
        task_id=task_id,
        user_ids=user_ids,
        actor_id=actor_id,
    )


async def dispatch_task_manager_removed(
    *, task_id: uuid.UUID, user_id: uuid.UUID, actor_id: uuid.UUID
) -> None:
    """Tell someone an organiser has taken them off a task they ran.

    Queued by ``DELETE /tasks/{id}/managers/{user_id}`` only when the caller
    removes someone else. No notice when a person steps down, leaves or is
    removed from the event (the bigger news), or when the task is deleted or
    moved to another event: there the link would lead nowhere.
    """
    await _dispatch_task_manager_change(
        type_code="task.manager_removed",
        task_id=task_id,
        user_ids=[user_id],
        actor_id=actor_id,
    )


async def _dispatch_task_manager_change(
    *,
    type_code: str,
    task_id: uuid.UUID,
    user_ids: list[uuid.UUID],
    actor_id: uuid.UUID,
) -> None:
    """Shared body of the two people-in-charge notices.

    Recipients are the named people minus the actor, minus suspended accounts
    (as ``dispatch_event_cloned`` does) and minus anyone who is no longer a
    member of the task's event by the time this runs.

    The data opens the task. The removal notice does so only while the task is
    published: a draft or an archived task is closed to someone who is no
    longer in charge of it, so that notice opens the event instead.

    The "you're in charge" notice writes each recipient their own e-mail
    (``in_charge_mail``): a greeting, where and when, who else runs the task.
    """
    candidates = [uid for uid in dict.fromkeys(user_ids) if uid != actor_id]
    if not candidates:
        return
    try:
        from sqlmodel import col, select

        from app.logic.notifications.in_charge_mail import load_in_charge_mail
        from app.models.event_membership import EventMembership
        from app.models.task import Task
        from app.models.user import User

        async with async_session() as db:
            task = await db.get(Task, task_id)
            if task is None or task.event_id is None:
                return
            event_id = task.event_id
            task_name = task.name
            is_published = task.status == "published"

            eligible = set(
                (
                    await db.execute(
                        select(col(User.id))
                        .join(
                            EventMembership,
                            col(EventMembership.user_id) == col(User.id),
                        )
                        .where(
                            col(User.id).in_(candidates),
                            col(User.is_active) == True,  # noqa: E712
                            col(EventMembership.event_id) == event_id,
                        )
                    )
                ).scalars()
            )
            recipients = [uid for uid in candidates if uid in eligible]
            if not recipients:
                return

            actor = await db.get(User, actor_id)
            actor_name = (actor.name or actor.email) if actor else None
            event_name = await _event_name(db, event_id)

            def _factory(lang: str) -> tuple[str, str]:
                return get_message(
                    type_code,
                    lang,
                    actor=actor_name or get_message("someone", lang)[0],
                    task_name=task_name,
                    event_name=event_name,
                )

            data: NotificationData = {"event_id": str(event_id)}
            if type_code == "task.manager_added" or is_published:
                data["task_id"] = str(task_id)

            email_body: EmailBodyFactory | None = None
            if type_code == "task.manager_added":
                mail = await load_in_charge_mail(
                    db, task=task, event_name=event_name, actor=actor_name
                )
                email_body = mail.render

            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=recipients,
                type_code=type_code,
                message_factory=_factory,
                data=data,
                scope_chain=[("task", task_id), ("event", event_id)],
                email_body=email_body,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch %s notification", type_code)


async def dispatch_event_published(
    *,
    event_id: uuid.UUID,
    event_name: str,
) -> None:
    """Notify the event's members that it was published.

    Deliberately not everyone on the platform: with open signup and private
    events, a global announcement would leak event names to strangers and
    spam accounts that have nothing to do with it.
    """
    try:
        from app.crud.event_membership import event_membership as crud_membership

        async with async_session() as db:
            user_ids = await crud_membership.list_user_ids(db, event_id=event_id)

            if user_ids:
                svc = NotificationService(db)
                await svc.notify(
                    recipient_ids=user_ids,
                    type_code="event.published",
                    message_factory=lambda lang: get_message(
                        "event.published",
                        lang,
                        event_name=event_name,
                    ),
                    data={"event_id": str(event_id)},
                    scope_chain=[("event", event_id)],
                )
                await db.commit()
    except Exception:
        logger.exception("Failed to dispatch event.published notification")


async def dispatch_event_cloned(
    *,
    event_id: uuid.UUID,
    note: str | None = None,
    exclude_user_id: uuid.UUID | None = None,
) -> None:
    """Tell the new event's members it was set up from an existing one.

    Scoped to the clone's own roster for the same reason
    ``dispatch_event_published`` is: a platform-wide announcement would leak
    event names to strangers.

    ``exclude_user_id`` is whoever pressed clone: they are the clone's owner
    and therefore on its roster, and mailing someone the announcement they just
    wrote is noise. Suspended accounts are filtered out the way
    ``dispatch_task_published`` does — they cannot open the event they would be
    invited into.
    """
    try:
        from sqlalchemy import select
        from sqlmodel import col

        from app.crud.event_membership import event_membership as crud_membership
        from app.models.user import User

        async with async_session() as db:
            member_ids = await crud_membership.list_user_ids(db, event_id=event_id)
            member_ids = [uid for uid in member_ids if uid != exclude_user_id]
            if not member_ids:
                return

            active = await db.execute(
                select(col(User.id)).where(
                    col(User.id).in_(member_ids),
                    col(User.is_active) == True,  # noqa: E712
                )
            )
            user_ids = list(active.scalars().all())
            if not user_ids:
                return

            event_name = await _event_name(db, event_id)
            clean_note = (note or "").strip()

            def _factory(lang: str) -> tuple[str, str]:
                # The note block is its own locale entry so its label travels
                # with the wording it prefixes, the way ``role.*`` does for
                # ``event.role_changed``. The note itself stays a format
                # *value*, never part of the format string: an admin typing a
                # stray brace must not be able to break — or steer — either
                # template.
                note_block = (
                    get_message("event.cloned.note", lang, note=clean_note)[1]
                    if clean_note
                    else ""
                )
                return get_message(
                    "event.cloned",
                    lang,
                    event_name=event_name,
                    note=note_block,
                )

            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=user_ids,
                type_code="event.cloned",
                message_factory=_factory,
                data={"event_id": str(event_id)},
                scope_chain=[("event", event_id)],
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch event.cloned notification")


async def dispatch_user_reinstated(
    *,
    user_id: uuid.UUID,
) -> None:
    """Notify a user that their suspended account was restored."""
    try:
        async with async_session() as db:
            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=[user_id],
                type_code="user.reinstated",
                message_factory=lambda lang: get_message("user.reinstated", lang),
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch user.reinstated notification")


async def dispatch_user_suspended(
    *,
    user_id: uuid.UUID,
    reason: str | None = None,
) -> None:
    """Notify a user that their account was suspended."""
    try:
        async with async_session() as db:
            svc = NotificationService(db)

            def _factory(lang: str) -> tuple[str, str]:
                if lang == "de":
                    detail = f" Grund: {reason}" if reason else ""
                else:
                    detail = f" Reason: {reason}" if reason else ""
                return get_message("user.suspended", lang, detail=detail)

            await svc.notify(
                recipient_ids=[user_id],
                type_code="user.suspended",
                message_factory=_factory,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch user.suspended notification")


# ── Registration approval ─────────────────────────────────────────


async def dispatch_user_registered(
    *,
    user_id: uuid.UUID,
    user_name: str | None,
    user_email: str | None,
) -> None:
    """Tell the superadmins a new account is waiting in the approval queue."""
    try:
        async with async_session() as db:
            svc = NotificationService(db)
            name = user_name or user_email or "Unknown"
            await svc.notify_admins(
                type_code="user.registered",
                message_factory=lambda lang, _name=name: get_message(
                    "user.registered", lang, name=_name
                ),
                data={"user_id": str(user_id)},
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch user.registered notification")


async def dispatch_user_approved(*, user_id: uuid.UUID) -> None:
    """Tell someone their account was approved and now works."""
    try:
        async with async_session() as db:
            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=[user_id],
                type_code="user.approved",
                message_factory=lambda lang: get_message("user.approved", lang),
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch user.approved notification")


async def dispatch_user_rejected(
    *,
    user_id: uuid.UUID,
    reason: str | None = None,
) -> None:
    """Tell someone their registration was not approved, and why if we know."""
    try:
        async with async_session() as db:
            svc = NotificationService(db)

            def _factory(lang: str) -> tuple[str, str]:
                if lang == "de":
                    detail = f" Grund: {reason}" if reason else ""
                else:
                    detail = f" Reason: {reason}" if reason else ""
                return get_message("user.rejected", lang, detail=detail)

            await svc.notify(
                recipient_ids=[user_id],
                type_code="user.rejected",
                message_factory=_factory,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch user.rejected notification")


# ── Event membership ──────────────────────────────────────────────


async def _event_name(db: AsyncSession, event_id: uuid.UUID) -> str:
    from app.crud.event import event as crud_event

    db_event = await crud_event.get(db, event_id)
    return db_event.name if db_event else "an event"


async def dispatch_event_invitation(
    *,
    invitation_id: uuid.UUID,
) -> None:
    """Send a targeted invitation to its addressee.

    Queued whenever a targeted invitation is created or sent again: from the
    event settings (one or in bulk), and when an organiser invites someone to
    be in charge of a task (``POST /tasks/{id}/managers/invite``, "send
    again", create-with-shifts). Each caller has already stamped
    ``last_sent_at``, which throttles the next one.

    * An address with an account gets the ``event.invitation`` notification,
      so their preferences apply as for any notice. It names the tasks the
      invitation asks them to run (``event.invitation.tasks``), and its data
      carries the token, so the e-mail button and the in-app click open
      ``/invite/{token}``: the event's own page is a 404 to a non-member of a
      private event.
    * An address without one gets the invitation mail directly
      (``logic/invitation_emails.py``), in the inviter's language: there is no
      account to notify, and without the mail the invitation would never
      reach them.

    Nothing for a share link (no addressee), an invitation that is no longer
    open, or one into a demo event (which cannot invite anyway).
    """
    try:
        from app.crud.event import event as crud_event
        from app.crud.event_invitation import event_invitation as crud_invitation
        from app.crud.event_invitation_task import (
            event_invitation_task as crud_links,
        )
        from app.crud.user import user as crud_user
        from app.logic.invitation_emails import (
            load_invited_tasks,
            send_event_invitation_email,
        )
        from app.logic.notifications.messages import quoted_list

        async with async_session() as db:
            invitation = await crud_invitation.get(db, invitation_id=invitation_id)
            if not invitation or not invitation.email:
                return
            if invitation.revoked_at is not None or invitation.accepted_at is not None:
                return
            event = await crud_event.get(db, invitation.event_id)
            if event is None or event.is_sandbox:
                return
            tasks = (
                await crud_links.tasks_for_invitations(
                    db, invitation_ids=[invitation.id]
                )
            ).get(invitation.id, [])
            inviter = (
                await crud_user.get(db, id=invitation.invited_by_id)
                if invitation.invited_by_id
                else None
            )
            inviter_name = (inviter.name or inviter.email) if inviter else None

            invitee = await crud_user.get_by_email(db, email=invitation.email)
            if invitee is None:
                await send_event_invitation_email(
                    email=invitation.email,
                    inviter_name=inviter_name,
                    event=event,
                    tasks=await load_invited_tasks(db, tasks),
                    token=invitation.token,
                    expires_at=invitation.expires_at,
                    language=inviter.preferred_language if inviter else "en",
                )
                return

            event_name = event.name
            task_names = [t.name for t in tasks]

            def _factory(lang: str) -> tuple[str, str]:
                if task_names:
                    return get_message(
                        "event.invitation.tasks",
                        lang,
                        inviter=inviter_name or get_message("someone", lang)[0],
                        event_name=event_name,
                        tasks=quoted_list(task_names, lang),
                    )
                return get_message("event.invitation", lang, event_name=event_name)

            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=[invitee.id],
                type_code="event.invitation",
                message_factory=_factory,
                data={
                    "event_id": str(invitation.event_id),
                    "token": invitation.token,
                },
                scope_chain=[("event", invitation.event_id)],
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch event.invitation notification")


async def dispatch_event_invitation_accepted(
    *,
    event_id: uuid.UUID,
    user_id: uuid.UUID,
    task_ids: list[uuid.UUID] | None = None,
    joined: bool = True,
) -> None:
    """Tell the event's admins that an invitee joined or took on tasks.

    ``task_ids`` are the tasks accepting put them in charge of; the notice
    names them (``event.invitation_accepted.tasks``). ``joined`` is false for
    someone who was a member already, who only took on those tasks
    (``event.invitation_accepted.member``).
    """
    try:
        from sqlmodel import col, select

        from app.crud.event_membership import event_membership as crud_membership
        from app.crud.user import user as crud_user
        from app.logic.notifications.messages import quoted_list
        from app.models.task import Task

        async with async_session() as db:
            admins = await crud_membership.list_user_ids(
                db, event_id=event_id, minimum_role="admin"
            )
            recipients = [a for a in admins if a != user_id]
            if not recipients:
                return

            joiner = await crud_user.get(db, id=user_id)
            joiner_name = (
                (joiner.name or joiner.email or "Someone") if joiner else "Someone"
            )
            name = await _event_name(db, event_id)
            task_names: list[str] = []
            if task_ids:
                task_names = list(
                    (
                        await db.execute(
                            select(col(Task.name))
                            .where(col(Task.id).in_(task_ids))
                            .order_by(col(Task.name))
                        )
                    ).scalars()
                )

            def _factory(lang: str) -> tuple[str, str]:
                if task_names:
                    return get_message(
                        "event.invitation_accepted.tasks"
                        if joined
                        else "event.invitation_accepted.member",
                        lang,
                        name=joiner_name,
                        event_name=name,
                        tasks=quoted_list(task_names, lang),
                    )
                return get_message(
                    "event.invitation_accepted",
                    lang,
                    name=joiner_name,
                    event_name=name,
                )

            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=recipients,
                type_code="event.invitation_accepted",
                message_factory=_factory,
                data={"event_id": str(event_id), "user_id": str(user_id)},
                scope_chain=[("event", event_id)],
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch event.invitation_accepted notification")


async def dispatch_event_join_requested(
    *,
    event_id: uuid.UUID,
    user_id: uuid.UUID,
) -> None:
    """Tell the event's admins that someone asked to join."""
    try:
        from app.crud.event_membership import event_membership as crud_membership
        from app.crud.user import user as crud_user

        async with async_session() as db:
            recipients = await crud_membership.list_user_ids(
                db, event_id=event_id, minimum_role="admin"
            )
            if not recipients:
                return

            applicant = await crud_user.get(db, id=user_id)
            applicant_name = (
                (applicant.name or applicant.email or "Someone")
                if applicant
                else "Someone"
            )
            name = await _event_name(db, event_id)

            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=recipients,
                type_code="event.join_requested",
                message_factory=lambda lang: get_message(
                    "event.join_requested",
                    lang,
                    name=applicant_name,
                    event_name=name,
                ),
                data={"event_id": str(event_id), "user_id": str(user_id)},
                scope_chain=[("event", event_id)],
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch event.join_requested notification")


async def dispatch_event_join_decided(
    *,
    event_id: uuid.UUID,
    user_id: uuid.UUID,
    approved: bool,
) -> None:
    """Tell an applicant whether they were let in."""
    type_code = "event.join_approved" if approved else "event.join_declined"
    try:
        async with async_session() as db:
            name = await _event_name(db, event_id)
            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=[user_id],
                type_code=type_code,
                message_factory=lambda lang: get_message(
                    type_code, lang, event_name=name
                ),
                data={"event_id": str(event_id)},
                scope_chain=[("event", event_id)],
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch %s notification", type_code)


# ── Event teams ───────────────────────────────────────────────────


async def dispatch_team_join_requested(
    *,
    team_id: uuid.UUID,
    user_id: uuid.UUID,
) -> None:
    """Tell the people who can decide a team request that one is waiting.

    That is the team's approved leads plus the event's owners and admins — the
    same set ``require_team_manager`` lets through, minus the platform
    superadmin, who is not on the hook for every team on the platform (the
    event join request leaves them out for the same reason). Only called for a
    request that actually waits: joining an open team needs nobody's attention.
    """
    try:
        from sqlmodel import col, select

        from app.crud.event_membership import event_membership as crud_membership
        from app.crud.user import user as crud_user
        from app.models.event_team import EventTeam, EventTeamMember

        async with async_session() as db:
            team = await db.get(EventTeam, team_id)
            if team is None:
                return
            leads = (
                await db.execute(
                    select(col(EventTeamMember.user_id)).where(
                        col(EventTeamMember.team_id) == team_id,
                        col(EventTeamMember.status) == "approved",
                        col(EventTeamMember.role) == "lead",
                    )
                )
            ).scalars()
            admins = await crud_membership.list_user_ids(
                db, event_id=team.event_id, minimum_role="admin"
            )
            # dict.fromkeys: one notification each, in a stable order, for a
            # lead who is also an event admin.
            recipients = [r for r in dict.fromkeys([*leads, *admins]) if r != user_id]
            if not recipients:
                return

            applicant = await crud_user.get(db, id=user_id)
            applicant_name = (
                (applicant.name or applicant.email or "Someone")
                if applicant
                else "Someone"
            )
            team_name = team.name
            event_name = await _event_name(db, team.event_id)

            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=recipients,
                type_code="team.join_requested",
                message_factory=lambda lang: get_message(
                    "team.join_requested",
                    lang,
                    name=applicant_name,
                    team_name=team_name,
                    event_name=event_name,
                ),
                data={
                    "event_id": str(team.event_id),
                    "team_id": str(team_id),
                    "user_id": str(user_id),
                },
                scope_chain=[("event", team.event_id)],
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch team.join_requested notification")


async def dispatch_team_join_decided(
    *,
    team_id: uuid.UUID,
    user_id: uuid.UUID,
    approved: bool,
) -> None:
    """Tell someone whether their request to join a team went through."""
    type_code = "team.join_approved" if approved else "team.join_declined"
    try:
        from app.models.event_team import EventTeam

        async with async_session() as db:
            team = await db.get(EventTeam, team_id)
            if team is None:
                return
            team_name = team.name
            event_name = await _event_name(db, team.event_id)
            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=[user_id],
                type_code=type_code,
                message_factory=lambda lang: get_message(
                    type_code, lang, team_name=team_name, event_name=event_name
                ),
                data={"event_id": str(team.event_id), "team_id": str(team_id)},
                scope_chain=[("event", team.event_id)],
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch %s notification", type_code)


async def dispatch_team_member_added(
    *,
    team_id: uuid.UUID,
    user_id: uuid.UUID,
) -> None:
    """Tell someone they were put straight into a team, without having asked.

    Sent as ``team.join_approved``, the same news for the person (they are in
    the team), so one setting decides both. Its wording is its own, because
    there was no request to approve.
    """
    try:
        from app.models.event_team import EventTeam

        async with async_session() as db:
            team = await db.get(EventTeam, team_id)
            if team is None:
                return
            team_name = team.name
            event_name = await _event_name(db, team.event_id)
            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=[user_id],
                type_code="team.join_approved",
                message_factory=lambda lang: get_message(
                    "team.join_approved.added",
                    lang,
                    team_name=team_name,
                    event_name=event_name,
                ),
                data={"event_id": str(team.event_id), "team_id": str(team_id)},
                scope_chain=[("event", team.event_id)],
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch team.join_approved notification")


async def dispatch_event_role_changed(
    *,
    event_id: uuid.UUID,
    user_id: uuid.UUID,
    role: str,
) -> None:
    """Tell a member their role in an event changed."""
    try:
        async with async_session() as db:
            name = await _event_name(db, event_id)
            svc = NotificationService(db)
            await svc.notify(
                recipient_ids=[user_id],
                type_code="event.role_changed",
                message_factory=lambda lang: get_message(
                    "event.role_changed",
                    lang,
                    event_name=name,
                    role=get_message(f"role.{role}", lang)[0],
                ),
                data={"event_id": str(event_id), "role": role},
                scope_chain=[("event", event_id)],
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch event.role_changed notification")


def _build_scope_chain(
    slot_id: uuid.UUID | None = None,
    task_id: uuid.UUID | None = None,
    event_id: uuid.UUID | None = None,
) -> list[tuple[str, uuid.UUID]]:
    """Build a scope chain from most specific to least specific."""
    chain: list[tuple[str, uuid.UUID]] = []
    if slot_id:
        chain.append(("shift", slot_id))
    if task_id:
        chain.append(("task", task_id))
    if event_id:
        chain.append(("event", event_id))
    return chain
