"""
SQLModel imports and base classes for the application.

This module provides the base SQLModel class and imports for database models.
"""

from sqlmodel import SQLModel

from .admin_audit import AdminAudit
from .auth_session import AuthSession
from .base import Base  # Import the Base model for common fields and functionality
from .booking import Booking
from .booking_reminder import BookingReminder
from .calendar_feed import CalendarFeedToken
from .event import Event
from .event_invitation import EventInvitation
from .event_invitation_task import EventInvitationTask
from .event_join_request import EventJoinRequest
from .event_logo import EventLogo
from .event_membership import EventMembership
from .event_team import (
    EventTeam,
    EventTeamCheck,
    EventTeamDocument,
    EventTeamMember,
    EventTeamRequirement,
)
from .help_request import HelpRequest, HelpRequestRecipient
from .location import Location
from .notification import (
    Notification,
    NotificationSubscription,
    NotificationType,
    PushSubscription,
    TelegramBinding,
)
from .shared_list import (
    GuestActivityLog,
    GuestMailSuppression,
    SharedList,
    SharedListExcludedShift,
    SharedListGuest,
    SharedListGuestAlias,
    SharedListTask,
)
from .shift import Shift
from .shift_batch import ShiftBatch
from .shift_request import ShiftRequest
from .stored_object import StorageDeletion, StoredObject
from .task import Task
from .task_manager import TaskManager
from .user import User
from .user_availability import UserAvailability, UserAvailabilityDate
from .user_avatar import UserAvatar
from .user_token import UserToken
from .venue_plan import VenueMarker, VenuePlan, VenuePlanImage, VenueShape
from .venue_template import VenueTemplate, VenueTemplateImage
from .voucher import VoucherEarning, VoucherEntry, VoucherPass
from .work_log import WorkLog

__all__ = [
    "SQLModel",
    "Base",
    "AdminAudit",
    "AuthSession",
    "Booking",
    "BookingReminder",
    "CalendarFeedToken",
    "Shift",
    "ShiftRequest",
    "HelpRequest",
    "HelpRequestRecipient",
    "StorageDeletion",
    "StoredObject",
    "Task",
    "TaskManager",
    "Event",
    "EventInvitation",
    "EventInvitationTask",
    "EventJoinRequest",
    "EventLogo",
    "EventMembership",
    "EventTeam",
    "EventTeamCheck",
    "EventTeamDocument",
    "EventTeamMember",
    "EventTeamRequirement",
    "GuestActivityLog",
    "GuestMailSuppression",
    "Location",
    "Notification",
    "NotificationSubscription",
    "NotificationType",
    "PushSubscription",
    "SharedList",
    "SharedListExcludedShift",
    "SharedListGuest",
    "SharedListGuestAlias",
    "SharedListTask",
    "ShiftBatch",
    "TelegramBinding",
    "User",
    "UserAvailability",
    "UserAvailabilityDate",
    "UserAvatar",
    "UserToken",
    "VenueMarker",
    "VenuePlan",
    "VenuePlanImage",
    "VenueShape",
    "VenueTemplate",
    "VenueTemplateImage",
    "VoucherEarning",
    "VoucherEntry",
    "VoucherPass",
    "WorkLog",
]
