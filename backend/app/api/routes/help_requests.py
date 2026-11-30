"""Help calls from a task ("Hilfe anfordern"); the rules are in
``app/logic/help_requests.py``.

- ``POST /tasks/{id}/help-requests``: send one (``require_help_requester``).
- ``GET /tasks/{id}/help-requests``: the task's running and recent calls, and
  whether the caller may send one.
- ``GET /help-requests/me``: calls that went to the current user.
- ``POST /help-requests/{id}/accept`` / ``decline``: answer one; accepting
  books its shift.
- ``POST /help-requests/{id}/cancel``: end one early.
"""

import uuid

from fastapi import APIRouter, BackgroundTasks

from app.api.deps import CurrentUser, DBDep
from app.crud.task import task as crud_task
from app.logic import help_requests as calls
from app.models.booking import Booking
from app.schemas.availability_requests import (
    HelpRequestCreate,
    HelpRequestCreated,
    HelpRequestRead,
    TaskHelpRequests,
)
from app.schemas.booking import BookingRead

router = APIRouter(tags=["help-requests"])


@router.post(
    "/tasks/{task_id}/help-requests",
    response_model=HelpRequestCreated,
    status_code=201,
)
async def create_help_request(
    task_id: uuid.UUID,
    body: HelpRequestCreate,
    session: DBDep,
    current_user: CurrentUser,
    background_tasks: BackgroundTasks,
) -> HelpRequestRead:
    """Send a help call from a task: N people, from now, for M minutes.

    403 ``help.disabled`` / ``help.not_allowed``, 403 ``task.not_published``,
    409 ``help.already_open`` while the task has a call running. Nobody free
    is not an error: ``recipient_count`` is 0 and the shift is there for
    whoever books it.
    """
    return await calls.send(
        session,
        user=current_user,
        task_id=task_id,
        body=body,
        background_tasks=background_tasks,
    )


@router.get("/tasks/{task_id}/help-requests", response_model=TaskHelpRequests)
async def list_task_help_requests(
    task_id: uuid.UUID,
    session: DBDep,
    current_user: CurrentUser,
) -> TaskHelpRequests:
    """The task's running and recent calls, and whether the caller may send one."""
    task = await crud_task.get(session, str(task_id), raise_404_error=True)
    return await calls.task_overview(session, user=current_user, task=task)


@router.get("/help-requests/me", response_model=list[HelpRequestRead])
async def list_my_help_requests(
    session: DBDep,
    current_user: CurrentUser,
) -> list[HelpRequestRead]:
    """Calls that went to the current user and are still running, newest first."""
    return await calls.for_user(session, current_user)


@router.post("/help-requests/{call_id}/accept", response_model=BookingRead)
async def accept_help_request(
    call_id: uuid.UUID,
    session: DBDep,
    current_user: CurrentUser,
    background_tasks: BackgroundTasks,
) -> Booking:
    """Say yes: books the call's shift. 409 ``help.closed`` or ``help.filled``."""
    return await calls.accept(
        session,
        user=current_user,
        call_id=call_id,
        background_tasks=background_tasks,
    )


@router.post("/help-requests/{call_id}/decline", status_code=204)
async def decline_help_request(
    call_id: uuid.UUID,
    session: DBDep,
    current_user: CurrentUser,
) -> None:
    await calls.decline(session, user=current_user, call_id=call_id)


@router.post("/help-requests/{call_id}/cancel", status_code=204)
async def cancel_help_request(
    call_id: uuid.UUID,
    session: DBDep,
    current_user: CurrentUser,
) -> None:
    """End a call early: whoever sent it, the task's people in charge, the
    event admins."""
    await calls.cancel(session, user=current_user, call_id=call_id)
