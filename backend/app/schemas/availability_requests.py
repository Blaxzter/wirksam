"""Schemas for putting available people on shifts.

Suggestions for a shift (``ShiftCandidate``), asking someone for one
(``ShiftRequest*``) and help calls from a task (``HelpRequest*``). See
docs/plans/2026-11-29-availability-in-use.md.
"""

import datetime as dt
import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.event_membership import EventRole

Coverage = Literal["full", "partial", "none", "unknown"]
ShiftRequestStatus = Literal["pending", "accepted", "declined", "withdrawn"]
#: ``open`` and ``filled`` while the shift runs, ``closed`` once it has ended,
#: ``cancelled`` when someone ended it early.
HelpRequestState = Literal["open", "filled", "closed", "cancelled"]
HelpResponse = Literal["accepted", "declined"]


class BusyWith(BaseModel):
    """The confirmed shift that keeps a member busy, with as much as an
    organiser needs to see why."""

    shift_id: uuid.UUID
    title: str
    task_name: str | None = None
    date: dt.date
    start_time: dt.time | None = None
    end_time: dt.time | None = None


class ShiftCandidate(BaseModel):
    """One member of the event, judged against one shift.

    The member fields match ``EventMemberRead``, so the member picker takes the
    list as it is. People in charge see the verdict on someone's availability
    (``coverage``), never their calendar.
    """

    user_id: uuid.UUID
    event_id: uuid.UUID
    role: EventRole
    joined_at: dt.datetime
    name: str | None = None
    email: str | None = None
    avatar_etag: str | None = None

    coverage: Coverage
    open_for_assignment: bool
    busy_with: BusyWith | None = None
    #: The task's team requirement lets them book.
    may_book: bool
    booked_minutes: int
    #: Free: available then, not busy, may book.
    is_free: bool
    #: Already has a confirmed booking on this shift.
    is_booked: bool = False
    #: Has an unanswered request for this shift.
    has_pending_request: bool = False
    #: Said they are on site and have time right now.
    on_site: bool = False


class ShiftAssign(BaseModel):
    user_id: uuid.UUID


class ShiftRequestCreate(BaseModel):
    user_id: uuid.UUID
    message: str | None = Field(default=None, max_length=500)


class ShiftRequestRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    shift_id: uuid.UUID
    user_id: uuid.UUID
    requested_by_id: uuid.UUID
    message: str | None = None
    status: ShiftRequestStatus
    created_at: dt.datetime
    answered_at: dt.datetime | None = None
    #: The member asked, for the organisers' list.
    user_name: str | None = None
    requested_by_name: str | None = None


class ShiftSummaryForRequest(BaseModel):
    """What a member needs to decide: which shift, when, where, of what."""

    shift_id: uuid.UUID
    title: str
    date: dt.date
    start_time: dt.time | None = None
    end_time: dt.time | None = None
    location: str | None = None
    task_id: uuid.UUID
    task_name: str
    event_id: uuid.UUID
    event_name: str
    event_timezone: str
    #: Places still open.
    open_places: int
    vouchers_per_shift: int = 0


class MyShiftRequest(BaseModel):
    """A request waiting for the current user's answer."""

    id: uuid.UUID
    message: str | None = None
    created_at: dt.datetime
    requested_by_name: str | None = None
    shift: ShiftSummaryForRequest


class HelpRequestCreate(BaseModel):
    #: How many people the stand needs.
    needed: int = Field(ge=1, le=10)
    #: For how long, from now.
    minutes: int = Field(ge=30, le=480)
    message: str | None = Field(default=None, max_length=300)
    #: Also ask members who have entered no availability for the event.
    include_unregistered: bool = False


class HelpRequestRead(BaseModel):
    id: uuid.UUID
    event_id: uuid.UUID
    task_id: uuid.UUID
    task_name: str
    shift_id: uuid.UUID
    requested_by_id: uuid.UUID
    requested_by_name: str | None = None
    needed: int
    message: str | None = None
    include_unregistered: bool
    state: HelpRequestState
    date: dt.date
    start_time: dt.time | None = None
    end_time: dt.time | None = None
    location: str | None = None
    created_at: dt.datetime
    #: How many members it went to, and how they answered so far.
    recipient_count: int
    accepted_count: int
    declined_count: int
    #: Confirmed bookings on its shift: helpers who came through the call, and
    #: anyone who booked the shift another way.
    confirmed_count: int
    #: Who is on its way, for the people at the stand.
    helper_names: list[str] = []
    #: The current user's answer, when the call went to them.
    my_response: HelpResponse | None = None
    is_recipient: bool = False
    #: The current user may end the call.
    can_cancel: bool = False


class HelpRequestCreated(HelpRequestRead):
    """The new call. ``recipient_count`` 0 means nobody was free: the shift is
    there anyway, for whoever books it from the task."""


class TaskHelpRequests(BaseModel):
    """A task's running and recent help calls, for the task page."""

    items: list[HelpRequestRead]
    #: The caller may send a call now (the event's setting allows them, the
    #: task is published, and no call is running).
    can_send: bool
    #: Why not, as an error code (``help.disabled``, ``help.not_allowed``,
    #: ``help.already_open``, ``task.not_published``), when ``can_send`` is off.
    blocked_reason: str | None = None


class StaffingHour(BaseModel):
    """One hour of the event that still needs people, next to who has time."""

    start: dt.datetime
    needed: int
    available: int


class OnSiteStatus(BaseModel):
    """ "I'm on site and have time", until when (naive UTC; None: not on site)."""

    on_site_until: dt.datetime | None = None


class OnSiteUpdate(BaseModel):
    #: For how long from now, in minutes.
    minutes: int = Field(ge=15, le=12 * 60)
