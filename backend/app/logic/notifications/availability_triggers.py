"""Notices about putting available people on shifts.

Shift requests (``shift.assignment_requested``, ``shift.request_answered``),
being put on a shift (``shift.assigned``) and help calls (``help.requested``,
``help.accepted``), and a cancellation shortly before the start
(``shift.cancelled_late``). Called through ``BackgroundTasks``, so each opens
its own session, like ``triggers``. See
docs/plans/2026-11-29-availability-in-use.md.
"""

import datetime as dt
import uuid
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import async_session
from app.core.logger import get_logger
from app.crud.event_membership import event_membership as crud_membership
from app.crud.task_manager import task_manager as crud_task_manager
from app.logic.availability import free_for_shift
from app.logic.notifications.messages import get_message, shift_times
from app.logic.notifications.service import NotificationService
from app.logic.work_hours import shift_ends_at
from app.models.event import Event
from app.models.shift import Shift
from app.models.task import Task

logger = get_logger(__name__)


@dataclass(frozen=True)
class ShiftNote:
    """The shift a notice is about, as the notice states it."""

    shift_id: uuid.UUID
    task_id: uuid.UUID
    event_id: uuid.UUID | None
    title: str
    task_name: str
    date: dt.date
    start_time: dt.time | None
    end_time: dt.time | None
    zone: str | None

    @property
    def scope_chain(self) -> list[tuple[str, uuid.UUID]]:
        chain: list[tuple[str, uuid.UUID]] = [
            ("shift", self.shift_id),
            ("task", self.task_id),
        ]
        if self.event_id:
            chain.append(("event", self.event_id))
        return chain

    def times(self) -> str:
        """``, 10:00–12:00`` after the date, or nothing for a shift without times."""
        t = shift_times(self.start_time, self.end_time, self.zone)
        if not t["start_time"]:
            return ""
        return f", {t['start_time']}–{t['end_time']}"

    def date_text(self) -> str:
        return self.date.strftime("%d.%m.%Y")


def _quoted_note(message: str | None, lang: str) -> str:
    """The organiser's note as a quoted sentence of its own, or nothing."""
    if not message:
        return ""
    return f" „{message}“" if lang == "de" else f" “{message}”"


def _someone(name: str | None, lang: str) -> str:
    return name or get_message("someone", lang)[0]


async def dispatch_shift_assignment_requested(
    *,
    shift_request_id: uuid.UUID,
    user_id: uuid.UUID,
    requester_name: str | None,
    message: str | None,
    shift: ShiftNote,
) -> None:
    """Ask the member; the dashboard's "requests for you" card answers it."""
    try:
        async with async_session() as db:
            await NotificationService(db).notify(
                recipient_ids=[user_id],
                type_code="shift.assignment_requested",
                message_factory=lambda lang: get_message(
                    "shift.assignment_requested",
                    lang,
                    requester=_someone(requester_name, lang),
                    slot_title=shift.title,
                    task_name=shift.task_name,
                    date=shift.date_text(),
                    times=shift.times(),
                    message=_quoted_note(message, lang),
                ),
                data={
                    "shift_request_id": str(shift_request_id),
                    "slot_id": str(shift.shift_id),
                },
                scope_chain=shift.scope_chain,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch shift.assignment_requested notification")


async def dispatch_shift_assigned(
    *,
    booking_id: uuid.UUID,
    user_id: uuid.UUID,
    requester_name: str | None,
    shift: ShiftNote,
) -> None:
    """Tell a member who is open for assignment that they were put on a shift."""
    try:
        async with async_session() as db:
            await NotificationService(db).notify(
                recipient_ids=[user_id],
                type_code="shift.assigned",
                message_factory=lambda lang: get_message(
                    "shift.assigned",
                    lang,
                    requester=_someone(requester_name, lang),
                    slot_title=shift.title,
                    task_name=shift.task_name,
                    date=shift.date_text(),
                    times=shift.times(),
                ),
                data={
                    "booking_id": str(booking_id),
                    "slot_id": str(shift.shift_id),
                    "task_id": str(shift.task_id),
                },
                scope_chain=shift.scope_chain,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch shift.assigned notification")


async def dispatch_shift_request_answered(
    *,
    requested_by_id: uuid.UUID,
    name: str | None,
    accepted: bool,
    shift: ShiftNote,
) -> None:
    """Tell whoever asked how the member answered."""
    key = (
        "shift.request_answered.accepted"
        if accepted
        else "shift.request_answered.declined"
    )
    try:
        async with async_session() as db:
            await NotificationService(db).notify(
                recipient_ids=[requested_by_id],
                type_code="shift.request_answered",
                message_factory=lambda lang: get_message(
                    key,
                    lang,
                    name=_someone(name, lang),
                    slot_title=shift.title,
                    date=shift.date_text(),
                ),
                data={
                    "slot_id": str(shift.shift_id),
                    "task_id": str(shift.task_id),
                },
                scope_chain=shift.scope_chain,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch shift.request_answered notification")


def people(count: int, lang: str) -> str:
    """ "one person" / "3 people", in the recipient's language."""
    if count == 1:
        return get_message("help.people.one", lang)[0]
    return get_message("help.people.many", lang, count=str(count))[0]


async def dispatch_help_requested(
    *,
    help_request_id: uuid.UUID,
    recipient_ids: list[uuid.UUID],
    requester_name: str | None,
    needed: int,
    message: str | None,
    shift: ShiftNote,
    unregistered_ids: frozenset[uuid.UUID] = frozenset(),
) -> None:
    """Send a help call to the free members it was addressed to.

    Those in ``unregistered_ids`` entered no availability (the caller asked to
    include them), so their notice does not say they have time by it.
    """
    if not recipient_ids:
        return

    def _times() -> str:
        t = shift_times(shift.start_time, shift.end_time, shift.zone)
        return f"{t['start_time']}–{t['end_time']}"

    try:
        async with async_session() as db:
            svc = NotificationService(db)
            registered = [u for u in recipient_ids if u not in unregistered_ids]
            unregistered = [u for u in recipient_ids if u in unregistered_ids]
            for ids, why in ((registered, True), (unregistered, False)):
                if not ids:
                    continue
                await svc.notify(
                    recipient_ids=ids,
                    type_code="help.requested",
                    message_factory=lambda lang, why=why: get_message(
                        "help.requested",
                        lang,
                        requester=_someone(requester_name, lang),
                        needed=people(needed, lang),
                        task_name=shift.task_name,
                        times=_times(),
                        message=_quoted_note(message, lang),
                        why=get_message("help.requested.why", lang)[0] if why else "",
                    ),
                    data={
                        "help_request_id": str(help_request_id),
                        "slot_id": str(shift.shift_id),
                    },
                    scope_chain=shift.scope_chain,
                )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch help.requested notification")


async def dispatch_help_accepted(
    *,
    requested_by_id: uuid.UUID,
    name: str | None,
    confirmed: int,
    needed: int,
    shift: ShiftNote,
) -> None:
    """Tell the caller that someone is on their way."""
    try:
        async with async_session() as db:
            await NotificationService(db).notify(
                recipient_ids=[requested_by_id],
                type_code="help.accepted",
                message_factory=lambda lang: get_message(
                    "help.accepted",
                    lang,
                    name=_someone(name, lang),
                    task_name=shift.task_name,
                    confirmed=str(confirmed),
                    needed=str(needed),
                ),
                data={
                    "slot_id": str(shift.shift_id),
                    "task_id": str(shift.task_id),
                },
                scope_chain=shift.scope_chain,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch help.accepted notification")


#: A cancellation this close to the start leaves the people in charge little
#: time to find someone, so they hear about it, with who would have time.
LATE_CANCEL_HOURS = 24


def is_late_cancellation(
    date: dt.date, start: dt.time | None, end: dt.time | None, now: dt.datetime
) -> bool:
    """Whether a cancellation at ``now`` (event wall clock) leaves the shift
    short at short notice: it has not ended, and starts within
    :data:`LATE_CANCEL_HOURS`."""
    starts = dt.datetime.combine(date, start or dt.time())
    if shift_ends_at(date, start, end) <= now:
        return False
    return starts - now <= dt.timedelta(hours=LATE_CANCEL_HOURS)


async def _late_cancel_recipients(
    db: AsyncSession, task: Task, event: Event, cancelled_by_id: uuid.UUID
) -> list[uuid.UUID]:
    """The task's people in charge who are still members, else the event's
    admins; never whoever cancelled."""
    members = set(await crud_membership.list_user_ids(db, event_id=event.id))
    in_charge = [
        uid
        for uid in await crud_task_manager.user_ids_for_task(db, task_id=task.id)
        if uid in members
    ]
    recipients = in_charge or await crud_membership.list_user_ids(
        db, event_id=event.id, minimum_role="admin"
    )
    return [uid for uid in recipients if uid != cancelled_by_id]


async def dispatch_shift_cancelled_late(
    *,
    shift_id: uuid.UUID,
    cancelled_by_id: uuid.UUID,
    owner_id: uuid.UUID,
    name: str | None,
) -> None:
    """Tell the task's people in charge (or, without any, the event admins)
    that someone cancelled shortly before the start, and how many members
    would have time to step in. The notice opens the shift's suggestions."""
    try:
        async with async_session() as db:
            shift = await db.get(Shift, shift_id)
            task = await db.get(Task, shift.task_id) if shift else None
            event = (
                await db.get(Event, task.event_id) if task and task.event_id else None
            )
            if shift is None or task is None or event is None or event.is_sandbox:
                return
            recipients = await _late_cancel_recipients(db, task, event, cancelled_by_id)
            if not recipients:
                return
            free = await free_for_shift(
                db, event=event, task=task, shift=shift, leave_out=owner_id
            )
            note = ShiftNote(
                shift_id=shift.id,
                task_id=task.id,
                event_id=event.id,
                title=shift.title,
                task_name=task.name,
                date=shift.date,
                start_time=shift.start_time,
                end_time=shift.end_time,
                zone=event.timezone,
            )
            await NotificationService(db).notify(
                recipient_ids=recipients,
                type_code="shift.cancelled_late",
                message_factory=lambda lang: get_message(
                    "shift.cancelled_late",
                    lang,
                    name=_someone(name, lang),
                    slot_title=note.title,
                    task_name=note.task_name,
                    date=note.date_text(),
                    times=note.times(),
                    free=str(free),
                ),
                data={
                    "slot_id": str(shift.id),
                    "task_id": str(task.id),
                    "focus_shift": str(shift.id),
                    "free_count": free,
                },
                scope_chain=note.scope_chain,
            )
            await db.commit()
    except Exception:
        logger.exception("Failed to dispatch shift.cancelled_late notification")
