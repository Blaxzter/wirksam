"""Code-level registry of all notification types.

This is the single source of truth for notification types.
The seeder upserts these into the database on startup.
"""

from dataclasses import dataclass
from typing import Literal, TypedDict

# Classification groups notifications by user intent so the inbox can
# offer a "Reminders / Changes / Matches / Announcements" tab navigation.
# Distinct from `category` (functional domain: booking, shift, …).
NotificationClassification = Literal["reminder", "change", "match", "announcement"]


class NotificationTypeDict(TypedDict):
    code: str
    name: str
    description: str
    category: str
    classification: NotificationClassification
    is_admin_only: bool
    default_channels: list[str]
    is_user_configurable: bool


@dataclass(frozen=True)
class NotificationTypeDef:
    code: str
    name: str
    description: str
    category: str
    classification: NotificationClassification = "announcement"
    is_admin_only: bool = False
    default_channels: list[str] | None = None
    is_user_configurable: bool = True

    def to_dict(self) -> NotificationTypeDict:
        return {
            "code": self.code,
            "name": self.name,
            "description": self.description,
            "category": self.category,
            "classification": self.classification,
            "is_admin_only": self.is_admin_only,
            "default_channels": self.default_channels or ["email"],
            "is_user_configurable": self.is_user_configurable,
        }


# ── Booking notifications ─────────────────────────────────────────

BOOKING_CONFIRMED = NotificationTypeDef(
    code="booking.confirmed",
    name="Booking Confirmed",
    description="Notification when your booking is confirmed",
    category="booking",
    classification="change",
    default_channels=["email", "push"],
)

BOOKING_CANCELLED_BY_USER = NotificationTypeDef(
    code="booking.cancelled_by_user",
    name="Booking Cancelled",
    description="Notification when you cancel a booking",
    category="booking",
    classification="change",
    default_channels=["email"],
)

BOOKING_CANCELLED_BY_ADMIN = NotificationTypeDef(
    code="booking.cancelled_by_admin",
    name="Booking Cancelled by Organisers",
    description=(
        "Notification when organisers or people in charge remove a shift you booked"
    ),
    category="booking",
    classification="change",
    default_channels=["email", "push"],
)

BOOKING_SHIFT_COBOOKED = NotificationTypeDef(
    code="booking.shift_cobooked",
    name="Shift Co-booked",
    description="Notification when someone else also books a shift you are on",
    category="booking",
    classification="announcement",
    default_channels=["push"],
)

BOOKING_REMINDER = NotificationTypeDef(
    code="booking.reminder",
    name="Booking Reminder",
    description="Reminder before a booked shift starts",
    category="booking",
    classification="reminder",
    default_channels=["push"],
    is_user_configurable=False,
)

# ── Shift notifications ────────────────────────────────────────────

SHIFT_STARTING_SOON_UNFILLED = NotificationTypeDef(
    code="shift.starting_soon_unfilled",
    name="Shift Starting Soon (Unfilled)",
    description=(
        "Alert the event's organisers when a shift starts in 30 minutes "
        "but still has open spots"
    ),
    category="shift",
    classification="reminder",
    # Push only: one mail per unfilled shift would be a lot of post just before
    # an event. E-mail can be switched on, and the inbox always gets it.
    default_channels=["push"],
)

SHIFT_TIME_CHANGED = NotificationTypeDef(
    code="shift.time_changed",
    name="Shift Time Changed",
    description="Notification when a shift you booked has its time changed",
    category="shift",
    classification="change",
    default_channels=["email", "push"],
)

SHIFT_ASSIGNMENT_REQUESTED = NotificationTypeDef(
    code="shift.assignment_requested",
    name="Shift Request",
    description="When organisers ask you to take a shift",
    category="shift",
    classification="match",
    default_channels=["email", "push"],
)

SHIFT_ASSIGNED = NotificationTypeDef(
    code="shift.assigned",
    name="Put on a Shift",
    description=(
        "When organisers put you on a shift, because you said they may "
        "(open for assignment)"
    ),
    category="shift",
    classification="change",
    default_channels=["email", "push"],
)

SHIFT_REQUEST_ANSWERED = NotificationTypeDef(
    code="shift.request_answered",
    name="Shift Request Answered",
    description="When someone answers a shift request you sent",
    category="shift",
    classification="change",
    default_channels=["push"],
)

SHIFT_CANCELLED_LATE = NotificationTypeDef(
    code="shift.cancelled_late",
    name="Late Cancellation",
    description=(
        "When someone cancels a shift of a task you run less than a day before "
        "it starts, with how many people would have time"
    ),
    category="shift",
    classification="change",
    default_channels=["push"],
)

# ── Help calls ─────────────────────────────────────────────────────

HELP_REQUESTED = NotificationTypeDef(
    code="help.requested",
    name="Help Call",
    description=(
        "When a stand needs help right now and you are free, by your availability"
    ),
    category="help",
    classification="match",
    # Mail is too slow for "we need two people at the bar for an hour".
    default_channels=["push", "telegram"],
)

HELP_ACCEPTED = NotificationTypeDef(
    code="help.accepted",
    name="Help on its Way",
    description="When someone says yes to a help call you sent",
    category="help",
    classification="change",
    default_channels=["push"],
)

# ── Task notifications ───────────────────────────────────────────

TASK_PUBLISHED = NotificationTypeDef(
    code="task.published",
    name="Task Published",
    description="Notification when a new task is published",
    category="task",
    classification="match",
    default_channels=["email"],
)

# People in charge of a task. "change", like event.role_changed: something the
# recipient holds in this event has changed. Neither is sent when someone names
# or removes themselves, nor on clone (event.cloned covers the new roster).

TASK_MANAGER_ADDED = NotificationTypeDef(
    code="task.manager_added",
    name="Put in Charge of a Task",
    description="Notification when an organiser puts you in charge of a task",
    category="task",
    classification="change",
    default_channels=["email", "push"],
)

TASK_MANAGER_REMOVED = NotificationTypeDef(
    code="task.manager_removed",
    name="No Longer in Charge",
    description=(
        "Notification when an organiser takes you off a task you were in charge of"
    ),
    category="task",
    classification="change",
    # In-app and push only: the person learns it before the next edit fails,
    # without a mail for something they can't act on. E-mail can be switched on.
    default_channels=["push"],
)

# ── Task group notifications ─────────────────────────────────────

EVENT_PUBLISHED = NotificationTypeDef(
    code="event.published",
    name="Event Published",
    description="Notification when a new event is published",
    category="event",
    classification="match",
    default_channels=["email"],
)

EVENT_CLONED = NotificationTypeDef(
    code="event.cloned",
    name="Event Cloned",
    description=(
        "Notification when an event you were carried over to was set up from "
        "an existing one"
    ),
    category="event",
    # "match", like event.published: the recipient is being told a thing they
    # can take part in now exists. "announcement" is the catch-all for notices
    # that need no action, and "change" is for something they already hold
    # having moved — neither fits an event they have just been added to.
    classification="match",
    default_channels=["email"],
)

# ── Event membership notifications ────────────────────────────────

EVENT_INVITATION = NotificationTypeDef(
    code="event.invitation",
    name="Event Invitation",
    description="Notification when someone invites you to an event",
    category="event",
    classification="match",
    default_channels=["email", "push"],
)

EVENT_INVITATION_ACCEPTED = NotificationTypeDef(
    code="event.invitation_accepted",
    name="Invitation Accepted",
    description=(
        "Notification when someone you invited joins your event or takes on a task"
    ),
    category="event",
    classification="announcement",
    default_channels=["push"],
)

EVENT_JOIN_REQUESTED = NotificationTypeDef(
    code="event.join_requested",
    name="Join Request",
    description="Notification when someone asks to join an event you manage",
    category="event",
    classification="announcement",
    default_channels=["email", "push"],
)

EVENT_JOIN_APPROVED = NotificationTypeDef(
    code="event.join_approved",
    name="Join Request Approved",
    description="Notification when your request to join an event is approved",
    category="event",
    classification="change",
    default_channels=["email", "push"],
)

EVENT_JOIN_DECLINED = NotificationTypeDef(
    code="event.join_declined",
    name="Join Request Declined",
    description="Notification when your request to join an event is declined",
    category="event",
    classification="change",
    default_channels=["email"],
)

EVENT_ROLE_CHANGED = NotificationTypeDef(
    code="event.role_changed",
    name="Role Changed",
    description="Notification when your role in an event changes",
    category="event",
    classification="change",
    default_channels=["email", "push"],
)

# ── Event team notifications ──────────────────────────────────────
#
# Filed under "event" rather than a category of their own: a team lives inside
# one event, and muting an event (scope chain ``("event", id)``) should quiet
# its teams too.

TEAM_JOIN_REQUESTED = NotificationTypeDef(
    code="team.join_requested",
    name="Team Request",
    description="Notification when someone asks to join a team you lead or an event you manage",
    category="event",
    classification="announcement",
    default_channels=["email", "push"],
)

TEAM_JOIN_APPROVED = NotificationTypeDef(
    code="team.join_approved",
    name="Team Request Approved",
    description=(
        "Notification when your request to join a team is approved, "
        "or someone adds you to a team"
    ),
    category="event",
    classification="change",
    default_channels=["email", "push"],
)

TEAM_JOIN_DECLINED = NotificationTypeDef(
    code="team.join_declined",
    name="Team Request Declined",
    description="Notification when your request to join a team is declined",
    category="event",
    classification="change",
    default_channels=["email"],
)

# ── User / admin notifications ────────────────────────────────────

USER_REINSTATED = NotificationTypeDef(
    code="user.reinstated",
    name="Account Reinstated",
    description="Notification when a suspended account is restored",
    category="user",
    classification="change",
    default_channels=["email", "push"],
)

USER_SUSPENDED = NotificationTypeDef(
    code="user.suspended",
    name="Account Suspended",
    description="Notification when your account is suspended by an administrator",
    category="user",
    classification="change",
    default_channels=["email"],
)

# ── Registration approval (REGISTRATION_MODE=approval only) ───────
#
# Only ever sent on a deployment that runs the approval queue, and hidden from
# the preference screens everywhere else (see ``APPROVAL_TYPE_CODES``).

USER_REGISTERED = NotificationTypeDef(
    code="user.registered",
    name="New User Registered",
    description="Alert when a new user signs up and is waiting for approval",
    category="admin",
    classification="announcement",
    is_admin_only=True,
    default_channels=["email", "push"],
)

USER_APPROVED = NotificationTypeDef(
    code="user.approved",
    name="Account Approved",
    description="Notification when an administrator approves your account",
    category="user",
    classification="change",
    default_channels=["email", "push"],
)

USER_REJECTED = NotificationTypeDef(
    code="user.rejected",
    name="Account Rejected",
    description="Notification when an administrator rejects your registration",
    category="user",
    classification="change",
    default_channels=["email"],
)

APPROVAL_TYPE_CODES = frozenset(
    {USER_REGISTERED.code, USER_APPROVED.code, USER_REJECTED.code}
)

# ── All types registry ────────────────────────────────────────────

ALL_NOTIFICATION_TYPES: list[NotificationTypeDef] = [
    BOOKING_CONFIRMED,
    BOOKING_CANCELLED_BY_USER,
    BOOKING_CANCELLED_BY_ADMIN,
    BOOKING_SHIFT_COBOOKED,
    BOOKING_REMINDER,
    SHIFT_STARTING_SOON_UNFILLED,
    SHIFT_TIME_CHANGED,
    SHIFT_ASSIGNMENT_REQUESTED,
    SHIFT_ASSIGNED,
    SHIFT_REQUEST_ANSWERED,
    SHIFT_CANCELLED_LATE,
    HELP_REQUESTED,
    HELP_ACCEPTED,
    TASK_PUBLISHED,
    EVENT_PUBLISHED,
    EVENT_INVITATION,
    EVENT_INVITATION_ACCEPTED,
    EVENT_JOIN_REQUESTED,
    EVENT_JOIN_APPROVED,
    EVENT_JOIN_DECLINED,
    EVENT_ROLE_CHANGED,
    TEAM_JOIN_REQUESTED,
    TEAM_JOIN_APPROVED,
    TEAM_JOIN_DECLINED,
    USER_REINSTATED,
    USER_SUSPENDED,
    USER_REGISTERED,
    USER_APPROVED,
    USER_REJECTED,
    EVENT_CLONED,
    TASK_MANAGER_ADDED,
    TASK_MANAGER_REMOVED,
]


_CLASSIFICATION_BY_CODE: dict[str, NotificationClassification] = {
    t.code: t.classification for t in ALL_NOTIFICATION_TYPES
}


def classification_for_code(code: str) -> NotificationClassification:
    """Resolve a notification's classification from its type code.

    Falls back to "announcement" for unknown codes (e.g. retired types
    that may still exist on persisted notifications).
    """
    return _CLASSIFICATION_BY_CODE.get(code, "announcement")
