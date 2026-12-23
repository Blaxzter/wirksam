"""Request and response models of the platform-superadmin API (``/api/v1/admin``).

Privacy rules every model here follows: sandbox data never appears, list
guests appear only as counts, and a person is named by an abbreviated label
("M. Weber", ``app.logic.admin.labels``), never by their full name. The one
exception is ``OwnerCandidate.email``. Datetimes are naive UTC.
"""

import datetime as dt
import uuid
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.event import EventStatus, EventVisibility
from app.schemas.event_membership import EventRole

# --- Re-authentication and critical actions -----------------------------------


class AdminCriticalConfirm(BaseModel):
    """The body of every critical admin action: why, and (unless recent) the password."""

    reason: str = Field(
        min_length=3,
        max_length=500,
        description="Why the action is taken; stored in the audit log",
    )
    password: str | None = Field(
        default=None,
        description="Needed unless confirmed in the last 10 minutes",
    )

    @field_validator("reason", mode="before")
    @classmethod
    def _strip_reason(cls, value: Any) -> Any:
        # Before the length check, so three spaces are not a reason.
        return value.strip() if isinstance(value, str) else value


class AdminReauthRequest(BaseModel):
    """Confirm the password, so critical actions from this device skip asking for a while."""

    # A bare ``str``, as in ``LoginRequest``: whether it is right is a question
    # for the hash, not for the current password policy.
    password: str = Field(..., description="Password as typed; never stored or logged")


class AdminReauthStatus(BaseModel):
    """Until when this device's password confirmation holds."""

    valid_until: dt.datetime | None = Field(
        default=None,
        description=(
            "End of the grace window (naive UTC); null when there is none, or "
            "when the request has no session to hold one"
        ),
    )


# --- Badge -------------------------------------------------------------------


class AdminBadge(BaseModel):
    """The count behind the admin navigation badge."""

    pending_registrations: int


# --- Platform activity feed ----------------------------------------------------

ActivityKind = Literal[
    "event.created",
    "accounts.registered",
    "shared_list.signups",
    "help_request.created",
    "event.members_joined",
]


class ActivityItem(BaseModel):
    """One line of the platform feed: a single thing, or a count per hour."""

    ts: dt.datetime = Field(
        ...,
        description="Exact time, or the start of the local hour for an aggregate",
    )
    day: dt.date = Field(..., description="Local date in EVENT_TIMEZONE")
    kind: ActivityKind
    event_id: uuid.UUID | None = None
    event_name: str | None = None
    shared_list_id: uuid.UUID | None = None
    list_title: str | None = None
    task_name: str | None = None
    actor_label: str | None = Field(
        default=None,
        description=(
            "event.created only: the abbreviated current owner (the creator is "
            "not kept once ownership moves)"
        ),
    )
    count: int | None = Field(
        default=None,
        description="Accounts, sign-ups, recipients reached or members joined",
    )
    pending_count: int | None = Field(
        default=None,
        description="accounts.registered: how many still wait for approval",
    )
    guest_count: int | None = Field(
        default=None, description="shared_list.signups: how many by list guests"
    )


class ActivityPage(BaseModel):
    """Whole days of the feed, newest first."""

    items: list[ActivityItem]
    next_before: dt.datetime | None = Field(
        default=None,
        description="Pass as ``before`` for the next page; null on the last",
    )
    truncated: bool = Field(
        default=False,
        description=(
            "The page's last day had more items than one page holds per day: "
            "its oldest are left out, and the next page starts the day before"
        ),
    )


# --- Overview ------------------------------------------------------------------


class PeriodCount(BaseModel):
    """A count in the chosen period and in the one before it."""

    current: int
    previous: int


class AdminKpis(BaseModel):
    accounts_total: int
    accounts_new: PeriodCount
    active_accounts: PeriodCount
    events_running: int
    events_upcoming: int
    bookings: PeriodCount
    list_signups: PeriodCount
    sandboxes_active: int
    sandboxes_max: int
    sandbox_enabled: bool


class PendingRegistrations(BaseModel):
    count: int
    oldest_at: dt.datetime | None
    registration_mode: Literal["open", "approval", "invite"]
    needs_attention: bool


class EventRef(BaseModel):
    id: uuid.UUID
    name: str


class EventsWithoutOwner(BaseModel):
    """Events that are not over and have no active, approved owner."""

    count: int
    sample: list[EventRef] = Field(..., description="At most three, soonest first")
    needs_attention: bool


class GuestMailLimitHit(BaseModel):
    """An event whose guest mail reached the daily ceiling (rolling 24 hours)."""

    event_id: uuid.UUID
    event_name: str
    mails_24h: int
    limit: int


class StorageQueue(BaseModel):
    count: int
    oldest_at: dt.datetime | None
    backend: Literal["postgres", "s3"]
    needs_attention: bool


class SandboxLoad(BaseModel):
    active: int
    max: int
    needs_attention: bool


class AdminAttention(BaseModel):
    open_items: int = Field(
        ..., description="Blocks that need attention; the mail-limit list counts as one"
    )
    pending_registrations: PendingRegistrations
    events_without_owner: EventsWithoutOwner
    guest_mail_limit: list[GuestMailLimitHit]
    storage_deletions: StorageQueue
    sandbox: SandboxLoad


class WeeklySignups(BaseModel):
    week_start: dt.date = Field(..., description="Monday, local to EVENT_TIMEZONE")
    iso_year: int
    iso_week: int
    count: int


class AdminSystem(BaseModel):
    sentry_enabled: bool
    app_version: str | None = Field(
        ..., description="The release tag; null in development"
    )
    migrations_current: bool | None = Field(
        ...,
        description="Whether the database is at the single code head; null if unknown",
    )
    db_revision: str | None
    code_heads: list[str]
    registration_mode: str
    turnstile_enabled: bool
    emails_configured: bool
    sandbox_enabled: bool
    sandbox_ttl_minutes: int
    sandbox_max_active: int
    shared_lists_enabled: bool
    storage_backend: str


class AdminOverview(BaseModel):
    days: int
    generated_at: dt.datetime
    kpis: AdminKpis
    attention: AdminAttention
    weekly_signups: list[WeeklySignups] = Field(
        ..., description="Twelve ISO weeks, oldest first"
    )
    recent_activity: list[ActivityItem] = Field(
        ..., description="The newest feed items"
    )
    system: AdminSystem


# --- Events --------------------------------------------------------------------

AdminEventFilter = Literal["all", "running", "upcoming", "past", "no_owner"]
EventTimeStatus = Literal["running", "upcoming", "past"]


class AdminEventOwner(BaseModel):
    user_id: uuid.UUID
    label: str
    active: bool = Field(..., description="Active and approved")


class AdminEventRow(BaseModel):
    id: uuid.UUID
    name: str
    is_featured: bool
    status: EventStatus
    time_status: EventTimeStatus = Field(..., description="On the event's own clock")
    visibility: EventVisibility
    start_date: dt.date
    end_date: dt.date
    timezone: str
    owner: AdminEventOwner | None = Field(
        ...,
        description="The active owner if there is one, else any owner, else null",
    )
    has_active_owner: bool
    member_count: int = Field(..., description="Members, list guests not counted")
    slots_total: int
    slots_booked: int = Field(..., description="Confirmed, capped per shift")
    booked_percent: int | None = Field(
        ...,
        description=(
            "Rounded share booked, 100 only when every place is taken and 0 only "
            "when none is; null without capacity"
        ),
    )
    last_activity_at: dt.datetime


class AdminEventCounts(BaseModel):
    all: int
    running: int
    upcoming: int
    past: int
    no_owner: int


class AdminEventListResponse(BaseModel):
    items: list[AdminEventRow]
    total: int
    skip: int
    limit: int
    counts: AdminEventCounts


class OwnerCandidate(BaseModel):
    """Someone who could take over an event."""

    user_id: uuid.UUID
    label: str
    email: str = Field(
        ...,
        description="The only full contact detail /admin returns, to tell namesakes apart",
    )
    event_role: EventRole | None = Field(
        ..., description="Their role in this event; null when not a member"
    )


class AdminAssignOwner(AdminCriticalConfirm):
    """Make someone the sole owner of an event; every other owner becomes admin."""

    user_id: uuid.UUID
    notify: bool = Field(default=True, description="Tell the new owner")


class AdminSetFeatured(BaseModel):
    is_featured: bool


# --- Critical actions on accounts ---------------------------------------------


class AdminSuspendUser(AdminCriticalConfirm):
    """Suspend an account. ``reason`` goes to the audit log; ``message`` is
    what the person reads, and is not logged."""

    message: str | None = Field(
        default=None,
        max_length=1000,
        description="Shown to the person; sends them a notification when given",
    )

    @field_validator("message", mode="before")
    @classmethod
    def _blank_message(cls, value: Any) -> Any:
        if isinstance(value, str):
            return value.strip() or None
        return value


class AdminSetPlatformAdmin(AdminCriticalConfirm):
    """Grant or revoke the platform ``admin`` role."""

    is_admin: bool


class AdminDeleteUser(AdminCriticalConfirm):
    """Delete an account; what it still owns goes to ``transfer_to_user_id``."""

    transfer_to_user_id: uuid.UUID | None = Field(
        default=None,
        description="Needed when the account still owns events or tasks",
    )


class AdminTransferContent(AdminCriticalConfirm):
    """Hand every event and task an account created to another account."""

    to_user_id: uuid.UUID


# --- Audit log -----------------------------------------------------------------


class AdminAuditRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: dt.datetime
    actor_id: uuid.UUID
    actor_label: str
    action: str
    target_type: str | None
    target_id: uuid.UUID | None
    target_label: str | None
    reason: str | None
    confirmed_by_password: bool
    details: dict[str, Any]


class AdminAuditPage(BaseModel):
    items: list[AdminAuditRead]
    total: int
    skip: int
    limit: int
