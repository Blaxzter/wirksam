from fastapi import APIRouter

from app.api.routes import (
    admin,
    auth,
    avatars,
    booking_reminders,
    bookings,
    calendar_feed,
    dashboard,
    event_logos,
    events,
    health,
    help_requests,
    invitations,
    locations,
    notifications,
    public_shared_lists,
    reporting,
    shared_list_guests,
    shared_lists,
    shift_requests,
    shifts,
    tasks,
    teams,
    users,
    venue_map,
    venue_templates,
    vouchers,
    work_hours,
)
from app.core.config import settings

api_router = APIRouter()

api_router.include_router(health.router)
# Under its own /auth prefix, so it never competes with the catch-all
# `GET /users/{user_id}` — a literal path registered under /users after that
# route would be shadowed by it, silently.
api_router.include_router(auth.router)
api_router.include_router(users.router)
# The platform superadmin's screens; every route behind ``require_superuser``.
api_router.include_router(admin.router)
api_router.include_router(avatars.router)
api_router.include_router(tasks.router)
api_router.include_router(shifts.router)
api_router.include_router(bookings.router)
api_router.include_router(shift_requests.router)
api_router.include_router(help_requests.router)
api_router.include_router(booking_reminders.router)
api_router.include_router(calendar_feed.router)
api_router.include_router(events.router)
api_router.include_router(event_logos.router)
api_router.include_router(teams.router)
api_router.include_router(work_hours.router)
api_router.include_router(vouchers.router)
api_router.include_router(invitations.router)
api_router.include_router(locations.router)
api_router.include_router(venue_map.router)
api_router.include_router(venue_templates.router)
api_router.include_router(notifications.router)
api_router.include_router(dashboard.router)
api_router.include_router(reporting.router)
api_router.include_router(shared_lists.router)
api_router.include_router(shared_list_guests.router)
api_router.include_router(public_shared_lists.router)

if settings.ENVIRONMENT != "production":
    from app.api.routes import debug

    api_router.include_router(debug.router)

if settings.TESTING:
    from app.api.routes import testing

    api_router.include_router(testing.router)
