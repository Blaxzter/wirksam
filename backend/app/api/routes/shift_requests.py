"""Filling a shift with the people who have time for it.

- ``GET /shifts/{id}/candidates``: the event's members judged against the
  shift, free ones first.
- ``POST /shifts/{id}/assign``: put a member who is ``open_for_assignment`` on
  the shift ("Einteilen").
- ``POST /shifts/{id}/requests``: ask anyone else ("Anfragen"); the member
  answers under ``/shift-requests/{id}/accept`` or ``/decline``.

The rules are in ``app/logic/shift_requests.py``; see
docs/plans/2026-11-29-availability-in-use.md.
"""

import uuid

from fastapi import APIRouter, BackgroundTasks

from app.api.deps import CurrentUser, DBDep
from app.crud.shift_request import shift_request as crud_shift_request
from app.logic import shift_requests as requests
from app.models.booking import Booking
from app.schemas.availability_requests import (
    MyShiftRequest,
    ShiftAssign,
    ShiftCandidate,
    ShiftRequestCreate,
    ShiftRequestRead,
)
from app.schemas.booking import BookingRead

router = APIRouter(tags=["shift-requests"])


@router.get("/shifts/{shift_id}/candidates", response_model=list[ShiftCandidate])
async def list_shift_candidates(
    shift_id: uuid.UUID,
    session: DBDep,
    current_user: CurrentUser,
) -> list[ShiftCandidate]:
    """The event's members for filling this shift, free ones first.

    For the task's people in charge and the event admins. Each member carries
    the verdict on their availability (``coverage``), the shift that keeps them
    busy then, whether the team requirement lets them book, whether they are
    open for assignment or on site, and whether they are already on this shift
    or asked for it. Never their calendar.
    """
    ctx = await requests.organiser_shift(current_user, session, shift_id)
    return await requests.candidates(session, ctx)


@router.post("/shifts/{shift_id}/assign", response_model=BookingRead, status_code=201)
async def assign_to_shift(
    shift_id: uuid.UUID,
    body: ShiftAssign,
    session: DBDep,
    current_user: CurrentUser,
    background_tasks: BackgroundTasks,
) -> Booking:
    """Put a member on a shift without asking ("Einteilen"), if they allow it.

    403 ``shift_request.not_open_for_assignment`` otherwise, and every booking
    check runs for the member (409 ``booking.time_conflict``,
    ``booking.slot_full``, 403 ``booking.team_required`` …).
    """
    ctx = await requests.organiser_shift(current_user, session, shift_id)
    member = await requests.require_member(session, ctx.event, body.user_id)
    return await requests.assign(
        session,
        ctx=ctx,
        member=member,
        actor=current_user,
        background_tasks=background_tasks,
    )


@router.post(
    "/shifts/{shift_id}/requests", response_model=ShiftRequestRead, status_code=201
)
async def create_shift_request(
    shift_id: uuid.UUID,
    body: ShiftRequestCreate,
    session: DBDep,
    current_user: CurrentUser,
    background_tasks: BackgroundTasks,
) -> ShiftRequestRead:
    """Ask a member to take a shift ("Anfragen").

    409 ``booking.shift_over``, ``booking.already_exists`` or
    ``shift_request.already_pending``. The member hears
    ``shift.assignment_requested``.
    """
    ctx = await requests.organiser_shift(current_user, session, shift_id)
    member = await requests.require_member(session, ctx.event, body.user_id)
    return await requests.ask(
        session,
        ctx=ctx,
        member=member,
        actor=current_user,
        message=body.message,
        background_tasks=background_tasks,
    )


@router.get("/shifts/{shift_id}/requests", response_model=list[ShiftRequestRead])
async def list_shift_requests(
    shift_id: uuid.UUID,
    session: DBDep,
    current_user: CurrentUser,
) -> list[ShiftRequestRead]:
    """Every request sent for this shift, newest first, for its organisers."""
    ctx = await requests.organiser_shift(current_user, session, shift_id)
    rows = await crud_shift_request.list_for_shift(session, shift_id=ctx.shift.id)
    return [requests.request_read(row) for row in rows]


@router.get("/shift-requests/me", response_model=list[MyShiftRequest])
async def list_my_shift_requests(
    session: DBDep,
    current_user: CurrentUser,
) -> list[MyShiftRequest]:
    """Requests waiting for the current user's answer, soonest shift first."""
    return await requests.pending_for(session, current_user)


@router.post("/shift-requests/{request_id}/accept", response_model=BookingRead)
async def accept_shift_request(
    request_id: uuid.UUID,
    session: DBDep,
    current_user: CurrentUser,
    background_tasks: BackgroundTasks,
) -> Booking:
    """Take the shift: books it, with every check ``POST /bookings/`` runs.

    404 for someone else's request, 409 ``shift_request.answered`` for one
    that is no longer pending.
    """
    return await requests.accept(
        session,
        user=current_user,
        request_id=request_id,
        background_tasks=background_tasks,
    )


@router.post("/shift-requests/{request_id}/decline", status_code=204)
async def decline_shift_request(
    request_id: uuid.UUID,
    session: DBDep,
    current_user: CurrentUser,
    background_tasks: BackgroundTasks,
) -> None:
    await requests.decline(
        session,
        user=current_user,
        request_id=request_id,
        background_tasks=background_tasks,
    )


@router.delete("/shift-requests/{request_id}", status_code=204)
async def withdraw_shift_request(
    request_id: uuid.UUID,
    session: DBDep,
    current_user: CurrentUser,
) -> None:
    """Withdraw an unanswered request: the task's organisers only."""
    await requests.withdraw(session, user=current_user, request_id=request_id)
