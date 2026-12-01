"""Filling a shift with the people who have time for it.

The organiser side (suggestions, asking, putting someone on a shift,
withdrawing a request) is :func:`organiser_shift`'s: the task's people in
charge and the event admins. The member side is answering one's own requests.
Booking always goes through ``logic.booking.book_shift``, so it runs every
check ``POST /bookings/`` runs, for the member.

See docs/plans/2026-11-29-availability-in-use.md, use cases 2-4.
"""

import uuid
from dataclasses import dataclass

from fastapi import BackgroundTasks
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import raise_problem
from app.crud.booking import booking as crud_booking
from app.crud.event_membership import event_membership as crud_membership
from app.crud.shift import shift as crud_shift
from app.crud.shift_request import RequestWithNames
from app.crud.shift_request import shift_request as crud_shift_request
from app.crud.task import task as crud_task
from app.crud.user_availability import user_availability as crud_availability
from app.logic import clock
from app.logic.availability import Candidate, shift_candidates
from app.logic.booking import book_shift, refuse_if_shift_over
from app.logic.notifications.availability_triggers import (
    ShiftNote,
    dispatch_shift_assigned,
    dispatch_shift_assignment_requested,
    dispatch_shift_request_answered,
)
from app.logic.permissions import (
    require_task_manager,
    require_task_visible,
    task_access,
)
from app.logic.work_hours import shift_ends_at
from app.models.booking import Booking
from app.models.event import Event
from app.models.shift import Shift
from app.models.shift_request import ShiftRequest
from app.models.task import Task
from app.models.user import User
from app.schemas.availability_requests import (
    BusyWith,
    MyShiftRequest,
    ShiftCandidate,
    ShiftRequestRead,
    ShiftSummaryForRequest,
)


@dataclass(frozen=True)
class ShiftContext:
    """A shift with its task and event, as every step here needs them."""

    shift: Shift
    task: Task
    event: Event

    def note(self) -> ShiftNote:
        """The shift as a notice states it."""
        return ShiftNote(
            shift_id=self.shift.id,
            task_id=self.task.id,
            event_id=self.event.id,
            title=self.shift.title,
            task_name=self.task.name,
            date=self.shift.date,
            start_time=self.shift.start_time,
            end_time=self.shift.end_time,
            zone=self.event.timezone,
        )


async def load_shift(session: AsyncSession, shift_id: uuid.UUID) -> ShiftContext:
    """The shift, its task and its event; 404 ``shift.not_found`` without one."""
    shift = await crud_shift.get(session, str(shift_id), raise_404_error=True)
    task = await crud_task.get(session, str(shift.task_id), raise_404_error=True)
    event = await session.get(Event, task.event_id) if task.event_id else None
    if event is None:
        raise_problem(404, code="shift.not_found", detail="Shift not found")
    assert event is not None
    return ShiftContext(shift, task, event)


async def organiser_shift(
    user: User, session: AsyncSession, shift_id: uuid.UUID
) -> ShiftContext:
    """The organiser side: the task's people in charge and the event admins.

    :func:`require_task_visible` first, so a sandbox task stays a 404 for
    everybody but its own visitor, the superadmin included.
    """
    ctx = await load_shift(session, shift_id)
    await require_task_visible(user, session, ctx.task)
    await require_task_manager(user, session, ctx.task)
    return ctx


def require_published(task: Task) -> None:
    """A member can only take, or be put on, a shift of a published task."""
    if task.status != "published":
        raise_problem(403, code="task.not_published", detail="Task is not published")


async def require_member(
    session: AsyncSession, event: Event, user_id: uuid.UUID
) -> User:
    """A member of ``event`` (a membership row) with an account to answer with.

    404 ``shift_request.not_member`` for anyone else: list guests, suspended
    accounts, and the superadmin, who passes every role check but is on no
    event's rota unless they joined it.
    """
    user = await session.get(User, user_id)
    if (
        user is None
        or user.is_list_guest
        or not user.is_active
        or await crud_membership.get_role(session, user_id=user.id, event_id=event.id)
        is None
    ):
        raise_problem(
            404,
            code="shift_request.not_member",
            detail="This person is not a member of the event",
        )
    assert user is not None
    return user


# --- Suggestions ------------------------------------------------------------


def _candidate_read(
    c: Candidate,
    *,
    booked: set[uuid.UUID],
    pending: set[uuid.UUID],
    task_names: dict[uuid.UUID, str],
) -> ShiftCandidate:
    busy = c.busy_with
    return ShiftCandidate(
        user_id=c.user.id,
        event_id=c.membership.event_id,
        role=c.membership.role,  # type: ignore[arg-type]
        joined_at=c.membership.created_at,
        name=c.user.name,
        email=c.user.email,
        avatar_etag=c.user.avatar_etag,
        coverage=c.coverage,
        open_for_assignment=c.open_for_assignment,
        busy_with=BusyWith(
            shift_id=busy.shift.id,
            title=busy.shift.title,
            task_name=task_names.get(busy.shift.task_id),
            date=busy.shift.date,
            start_time=busy.shift.start_time,
            end_time=busy.shift.end_time,
        )
        if busy is not None
        else None,
        may_book=c.may_book,
        booked_minutes=c.booked_minutes,
        is_free=c.is_free and c.user.id not in booked,
        is_booked=c.user.id in booked,
        has_pending_request=c.user.id in pending,
        on_site=c.on_site,
    )


async def confirmed_user_ids(
    session: AsyncSession, shift_id: uuid.UUID
) -> set[uuid.UUID]:
    """Who has a confirmed booking on the shift."""
    bookers = await crud_booking.confirmed_bookers(session, slot_ids=[shift_id])
    return {user_id for user_id, _, _ in bookers.get(shift_id, [])}


async def candidates(session: AsyncSession, ctx: ShiftContext) -> list[ShiftCandidate]:
    """The event's members judged against the shift, free ones first."""
    found = await shift_candidates(
        session, event=ctx.event, task=ctx.task, shift=ctx.shift
    )
    task_names = await crud_task.names_by_id(
        session, (c.busy_with.shift.task_id for c in found if c.busy_with)
    )
    booked = await confirmed_user_ids(session, ctx.shift.id)
    pending = await crud_shift_request.pending_user_ids(session, shift_id=ctx.shift.id)
    return [
        _candidate_read(c, booked=booked, pending=pending, task_names=task_names)
        for c in found
    ]


# --- Organiser side -----------------------------------------------------------


def request_read(row: RequestWithNames) -> ShiftRequestRead:
    read = ShiftRequestRead.model_validate(row.request)
    read.user_name = row.user_name
    read.requested_by_name = row.requested_by_name
    return read


async def assign(
    session: AsyncSession,
    *,
    ctx: ShiftContext,
    member: User,
    actor: User,
    background_tasks: BackgroundTasks,
) -> Booking:
    """Put a member who allows it on the shift ("Einteilen").

    403 ``shift_request.not_open_for_assignment`` for anyone else. Every
    booking check runs for the member, except "voucher shifts only before they
    start", which never applies to an organiser. An open request of theirs for
    the shift counts as accepted (``book_shift``). The member hears
    ``shift.assigned``.
    """
    require_published(ctx.task)
    availability = await crud_availability.get_by_user_and_group(
        session, user_id=member.id, event_id=ctx.event.id
    )
    if availability is None or not availability.open_for_assignment:
        raise_problem(
            403,
            code="shift_request.not_open_for_assignment",
            detail=(
                "This person has not said organisers may put them on shifts. "
                "Send them a request instead"
            ),
        )
    booking = await book_shift(
        session,
        user=member,
        shift=ctx.shift,
        task=ctx.task,
        zone=ctx.event.timezone,
        background_tasks=background_tasks,
        notify_confirmed=False,
    )
    background_tasks.add_task(
        dispatch_shift_assigned,
        booking_id=booking.id,
        user_id=member.id,
        requester_name=actor.name,
        shift=ctx.note(),
    )
    return booking


async def ask(
    session: AsyncSession,
    *,
    ctx: ShiftContext,
    member: User,
    actor: User,
    message: str | None,
    background_tasks: BackgroundTasks,
) -> ShiftRequestRead:
    """Ask a member to take the shift ("Anfragen").

    409 ``booking.shift_over`` for a shift that has ended, 409
    ``booking.already_exists`` when they are on it already, 409
    ``shift_request.already_pending`` when they were asked and have not
    answered. The member hears ``shift.assignment_requested``.
    """
    require_published(ctx.task)
    refuse_if_shift_over(ctx.shift, ctx.event.timezone)
    existing = await crud_booking.get_by_shift_and_user(
        session, shift_id=ctx.shift.id, user_id=member.id
    )
    if existing is not None and existing.status == "confirmed":
        raise_problem(
            409,
            code="booking.already_exists",
            detail="This person is already on this shift",
        )
    row = await crud_shift_request.create_pending(
        session,
        shift_id=ctx.shift.id,
        user_id=member.id,
        requested_by_id=actor.id,
        message=(message or "").strip() or None,
    )
    if row is None:
        raise_problem(
            409,
            code="shift_request.already_pending",
            detail="This person has already been asked for this shift",
        )
    assert row is not None
    background_tasks.add_task(
        dispatch_shift_assignment_requested,
        shift_request_id=row.id,
        user_id=member.id,
        requester_name=actor.name,
        message=row.message,
        shift=ctx.note(),
    )
    return request_read(RequestWithNames(row, member.name, actor.name))


def _refuse_answered(row: ShiftRequest) -> None:
    if row.status != "pending":
        raise_problem(
            409,
            code="shift_request.answered",
            detail="This request has already been answered or withdrawn",
        )


async def withdraw(session: AsyncSession, *, user: User, request_id: uuid.UUID) -> None:
    """Withdraw an unanswered request: the task's organisers only."""
    # Locked before the check, as an answer is: a yes given at the same
    # moment must not be overwritten with "withdrawn".
    row = await crud_shift_request.get(session, request_id, for_update=True)
    if row is None:
        raise_problem(
            404, code="shift_request.not_found", detail="Shift request not found"
        )
    assert row is not None
    await organiser_shift(user, session, row.shift_id)
    _refuse_answered(row)
    await crud_shift_request.answer(session, row, "withdrawn")


# --- The member's side ----------------------------------------------------------


async def pending_for(session: AsyncSession, user: User) -> list[MyShiftRequest]:
    """The user's unanswered requests, soonest shift first.

    A shift that has ended drops out, and so does one of a task that is no
    longer published, or of an event the user has left.
    """
    out: list[MyShiftRequest] = []
    for p in await crud_shift_request.pending_for_user(session, user_id=user.id):
        shift, task, event = p.shift, p.task, p.event
        if shift_ends_at(shift.date, shift.start_time, shift.end_time) <= (
            clock.wall_clock_now(event.timezone)
        ):
            continue
        if (
            await crud_membership.get_role(session, user_id=user.id, event_id=event.id)
            is None
        ):
            continue
        confirmed = await crud_booking.get_confirmed_count(session, shift_id=shift.id)
        out.append(
            MyShiftRequest(
                id=p.request.id,
                message=p.request.message,
                created_at=p.request.created_at,
                requested_by_name=p.requested_by_name,
                shift=ShiftSummaryForRequest(
                    shift_id=shift.id,
                    title=shift.title,
                    date=shift.date,
                    start_time=shift.start_time,
                    end_time=shift.end_time,
                    location=shift.location,
                    task_id=task.id,
                    task_name=task.name,
                    event_id=event.id,
                    event_name=event.name,
                    event_timezone=event.timezone,
                    open_places=max(0, shift.max_bookings - confirmed),
                    vouchers_per_shift=task.vouchers_per_shift,
                ),
            )
        )
    return out


async def _my_pending(
    session: AsyncSession, request_id: uuid.UUID, user: User
) -> ShiftRequest:
    """The caller's own request, locked; 404 for anyone else's, 409
    ``shift_request.answered`` once it is no longer pending."""
    row = await crud_shift_request.get(session, request_id, for_update=True)
    if row is None or row.user_id != user.id:
        raise_problem(
            404, code="shift_request.not_found", detail="Shift request not found"
        )
    assert row is not None
    _refuse_answered(row)
    return row


async def accept(
    session: AsyncSession,
    *,
    user: User,
    request_id: uuid.UUID,
    background_tasks: BackgroundTasks,
) -> Booking:
    """Take the shift: books it, with every check ``POST /bookings/`` runs."""
    row = await _my_pending(session, request_id, user)
    ctx = await load_shift(session, row.shift_id)
    require_published(ctx.task)
    access = (
        await task_access(user, session, ctx.task)
        if ctx.task.vouchers_per_shift > 0
        else None
    )
    booking = await book_shift(
        session,
        user=user,
        shift=ctx.shift,
        task=ctx.task,
        zone=ctx.event.timezone,
        background_tasks=background_tasks,
        refuse_started=ctx.task.vouchers_per_shift > 0 and access is None,
    )
    await crud_shift_request.answer(session, row, "accepted")
    background_tasks.add_task(
        dispatch_shift_request_answered,
        requested_by_id=row.requested_by_id,
        name=user.name,
        accepted=True,
        shift=ctx.note(),
    )
    return booking


async def decline(
    session: AsyncSession,
    *,
    user: User,
    request_id: uuid.UUID,
    background_tasks: BackgroundTasks,
) -> None:
    row = await _my_pending(session, request_id, user)
    ctx = await load_shift(session, row.shift_id)
    await crud_shift_request.answer(session, row, "declined")
    background_tasks.add_task(
        dispatch_shift_request_answered,
        requested_by_id=row.requested_by_id,
        name=user.name,
        accepted=False,
        shift=ctx.note(),
    )
