"""Putting one person on one shift, with every check a booking runs.

``POST /bookings/`` books for the caller. Accepting a shift request, being put
on a shift by an organiser (``open_for_assignment``) and saying yes to a help
call book for someone too, and must not skip a check the booking route runs:
membership (held until commit), the team gate, "already over", the capacity
lock, overlaps, and the reminders. :func:`book_shift` is that core; the callers
add what is theirs (who may ask, the "voucher shifts only before they start"
rule, which notice goes out).
"""

import datetime as dt
import uuid
from typing import NoReturn

from fastapi import BackgroundTasks
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import raise_problem
from app.crud.booking import booking as crud_booking
from app.crud.booking_reminder import booking_reminder as crud_reminder
from app.crud.event_membership import event_membership as crud_membership
from app.crud.help_request import help_request as crud_help_request
from app.crud.shift_request import shift_request as crud_shift_request
from app.crud.task import task as crud_task
from app.logic import clock
from app.logic.booking_capacity import lock_shifts
from app.logic.booking_conflicts import find_conflicting_booking
from app.logic.notifications.triggers import (
    dispatch_booking_cobooked,
    dispatch_booking_confirmed,
)
from app.logic.permissions import require_team_for_booking
from app.logic.work_hours import shift_ends_at
from app.models.booking import Booking
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from app.schemas.booking import BookingBase, BookingUpdate, ShiftConflict


def already_booked() -> NoReturn:
    raise_problem(
        409,
        code="booking.already_exists",
        detail="You already have a confirmed booking for this shift",
    )


def refuse_if_shift_over(shift: Shift, zone: str | None) -> None:
    """409 ``booking.shift_over`` once the shift has ended (event wall clock).

    On every task, not only those with vouchers: hours are derived from booked
    shifts that have ended, and so are the vouchers of a booking not settled
    yet, at the task's current ``vouchers_per_shift``. A booking made after the
    fact would credit work nobody did. Organisers fix the past with hour and
    voucher corrections instead.
    """
    if shift_ends_at(shift.date, shift.start_time, shift.end_time) <= (
        clock.wall_clock_now(zone)
    ):
        raise_problem(
            409,
            code="booking.shift_over",
            detail="This shift is already over",
        )


def refuse_if_shift_started(shift: Shift, zone: str | None) -> None:
    """409 ``booking.shift_started`` once the shift has started (event wall clock).

    Only for tasks that earn vouchers, and only for callers who cannot manage
    the task; the route decides both. "Started" is the shift history rule's:
    ``combine(date, start_time or 00:00)``, so a shift without times can be
    booked until its day begins. Otherwise booking it at 23:58 would pay the
    whole shift two minutes later, and shifts without times never clash with
    one another, so every one of them could be taken at once.
    """
    starts = dt.datetime.combine(shift.date, shift.start_time or dt.time())
    if starts <= clock.wall_clock_now(zone):
        raise_problem(
            409,
            code="booking.shift_started",
            detail=(
                "This shift has already started. Shifts that earn vouchers can "
                "only be booked before they start"
            ),
        )


async def lock_membership(
    session: AsyncSession, user: User, event_id: uuid.UUID | None
) -> None:
    """Hold ``user``'s membership row (``FOR KEY SHARE``) until commit.

    Read, not just checked: a leave or removal committing between the
    membership check and the insert would run its clean-up
    (``cancel_unfinished_bookings_in_event``) before this booking exists and
    miss it, leaving a former member on the rota and earning. With the row
    held, the leave's DELETE waits for this transaction and its clean-up then
    sees, and cancels, the booking. A leave that got there first has removed
    the row, so the booking is refused (403 ``event.forbidden``). The
    superadmin needs no row and takes no lock.
    """
    if user.is_admin or event_id is None:
        return
    if not await crud_membership.lock_member_ids(
        session, event_id=event_id, user_ids=[user.id]
    ):
        raise_problem(
            403,
            code="event.forbidden",
            detail="You do not have permission to do this in this event",
        )


def shift_start_datetime(
    slot_date: dt.date, slot_start_time: dt.time | None
) -> dt.datetime:
    """Combine shift date + time into a naive wall-clock datetime."""
    if slot_start_time:
        return dt.datetime.combine(slot_date, slot_start_time)
    return dt.datetime.combine(slot_date, dt.time(0, 0))


async def book_shift(
    session: AsyncSession,
    *,
    user: User,
    shift: Shift,
    task: Task,
    zone: str | None,
    background_tasks: BackgroundTasks,
    notes: str | None = None,
    refuse_started: bool = False,
    notify_confirmed: bool = True,
) -> Booking:
    """Book ``shift`` for ``user`` (who need not be the caller).

    Runs, for ``user``: the membership lock (:func:`lock_membership`), the team
    gate (403 ``booking.team_required``), "already over" (409
    ``booking.shift_over``), with ``refuse_started`` "already started" (409
    ``booking.shift_started``), then, under ``lock_shifts``, 409
    ``booking.already_exists``, 409 ``booking.time_conflict`` and 409
    ``booking.slot_full``. A cancelled booking of the same shift is
    reactivated. A pending request for the shift counts as accepted, and a
    help call behind it as answered with yes. Writes the user's default reminders and sends
    ``booking.confirmed`` (unless ``notify_confirmed`` is off, for a caller that
    sends its own notice) and ``booking.shift_cobooked``.

    The caller has already checked who may make this booking, whether the task
    is published, and whether the voucher "before it starts" rule applies
    (``refuse_started``).
    """
    await lock_membership(session, user, task.event_id)
    await require_team_for_booking(user, session, task)
    refuse_if_shift_over(shift, zone)
    if refuse_started:
        refuse_if_shift_started(shift, zone)

    # Two requests for the last place, or one sent twice, take turns from
    # here, so the second reads what the first committed.
    await lock_shifts(session, [shift.id])
    existing = await crud_booking.get_by_shift_and_user(
        session, shift_id=shift.id, user_id=user.id
    )
    if existing and existing.status == "confirmed":
        already_booked()

    conflict = await find_conflicting_booking(
        session, user_id=user.id, shift=shift, zone=zone
    )
    if conflict is not None:
        conflict_task = await crud_task.get(session, str(conflict.shift.task_id))
        clash = ShiftConflict.model_validate(conflict.shift)
        clash.task_name = conflict_task.name if conflict_task else None
        raise_problem(
            409,
            code="booking.time_conflict",
            detail=f"This shift overlaps your booked shift '{clash.title}'",
            extensions={"conflicting_shift": clash.model_dump(mode="json")},
        )

    confirmed_count = await crud_booking.get_confirmed_count(session, shift_id=shift.id)
    if confirmed_count >= shift.max_bookings:
        raise_problem(
            409, code="booking.slot_full", detail="This duty shift is fully booked"
        )

    # Collect existing confirmed bookers for co-booking notification
    existing_bookings = await crud_booking.get_multi_by_shift(
        session, shift_id=shift.id, status="confirmed"
    )
    existing_user_ids = [b.user_id for b in existing_bookings if b.user_id != user.id]

    # If previously cancelled, reactivate
    if existing and existing.status == "cancelled":
        result = await crud_booking.update(
            session,
            db_obj=existing,
            obj_in=BookingUpdate(status="confirmed", notes=notes),
        )
    else:
        full_booking = BookingBase(shift_id=shift.id, user_id=user.id, notes=notes)
        try:
            async with session.begin_nested():
                result = await crud_booking.create(session, obj_in=full_booking)  # type: ignore[arg-type]
        except IntegrityError as exc:
            # The shift was deleted while this request waited: the foreign key
            # check waits for the delete and fails once it has committed.
            if "bookings_shift_id_fkey" in str(exc.orig):
                raise_problem(404, code="shift.not_found", detail="Shift not found")
            # uq_booking_shift_user: a row for this person and shift written
            # without the shift lock above.
            if "uq_booking_shift_user" in str(exc.orig):
                already_booked()
            raise

    if notify_confirmed:
        background_tasks.add_task(
            dispatch_booking_confirmed,
            booking_id=result.id,
            user_id=user.id,
            slot_title=shift.title,
            slot_date=shift.date,
            slot_start_time=shift.start_time,
            slot_end_time=shift.end_time,
            slot_location=shift.location,
            slot_zone=zone,
            task_name=task.name,
            slot_id=shift.id,
            task_id=shift.task_id,
            event_id=task.event_id,
        )
    if existing_user_ids:
        background_tasks.add_task(
            dispatch_booking_cobooked,
            slot_id=shift.id,
            slot_title=shift.title,
            task_id=shift.task_id,
            event_id=task.event_id,
            new_user_name=user.name,
            existing_user_ids=existing_user_ids,
        )

    # However they got on it, a request for this shift is answered, and a help
    # call behind it counts their yes.
    await crud_shift_request.close_pending(
        session, shift_id=shift.id, user_id=user.id, status="accepted"
    )
    await crud_help_request.mark_accepted(session, shift_id=shift.id, user_id=user.id)

    # The user's default reminders. Replaced rather than added: a reactivated
    # booking still has the rows its cancel left, under the same offsets.
    await crud_reminder.replace_for_booking(
        session,
        booking_id=result.id,
        user_id=user.id,
        shift_id=shift.id,
        entries=user.default_reminder_offsets,
        slot_start=shift_start_datetime(shift.date, shift.start_time),
        zone=zone,
    )

    return result
