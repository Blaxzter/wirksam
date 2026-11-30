"""Help calls from a task ("Hilfe anfordern").

A stand is overwhelmed: someone there asks for N people for the next M
minutes. The call is an ordinary shift on the task, from now, with
``max_bookings = N`` (so hours, vouchers, reminders, the roster and the
capacity lock all work as for any shift), plus a ``help_requests`` row and one
``help_request_recipients`` row per member it went to.

It goes to the members who are free then (``logic.availability``): available
by what they entered or on site, not on another shift, allowed by the task's
team. Those who entered nothing only when the caller asks for that. At most
:data:`RECIPIENT_LIMIT`, in ``event_candidates``' order. Who may send one is
``permissions.require_help_requester``.

A call has no sweep. Its state is read off its shift: ``closed`` once the shift
has ended, ``filled`` while it is fully booked, ``open`` otherwise;
``cancelled`` is the one state stored, when someone ended it early.
"""

import datetime as dt
import uuid
from dataclasses import dataclass

from fastapi import BackgroundTasks
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import raise_problem
from app.crud.booking import booking as crud_booking
from app.crud.event_membership import event_membership as crud_membership
from app.crud.help_request import help_request as crud_help_request
from app.crud.shared_list import shared_list as crud_shared_list
from app.crud.task import task as crud_task
from app.logic import clock
from app.logic.availability import Candidate, event_candidates
from app.logic.booking import book_shift
from app.logic.booking_capacity import lock_shifts
from app.logic.notifications.availability_triggers import (
    ShiftNote,
    dispatch_help_accepted,
    dispatch_help_requested,
)
from app.logic.permissions import (
    help_call_refusal,
    require_help_requester,
    require_task_visible,
    task_access,
)
from app.logic.work_hours import shift_ends_at
from app.models.booking import Booking
from app.models.event import Event
from app.models.help_request import HelpRequest, HelpRequestRecipient
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from app.schemas.availability_requests import (
    HelpRequestCreate,
    HelpRequestRead,
    TaskHelpRequests,
)

#: A call goes to at most this many members.
RECIPIENT_LIMIT = 50

#: A call starts at "now" rounded down to this many minutes.
START_STEP_MINUTES = 5

#: How long an ended call stays on the task's list.
RECENT_HOURS = 12

#: The help shift's title, in the caller's language.
_SHIFT_TITLE = {"de": "Verstärkung", "en": "Extra help"}


# --- Pure rules -----------------------------------------------------------------


def help_window(now: dt.datetime, minutes: int) -> tuple[dt.datetime, dt.datetime]:
    """From ``now`` rounded down to :data:`START_STEP_MINUTES`, for ``minutes``."""
    start = now.replace(
        minute=now.minute - now.minute % START_STEP_MINUTES, second=0, microsecond=0
    )
    return start, start + dt.timedelta(minutes=minutes)


def shift_title(language: str | None) -> str:
    return _SHIFT_TITLE.get(language or "", _SHIFT_TITLE["en"])


def make_shift(
    task: Task, start: dt.datetime, end: dt.datetime, needed: int, language: str | None
) -> Shift:
    """The shift a call adds. An end past midnight is the shift convention's
    "end before start"; a call is at most 8 hours long."""
    return Shift(
        task_id=task.id,
        title=shift_title(language),
        date=start.date(),
        start_time=start.time(),
        end_time=end.time(),
        location=task.location,
        location_id=task.location_id,
        category=task.category,
        max_bookings=needed,
    )


def is_over(shift: Shift, now: dt.datetime) -> bool:
    return shift_ends_at(shift.date, shift.start_time, shift.end_time) <= now


def recipients(
    candidates: list[Candidate],
    *,
    include_unregistered: bool,
    exclude: uuid.UUID,
) -> list[Candidate]:
    """Who a call goes to: free members (and, if asked, those who entered no
    availability but are not busy and may book), at most :data:`RECIPIENT_LIMIT`,
    in :func:`event_candidates`' order. Never the caller."""
    chosen: list[Candidate] = []
    for c in candidates:
        if c.user.id == exclude:
            continue
        free_unregistered = (
            include_unregistered
            and c.coverage == "unknown"
            and c.busy_with is None
            and c.may_book
        )
        if c.is_free or free_unregistered:
            chosen.append(c)
    return chosen[:RECIPIENT_LIMIT]


@dataclass(frozen=True)
class CallState:
    state: str
    confirmed: int


async def state_of(
    session: AsyncSession, call: HelpRequest, shift: Shift, now: dt.datetime
) -> CallState:
    """The call's state at ``now`` (event wall clock), and its confirmed bookings."""
    confirmed = await crud_booking.get_confirmed_count(session, shift_id=shift.id)
    if call.status == "cancelled":
        return CallState("cancelled", confirmed)
    if is_over(shift, now):
        return CallState("closed", confirmed)
    if confirmed >= call.needed:
        return CallState("filled", confirmed)
    return CallState("open", confirmed)


async def running_call(
    session: AsyncSession, task_id: uuid.UUID, now: dt.datetime
) -> HelpRequest | None:
    """The task's call that has not ended or been cancelled, if any."""
    for call, shift in await crud_help_request.open_with_shifts(
        session, task_id=task_id
    ):
        if not is_over(shift, now):
            return call
    return None


# --- Reading ----------------------------------------------------------------------


@dataclass(frozen=True)
class CallContext:
    call: HelpRequest
    shift: Shift
    task: Task
    event: Event

    def note(self) -> ShiftNote:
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

    def now(self) -> dt.datetime:
        return clock.wall_clock_now(self.event.timezone)


async def task_and_event(
    session: AsyncSession, user: User, task: Task
) -> tuple[Task, Event]:
    """The task's read gate, and its event; 404 for a task without one."""
    await require_task_visible(user, session, task)
    event = await session.get(Event, task.event_id) if task.event_id else None
    if event is None:
        raise_problem(404, code="task.not_found", detail="Task not found")
    assert event is not None
    return task, event


async def call_read(
    session: AsyncSession,
    ctx: CallContext,
    *,
    user: User,
    counts: dict[str | None, int] | None = None,
    my_response: str | None = None,
    is_recipient: bool = False,
) -> HelpRequestRead:
    """The call as the API shows it to ``user``."""
    call, shift = ctx.call, ctx.shift
    state = await state_of(session, call, shift, ctx.now())
    if counts is None:
        counts = (await crud_help_request.answer_counts(session, [call.id])).get(
            call.id, {}
        )
    requester = await session.get(User, call.requested_by_id)
    bookers = await crud_booking.confirmed_bookers(session, slot_ids=[shift.id])
    can_cancel = state.state in ("open", "filled") and (
        call.requested_by_id == user.id
        or await task_access(user, session, ctx.task) is not None
    )
    return HelpRequestRead(
        id=call.id,
        event_id=call.event_id,
        task_id=call.task_id,
        task_name=ctx.task.name,
        shift_id=shift.id,
        requested_by_id=call.requested_by_id,
        requested_by_name=requester.name if requester else None,
        needed=call.needed,
        message=call.message,
        include_unregistered=call.include_unregistered,
        state=state.state,  # type: ignore[arg-type]
        date=shift.date,
        start_time=shift.start_time,
        end_time=shift.end_time,
        location=shift.location,
        created_at=call.created_at,
        recipient_count=sum(counts.values()),
        accepted_count=counts.get("accepted", 0),
        declined_count=counts.get("declined", 0),
        confirmed_count=state.confirmed,
        helper_names=[name for _, name, _ in bookers.get(shift.id, []) if name],
        my_response=my_response,  # type: ignore[arg-type]
        is_recipient=is_recipient,
        can_cancel=can_cancel,
    )


async def task_overview(
    session: AsyncSession, *, user: User, task: Task
) -> TaskHelpRequests:
    """The task's calls that are running or ended in the last
    :data:`RECENT_HOURS` hours, newest first, and whether the user may send one.

    The task's organisers see all of them; anyone else only those they sent or
    received.
    """
    task, event = await task_and_event(session, user, task)
    now = clock.wall_clock_now(event.timezone)
    manages = await task_access(user, session, task) is not None
    since = clock.utc_now() - dt.timedelta(hours=RECENT_HOURS)
    rows = await crud_help_request.list_for_task(session, task_id=task.id)
    call_ids = [c.id for c, _ in rows]
    mine = await crud_help_request.responses_of(
        session, user_id=user.id, call_ids=call_ids
    )
    counts = await crud_help_request.answer_counts(session, call_ids)

    items: list[HelpRequestRead] = []
    for call, shift in rows:
        recent = not is_over(shift, now) or call.created_at >= since
        visible = manages or call.requested_by_id == user.id or call.id in mine
        if recent and visible:
            items.append(
                await call_read(
                    session,
                    CallContext(call, shift, task, event),
                    user=user,
                    counts=counts.get(call.id, {}),
                    my_response=mine.get(call.id),
                    is_recipient=call.id in mine,
                )
            )

    blocked: str | None = await help_call_refusal(
        user, session, task, event=event, now=now
    )
    if blocked is None and task.status != "published":
        blocked = "task.not_published"
    if blocked is None and await running_call(session, task.id, now):
        blocked = "help.already_open"
    return TaskHelpRequests(
        items=items, can_send=blocked is None, blocked_reason=blocked
    )


async def for_user(session: AsyncSession, user: User) -> list[HelpRequestRead]:
    """Calls that went to the user and are still running, newest first: the
    unanswered ones to answer, the accepted ones as "you are on your way".
    Not on unpublished tasks, nor in events the user has left."""
    out: list[HelpRequestRead] = []
    for row in await crud_help_request.open_for_user(session, user_id=user.id):
        ctx = CallContext(row.call, row.shift, row.task, row.event)
        if is_over(row.shift, ctx.now()) or row.recipient.response == "declined":
            continue
        # As for shift requests: not on a task that is no longer published,
        # nor in an event the user has left.
        if row.task.status != "published" or (
            await crud_membership.get_role(
                session, user_id=user.id, event_id=row.event.id
            )
            is None
        ):
            continue
        out.append(
            await call_read(
                session,
                ctx,
                user=user,
                my_response=row.recipient.response,
                is_recipient=True,
            )
        )
    return out


# --- Sending ----------------------------------------------------------------------


async def send(
    session: AsyncSession,
    *,
    user: User,
    task_id: uuid.UUID,
    body: HelpRequestCreate,
    background_tasks: BackgroundTasks,
) -> HelpRequestRead:
    """Send a help call from a task: N people, from now, for M minutes.

    403 ``help.disabled`` / ``help.not_allowed``, 403 ``task.not_published``,
    409 ``help.already_open`` while the task has a call running. The task is
    locked first, so two calls sent at once from the same stand make one.
    """
    task = await crud_task.get_for_update(session, task_id)
    if task is None:
        raise_problem(404, code="task.not_found", detail="Task not found")
    assert task is not None
    task, event = await task_and_event(session, user, task)
    now = clock.wall_clock_now(event.timezone)
    await require_help_requester(user, session, task, event=event, now=now)
    if task.status != "published":
        raise_problem(403, code="task.not_published", detail="Task is not published")
    if await running_call(session, task.id, now) is not None:
        raise_problem(
            409,
            code="help.already_open",
            detail="This task already has a help call running",
        )

    start, end = help_window(now, body.minutes)
    shift = make_shift(task, start, end, body.needed, user.preferred_language)
    session.add(shift)
    await session.flush()
    # A help call is for the event's members, not for a public sign-up link
    # that happens to list this task.
    await crud_shared_list.exclude_shift_on_task_lists(
        session, task_id=task.id, shift_id=shift.id
    )
    call = HelpRequest(
        event_id=event.id,
        task_id=task.id,
        shift_id=shift.id,
        requested_by_id=user.id,
        needed=body.needed,
        message=(body.message or "").strip() or None,
        include_unregistered=body.include_unregistered,
    )
    session.add(call)
    await session.flush()

    candidates = await event_candidates(
        session, event=event, interval=(start, end), task=task, shift_id=shift.id
    )
    chosen = recipients(
        candidates, include_unregistered=body.include_unregistered, exclude=user.id
    )
    await crud_help_request.add_recipients(
        session, call_id=call.id, user_ids=[c.user.id for c in chosen]
    )
    ctx = CallContext(call, shift, task, event)
    background_tasks.add_task(
        dispatch_help_requested,
        help_request_id=call.id,
        recipient_ids=[c.user.id for c in chosen],
        requester_name=user.name,
        needed=call.needed,
        message=call.message,
        shift=ctx.note(),
        unregistered_ids=frozenset(
            c.user.id for c in chosen if c.coverage == "unknown"
        ),
    )
    return await call_read(
        session, ctx, user=user, counts={None: len(chosen)} if chosen else {}
    )


# --- Answering and ending --------------------------------------------------------


async def _load(session: AsyncSession, call: HelpRequest) -> CallContext:
    shift = await session.get(Shift, call.shift_id)
    task = await session.get(Task, call.task_id)
    event = await session.get(Event, call.event_id)
    if shift is None or task is None or event is None:
        raise_problem(404, code="help.not_found", detail="Help call not found")
    assert shift is not None and task is not None and event is not None
    return CallContext(call, shift, task, event)


def _refuse_unless_running(state: str) -> None:
    if state in ("closed", "cancelled"):
        raise_problem(409, code="help.closed", detail="This help call is over")


async def _my_call(
    session: AsyncSession, call_id: uuid.UUID, user: User
) -> tuple[CallContext, HelpRequestRecipient]:
    """A call that went to ``user``, locked, with their recipient row; 404
    ``help.not_found`` otherwise."""
    call = await crud_help_request.get(session, call_id, for_update=True)
    recipient = await crud_help_request.recipient(
        session, call_id=call_id, user_id=user.id
    )
    if call is None or recipient is None:
        raise_problem(404, code="help.not_found", detail="Help call not found")
    assert call is not None and recipient is not None
    return await _load(session, call), recipient


async def accept(
    session: AsyncSession,
    *,
    user: User,
    call_id: uuid.UUID,
    background_tasks: BackgroundTasks,
) -> Booking:
    """Say yes: books the call's shift for the user.

    409 ``help.closed`` once it has ended or was cancelled, 409 ``help.filled``
    when enough people said yes, and every check of a booking (overlaps, the
    team, …). Not "voucher shifts only before they start": a help shift starts
    the moment it is asked for. ``book_shift`` records the yes; the caller
    hears ``help.accepted``.
    """
    ctx, _ = await _my_call(session, call_id, user)
    # On the shift already, booked from the task: the yes is recorded, and that
    # booking is the answer.
    mine = await crud_booking.get_by_shift_and_user(
        session, shift_id=ctx.shift.id, user_id=user.id
    )
    if mine is not None and mine.status == "confirmed":
        await crud_help_request.mark_accepted(
            session, shift_id=ctx.shift.id, user_id=user.id
        )
        return mine
    state = await state_of(session, ctx.call, ctx.shift, ctx.now())
    _refuse_unless_running(state.state)
    if state.state == "filled":
        raise_problem(
            409, code="help.filled", detail="Enough people are already on their way"
        )
    booking = await book_shift(
        session,
        user=user,
        shift=ctx.shift,
        task=ctx.task,
        zone=ctx.event.timezone,
        background_tasks=background_tasks,
        notify_confirmed=False,
    )
    background_tasks.add_task(
        dispatch_help_accepted,
        requested_by_id=ctx.call.requested_by_id,
        name=user.name,
        confirmed=state.confirmed + 1,
        needed=ctx.call.needed,
        shift=ctx.note(),
    )
    return booking


async def decline(session: AsyncSession, *, user: User, call_id: uuid.UUID) -> None:
    """Say no. Only recorded; a yes given earlier stays a booking, to be
    cancelled like any other."""
    ctx, recipient = await _my_call(session, call_id, user)
    state = await state_of(session, ctx.call, ctx.shift, ctx.now())
    _refuse_unless_running(state.state)
    if recipient.response is None:
        recipient.response = "declined"
        recipient.responded_at = clock.utc_now()
        await session.flush()


async def cancel(session: AsyncSession, *, user: User, call_id: uuid.UUID) -> None:
    """End a call early: whoever sent it, the task's people in charge, the
    event admins.

    Nobody booked: the call's shift goes, and the call with it. Otherwise the
    shift shrinks to the people on it, who keep their bookings.
    """
    call = await crud_help_request.get(session, call_id, for_update=True)
    if call is None:
        raise_problem(404, code="help.not_found", detail="Help call not found")
    assert call is not None
    ctx = await _load(session, call)
    await task_and_event(session, user, ctx.task)
    if (
        call.requested_by_id != user.id
        and await task_access(user, session, ctx.task) is None
    ):
        raise_problem(
            403,
            code="help.not_allowed",
            detail="Only whoever sent the call and the task's organisers can end it",
        )
    # Under the lock bookings of the shift take: a booking landing between
    # the count and the delete would be left without its shift.
    await lock_shifts(session, [ctx.shift.id])
    state = await state_of(session, call, ctx.shift, ctx.now())
    _refuse_unless_running(state.state)

    if state.confirmed == 0:
        # As DELETE /shifts/{id} would: cancelled bookings keep their snapshot
        # (shift_id goes to NULL), and nobody confirmed earns anything.
        await crud_booking.cancel_bookings_for_shifts(
            session, slot_ids=[ctx.shift.id], task_name=ctx.task.name
        )
        await session.delete(ctx.shift)
    else:
        ctx.shift.max_bookings = state.confirmed
        call.status = "cancelled"
        call.closed_at = clock.utc_now()
    await session.flush()
