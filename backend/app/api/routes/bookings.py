import datetime as dt
import uuid

from fastapi import APIRouter, BackgroundTasks, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.api.deps import CurrentUser, DBDep
from app.core.errors import raise_problem
from app.crud.booking import booking as crud_booking
from app.crud.booking_reminder import booking_reminder as crud_reminder
from app.crud.event import event as crud_event
from app.crud.help_request import help_request as crud_help_request
from app.crud.shift import shift as crud_shift
from app.crud.task import task as crud_task
from app.logic import clock
from app.logic.booking import book_shift, refuse_if_shift_over
from app.logic.event_scope import get_user_event_scope
from app.logic.notifications.availability_triggers import (
    dispatch_shift_cancelled_late,
    is_late_cancellation,
)
from app.logic.notifications.triggers import (
    dispatch_booking_cancelled_by_user,
)
from app.logic.permissions import (
    require_event_role,
    task_access,
)
from app.models.booking import Booking
from app.models.shift import Shift
from app.models.user import User
from app.schemas.booking import (
    BookingCreate,
    BookingRead,
    BookingReadWithShift,
    BookingUpdate,
    MyBookingsListResponse,
    ShiftSummary,
)

router = APIRouter(prefix="/bookings", tags=["bookings"])


@router.get("/me", response_model=MyBookingsListResponse)
async def list_my_bookings(
    session: DBDep,
    current_user: CurrentUser,
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=200),
    status: str | None = None,
    date_from: dt.date | None = None,
    date_to: dt.date | None = None,
    event_id: uuid.UUID | None = Query(default=None),
    all_events: bool = Query(default=False),
) -> MyBookingsListResponse:
    """List the current user's bookings with joined shift + task data.

    Defaults to scoping by the user's selected event. Pass ``all_events=true``
    to opt out of scoping (e.g. archived-bookings view).
    """
    effective_event_id = event_id
    if effective_event_id is None and not all_events:
        effective_event_id = get_user_event_scope(current_user)

    items = await crud_booking.get_multi_by_user(
        session,
        user_id=current_user.id,
        skip=skip,
        limit=limit,
        status=status,
        with_shift=True,
        date_from=date_from,
        date_to=date_to,
        event_id=effective_event_id,
    )
    total = await crud_booking.count_by_user(
        session,
        user_id=current_user.id,
        status=status,
        date_from=date_from,
        date_to=date_to,
        event_id=effective_event_id,
    )

    enriched: list[BookingReadWithShift] = []
    for b in items:
        bws = BookingReadWithShift.model_validate(b)
        if b.shift is not None:
            slot_summary = ShiftSummary.model_validate(b.shift)
            task = b.shift.task
            slot_summary.task_name = task.name if task else None
            # Loaded with the shift (``with_shift``), so no query per booking.
            slot_summary.event_timezone = (
                task.event.timezone if task and task.event else None
            )
            bws.shift = slot_summary
        enriched.append(bws)

    return MyBookingsListResponse(
        items=enriched,
        total=total,
        skip=skip,
        limit=limit,
    )


@router.get("/me/active-dates", response_model=list[dt.date])
async def my_booking_active_dates(
    session: DBDep,
    current_user: CurrentUser,
    date_from: dt.date = Query(...),
    date_to: dt.date = Query(...),
) -> list[dt.date]:
    """Return distinct shift dates within a range where the user has confirmed bookings."""
    query = (
        select(func.distinct(col(Shift.date)))
        .join(Booking, col(Booking.shift_id) == col(Shift.id))
        .where(
            col(Booking.user_id) == current_user.id,
            col(Booking.status) == "confirmed",
            col(Shift.date) >= date_from,
            col(Shift.date) <= date_to,
        )
        .order_by(col(Shift.date))
    )
    result = await session.execute(query)
    return [row[0] for row in result.all()]


@router.post("/", response_model=BookingRead, status_code=201)
async def create_booking(
    booking_in: BookingCreate,
    session: DBDep,
    current_user: CurrentUser,
    background_tasks: BackgroundTasks,
) -> Booking:
    """Book a duty shift for the current user.

    Only for members of the task's event (403 ``event.forbidden``), only on a
    published task unless the caller can manage it (403
    ``task.not_published``), and never once the shift has ended (409
    ``booking.shift_over``, on every task). Hours and vouchers are derived
    from booked shifts that have ended, so a booking made, or reactivated,
    after the fact would credit work nobody did. On a task that earns
    vouchers, not once the shift has started either (409
    ``booking.shift_started``), unless the caller can manage the task: the
    vouchers are a flat amount per shift, so booking a running shift a minute
    before it ends would pay the whole shift for that minute.

    Bookings of one shift are serialised (``booking_capacity.lock_shifts``):
    of two requests for its last place one gets 409 ``booking.slot_full``,
    and a request sent twice gets 409 ``booking.already_exists`` the second
    time. A shift deleted while the request runs is a 404 ``shift.not_found``.
    """
    shift = await crud_shift.get(
        session, str(booking_in.shift_id), raise_404_error=True
    )
    task = await crud_task.get(session, str(shift.task_id), raise_404_error=True)
    await require_event_role(current_user, session, task.event_id, minimum="member")
    # Only asked when one of the two rules below needs it.
    access = (
        await task_access(current_user, session, task)
        if task.status != "published" or task.vouchers_per_shift > 0
        else None
    )
    if task.status != "published" and access is None:
        raise_problem(403, code="task.not_published", detail="Task is not published")
    zone = await crud_event.zone_of(session, task.event_id)
    return await book_shift(
        session,
        user=current_user,
        shift=shift,
        task=task,
        zone=zone,
        background_tasks=background_tasks,
        notes=booking_in.notes,
        # A help call's shift starts the moment it is asked for, so "voucher
        # shifts only before they start" would leave it to the organisers.
        refuse_started=task.vouchers_per_shift > 0
        and access is None
        and not await crud_help_request.is_help_shift(session, shift_id=shift.id),
    )


@router.get("/{booking_id}", response_model=BookingRead)
async def get_booking(
    booking_id: str,
    session: DBDep,
    current_user: CurrentUser,
) -> Booking:
    db_booking = await crud_booking.get(session, booking_id, raise_404_error=True)
    if not current_user.is_admin and db_booking.user_id != current_user.id:
        raise_problem(
            403, code="booking.forbidden", detail="You can only view your own bookings"
        )
    return db_booking


@router.patch("/{booking_id}", response_model=BookingRead)
async def update_booking(
    booking_id: str,
    booking_in: BookingUpdate,
    session: DBDep,
    current_user: CurrentUser,
    background_tasks: BackgroundTasks,
) -> Booking:
    """Update a booking. Only the owner or admin can modify."""
    db_booking = await crud_booking.get(session, booking_id, raise_404_error=True)
    if not current_user.is_admin and db_booking.user_id != current_user.id:
        raise_problem(
            403,
            code="booking.forbidden",
            detail="You can only modify your own bookings",
        )
    if booking_in.status == "confirmed" and db_booking.status != "confirmed":
        # Re-confirming a cancelled booking here would skip every check
        # booking a shift runs: capacity, overlaps and the team gate.
        # POST /bookings/ reactivates a cancelled row with all of them.
        raise_problem(
            422,
            code="booking.rebook_required",
            detail="Book the shift again to reactivate a cancelled booking",
        )
    cancelling = booking_in.status == "cancelled" and db_booking.status == "confirmed"
    if cancelling:
        await _refuse_if_booked_shift_over(session, db_booking)
    updated = await crud_booking.update(session, db_obj=db_booking, obj_in=booking_in)
    if cancelling:
        # As DELETE does: the reminders of a shift no longer booked must not fire.
        await crud_reminder.cancel_by_booking(session, booking_id=updated.id)
        await _tell_if_late(session, db_booking, current_user, background_tasks)
    return updated


@router.delete("/{booking_id}", response_model=BookingRead)
async def cancel_booking(
    booking_id: str,
    session: DBDep,
    current_user: CurrentUser,
    background_tasks: BackgroundTasks,
) -> Booking:
    """Cancel a booking (soft-cancel by setting status to 'cancelled')."""
    db_booking = await crud_booking.get(session, booking_id, raise_404_error=True)
    if not current_user.is_admin and db_booking.user_id != current_user.id:
        raise_problem(
            403,
            code="booking.forbidden",
            detail="You can only cancel your own bookings",
        )
    was_confirmed = db_booking.status == "confirmed"
    if was_confirmed:
        await _refuse_if_booked_shift_over(session, db_booking)
    result = await crud_booking.update(
        session, db_obj=db_booking, obj_in=BookingUpdate(status="cancelled")
    )

    # Cancel pending reminders
    await crud_reminder.cancel_by_booking(session, booking_id=db_booking.id)
    if was_confirmed:
        await _tell_if_late(session, db_booking, current_user, background_tasks)

    # Dispatch cancellation notification
    if db_booking.shift_id:
        shift = await crud_shift.get(session, str(db_booking.shift_id))
        if shift:
            task = await crud_task.get(session, str(shift.task_id))
            background_tasks.add_task(
                dispatch_booking_cancelled_by_user,
                booking_id=result.id,
                user_id=db_booking.user_id,
                slot_title=shift.title,
                slot_id=shift.id,
                task_id=shift.task_id,
                event_id=task.event_id if task else None,
            )

    return result


@router.delete("/{booking_id}/dismiss", status_code=204)
async def dismiss_booking(
    booking_id: str,
    session: DBDep,
    current_user: CurrentUser,
) -> None:
    """Permanently delete a cancelled booking from the user's list."""
    db_booking = await crud_booking.get(session, booking_id, raise_404_error=True)
    if not current_user.is_admin and db_booking.user_id != current_user.id:
        raise_problem(
            403,
            code="booking.forbidden",
            detail="You can only dismiss your own bookings",
        )
    if db_booking.status != "cancelled":
        raise_problem(
            400,
            code="booking.not_cancelled",
            detail="Only cancelled bookings can be dismissed",
        )
    await session.delete(db_booking)
    await session.commit()


async def _tell_if_late(
    session: AsyncSession,
    booking: Booking,
    actor: User,
    background_tasks: BackgroundTasks,
) -> None:
    """A confirmed booking cancelled less than a day before its shift: the
    people in charge hear it, with how many members would have time
    (``shift.cancelled_late``)."""
    if booking.shift_id is None:
        return
    shift = await crud_shift.get(session, str(booking.shift_id))
    task = await crud_task.get(session, str(shift.task_id)) if shift else None
    if shift is None or task is None or task.status != "published":
        return
    zone = await crud_event.zone_of(session, task.event_id)
    if not is_late_cancellation(
        shift.date, shift.start_time, shift.end_time, clock.wall_clock_now(zone)
    ):
        return
    owner = await session.get(User, booking.user_id)
    background_tasks.add_task(
        dispatch_shift_cancelled_late,
        shift_id=shift.id,
        cancelled_by_id=actor.id,
        owner_id=booking.user_id,
        name=owner.name if owner else None,
    )


async def _refuse_if_booked_shift_over(session: AsyncSession, booking: Booking) -> None:
    """Cancelling a booking on a shift that has ended would take back hours
    and vouchers already earned, and perhaps spent."""
    if booking.shift_id is None:
        return
    shift = await crud_shift.get(session, str(booking.shift_id))
    if shift is not None:
        task = await crud_task.get(session, str(shift.task_id))
        zone = await crud_event.zone_of(session, task.event_id if task else None)
        refuse_if_shift_over(shift, zone)
