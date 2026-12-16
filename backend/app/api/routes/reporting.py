# pyright: reportUnknownVariableType=false, reportUnknownMemberType=false, reportUnknownParameterType=false, reportMissingParameterType=false, reportUnknownArgumentType=false
# SQLAlchemy column-level selects produce types that basedpyright cannot resolve.
import csv
import datetime as dt
import io
import uuid
from typing import Any

from fastapi import APIRouter, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import and_, func, select, union
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.api.deps import CurrentUser, DBDep
from app.core.errors import raise_problem
from app.crud.booking import person_name_sql
from app.logic.admin import audit
from app.logic.event_scope import get_manageable_event_ids
from app.logic.work_hours import shift_minutes
from app.models.booking import Booking
from app.models.event import Event
from app.models.event_membership import EventMembership
from app.models.shared_list import SharedList, SharedListGuest
from app.models.shift import Shift
from app.models.task import Task
from app.models.user import User
from app.schemas.reporting import (
    BookingsByHour,
    BookingsTrendPoint,
    CategoryBreakdown,
    ReportingOverviewStats,
    ReportingResponse,
    TaskFillRate,
    TopVolunteer,
)

router = APIRouter(prefix="/reporting", tags=["reporting"])


def _report_filters(
    date_from: dt.date | None, date_to: dt.date | None
) -> dict[str, Any]:
    """The report's filters for its audit row: dates, nothing personal."""
    return {
        "date_from": date_from.isoformat() if date_from else None,
        "date_to": date_to.isoformat() if date_to else None,
    }


@router.get("/overview", response_model=ReportingResponse)
async def reporting_overview(
    session: DBDep,
    current_user: CurrentUser,
    date_from: dt.date | None = Query(None, description="Start date filter"),
    date_to: dt.date | None = Query(None, description="End date filter"),
) -> ReportingResponse:
    """Reporting for the events you run.

    The platform superadmin sees everything; everyone else sees the tasks in
    events where they hold owner or admin, plus tasks they created.
    """
    event_ids_filter = await _get_managed_event_ids(current_user, session)
    task_ids_filter = await _tasks_of_events(session, event_ids_filter)
    if current_user.is_admin:
        # Platform-wide, with every top volunteer's name and address.
        await audit.record_view(
            session,
            actor=current_user,
            scope="reporting_overview",
            target_type="report",
            details=_report_filters(date_from, date_to),
        )
    overview = await _overview_stats(
        session, date_from, date_to, task_ids_filter, event_ids_filter
    )
    bookings_trend = await _bookings_trend(session, date_from, date_to, task_ids_filter)
    top_volunteers = await _top_volunteers(session, date_from, date_to, task_ids_filter)
    category_breakdown = await _category_breakdown(
        session, date_from, date_to, task_ids_filter
    )
    bookings_by_hour = await _bookings_by_hour(
        session, date_from, date_to, task_ids_filter
    )
    task_fill_rates = await _task_fill_rates(
        session, date_from, date_to, task_ids_filter
    )

    return ReportingResponse(
        overview=overview,
        bookings_trend=bookings_trend,
        top_volunteers=top_volunteers,
        category_breakdown=category_breakdown,
        bookings_by_hour=bookings_by_hour,
        task_fill_rates=task_fill_rates,
    )


@router.get("/export")
async def reporting_export(
    session: DBDep,
    current_user: CurrentUser,
    date_from: dt.date | None = Query(None),
    date_to: dt.date | None = Query(None),
) -> StreamingResponse:
    """Export booking data as CSV, scoped the same way as the overview.

    A guest who signed up through a shared list is listed under the name of
    that sign-up, with the address on their contact row, and "Booked Via"
    names that list (if it belongs to the booking's event: a task moved here
    keeps bookings made through another event's list).
    """
    task_ids_filter = await _tasks_of_events(
        session, await _get_managed_event_ids(current_user, session)
    )
    if current_user.is_admin:
        # Platform-wide: the name and address behind every booking.
        await audit.record_view(
            session,
            actor=current_user,
            scope="reporting_export",
            target_type="report",
            details=_report_filters(date_from, date_to),
        )
    query = (
        select(
            col(Booking.id).label("booking_id"),
            col(Booking.status),
            col(Booking.created_at),
            col(Booking.cancellation_reason),
            person_name_sql().label("volunteer_name"),
            func.coalesce(col(User.email), col(SharedListGuest.email)).label(
                "volunteer_email"
            ),
            col(Shift.title).label("slot_title"),
            col(Shift.date).label("slot_date"),
            col(Shift.start_time).label("slot_start_time"),
            col(Shift.end_time).label("slot_end_time"),
            col(Shift.location).label("slot_location"),
            col(Shift.category).label("slot_category"),
            col(Task.name).label("task_name"),
            col(SharedList.title).label("booked_via"),
        )
        .join(User, col(Booking.user_id) == col(User.id))
        .outerjoin(Shift, col(Booking.shift_id) == col(Shift.id))
        .outerjoin(Task, col(Shift.task_id) == col(Task.id))
        .outerjoin(SharedListGuest, col(SharedListGuest.user_id) == col(User.id))
        .outerjoin(
            SharedList,
            and_(
                col(SharedList.id) == col(Booking.shared_list_id),
                col(SharedList.event_id) == col(Task.event_id),
            ),
        )
        .order_by(col(Booking.created_at).desc())
    )
    if task_ids_filter is not None:
        query = query.where(col(Task.id).in_(task_ids_filter))
    else:
        query = query.where(col(Task.id).notin_(_non_sandbox_tasks()))
    query = _apply_shift_date_filters(query, date_from, date_to)

    result = await session.execute(query)
    rows = result.all()

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Booking ID",
            "Status",
            "Booked At",
            "Cancellation Reason",
            "Volunteer Name",
            "Volunteer Email",
            "Shift Title",
            "Shift Date",
            "Start Time",
            "End Time",
            "Hours",
            "Location",
            "Category",
            "Task Name",
            "Booked Via",
        ]
    )
    for row in rows:
        writer.writerow(
            [
                str(row.booking_id),
                row.status,
                str(row.created_at) if row.created_at else "",
                row.cancellation_reason or "",
                row.volunteer_name or "",
                row.volunteer_email or "",
                row.slot_title or "",
                str(row.slot_date) if row.slot_date else "",
                str(row.slot_start_time) if row.slot_start_time else "",
                str(row.slot_end_time) if row.slot_end_time else "",
                _csv_hours(row.slot_start_time, row.slot_end_time),
                row.slot_location or "",
                row.slot_category or "",
                row.task_name or "",
                row.booked_via or "",
            ]
        )

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=bookings-report.csv"},
    )


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _csv_hours(start: dt.time | None, end: dt.time | None) -> str:
    """Shift length as decimal hours; blank when the shift has no times."""
    if start is None or end is None:
        return ""
    return f"{shift_minutes(start, end) / 60:.2f}"


def _apply_shift_date_filters(query, date_from, date_to):  # noqa: ANN001, ANN202
    """Apply optional date range filters on Shift.date."""
    if date_from:
        query = query.where(col(Shift.date) >= date_from)
    if date_to:
        query = query.where(col(Shift.date) <= date_to)
    return query


async def _get_managed_event_ids(
    user: User, session: AsyncSession
) -> list[uuid.UUID] | None:
    """The events the report covers for this user.

    The platform superadmin gets None (= no filter, see everything). Everyone
    else sees the events where they hold owner or admin.

    Raises 403 when the caller runs no event at all: reporting is a tool for
    the people organising something, and there is nothing coherent to show
    someone who only participates.
    """
    managed_event_ids = await get_manageable_event_ids(session, user)
    if managed_event_ids is None:
        return None
    if not managed_event_ids:
        raise_problem(
            403,
            code="reporting.no_managed_events",
            detail="Reporting is available to owners and admins of an event",
        )
    return managed_event_ids


async def _tasks_of_events(
    session: AsyncSession, event_ids: list[uuid.UUID] | None
) -> list[uuid.UUID] | None:
    """The tasks of ``event_ids``; None (no filter) stays None."""
    if event_ids is None:
        return None
    result = await session.execute(
        select(col(Task.id)).where(col(Task.event_id).in_(event_ids))
    )
    return list(result.scalars().all())


def _non_sandbox_tasks() -> Any:
    """Subquery of every task that belongs to a demo.

    Reporting is the one place where a caller may legitimately have no event
    filter at all - the platform superadmin sees the whole installation - so
    the sandbox exclusion cannot ride along on an event scope the way it does
    everywhere else. It has to be its own clause, applied exactly where the
    scope filter would otherwise have gone.
    """
    return select(col(Task.id)).where(col(Task.is_sandbox).is_(True))


async def _overview_stats(  # noqa: ANN001
    session,
    date_from: dt.date | None,
    date_to: dt.date | None,
    task_ids_filter: list[uuid.UUID] | None = None,
    event_ids_filter: list[uuid.UUID] | None = None,
) -> ReportingOverviewStats:
    # Booking counts
    booking_query = (
        select(
            func.count().label("total"),
            func.count().filter(col(Booking.status) == "confirmed").label("confirmed"),
            func.count().filter(col(Booking.status) == "cancelled").label("cancelled"),
        )
        .select_from(Booking)
        .outerjoin(Shift, col(Booking.shift_id) == col(Shift.id))
    )
    if task_ids_filter is not None:
        booking_query = booking_query.where(col(Shift.task_id).in_(task_ids_filter))
    else:
        booking_query = booking_query.where(
            col(Shift.task_id).notin_(_non_sandbox_tasks())
        )
    booking_query = _apply_shift_date_filters(booking_query, date_from, date_to)
    result = await session.execute(booking_query)
    row = result.one()
    total_bookings = row.total
    confirmed_bookings = row.confirmed
    cancelled_bookings = row.cancelled
    cancellation_rate = (
        cancelled_bookings / total_bookings * 100 if total_bookings > 0 else 0.0
    )

    # Task count
    task_query = select(func.count()).select_from(Task)
    if task_ids_filter is not None:
        task_query = task_query.where(col(Task.id).in_(task_ids_filter))
    else:
        task_query = task_query.where(col(Task.id).notin_(_non_sandbox_tasks()))
    if date_from:
        task_query = task_query.where(col(Task.end_date) >= date_from)
    if date_to:
        task_query = task_query.where(col(Task.start_date) <= date_to)
    task_result = await session.execute(task_query)
    total_tasks = task_result.scalar_one()

    # Shift stats
    slot_query = select(
        func.count().label("total_shifts"),
        func.coalesce(func.sum(col(Shift.max_bookings)), 0).label("total_capacity"),
    ).select_from(Shift)
    if task_ids_filter is not None:
        slot_query = slot_query.where(col(Shift.task_id).in_(task_ids_filter))
    else:
        slot_query = slot_query.where(col(Shift.task_id).notin_(_non_sandbox_tasks()))
    if date_from:
        slot_query = slot_query.where(col(Shift.date) >= date_from)
    if date_to:
        slot_query = slot_query.where(col(Shift.date) <= date_to)
    slot_result = await session.execute(slot_query)
    slot_row = slot_result.one()
    total_shifts = slot_row.total_shifts
    total_capacity = slot_row.total_capacity

    # Filled shifts (shifts with at least one confirmed booking)
    confirmed_count_sq = (
        select(func.count())
        .select_from(Booking)
        .where(
            col(Booking.shift_id) == col(Shift.id),
            col(Booking.status) == "confirmed",
        )
        .correlate(Shift)
        .scalar_subquery()
    )
    filled_query = select(func.count()).select_from(Shift).where(confirmed_count_sq > 0)
    if task_ids_filter is not None:
        filled_query = filled_query.where(col(Shift.task_id).in_(task_ids_filter))
    else:
        filled_query = filled_query.where(
            col(Shift.task_id).notin_(_non_sandbox_tasks())
        )
    if date_from:
        filled_query = filled_query.where(col(Shift.date) >= date_from)
    if date_to:
        filled_query = filled_query.where(col(Shift.date) <= date_to)
    filled_result = await session.execute(filled_query)
    filled_shifts = filled_result.scalar_one()

    # Confirmed bookings as % of total capacity
    fill_rate = confirmed_bookings / total_capacity * 100 if total_capacity > 0 else 0.0

    active_volunteers, total_volunteers = await _volunteer_counts(
        session, date_from, date_to, task_ids_filter, event_ids_filter
    )

    return ReportingOverviewStats(
        total_bookings=total_bookings,
        confirmed_bookings=confirmed_bookings,
        cancelled_bookings=cancelled_bookings,
        cancellation_rate=round(cancellation_rate, 1),
        total_tasks=total_tasks,
        total_shifts=total_shifts,
        total_shift_capacity=total_capacity,
        filled_shifts=filled_shifts,
        fill_rate=round(fill_rate, 1),
        active_volunteers=active_volunteers,
        total_volunteers=total_volunteers,
    )


async def _volunteer_counts(  # noqa: ANN001
    session,
    date_from: dt.date | None,
    date_to: dt.date | None,
    task_ids_filter: list[uuid.UUID] | None,
    event_ids_filter: list[uuid.UUID] | None,
) -> tuple[int, int]:
    """``(active, total)`` people in the report, never the whole installation.

    Active is whoever holds a confirmed booking on a shift in the report, by
    the shift's date like every booking number here. Total is those plus the
    members of the events the report covers, an event counting when its days
    overlap the range as a task's do. The bookers are part of the total because
    someone who has left an event keeps the bookings they worked.

    Without an event filter (the superadmin) a demo's people stay out, as its
    bookings do.
    """
    booked = (
        select(col(Booking.user_id))
        .join(Shift, col(Booking.shift_id) == col(Shift.id))
        .where(col(Booking.status) == "confirmed")
    )
    if task_ids_filter is not None:
        booked = booked.where(col(Shift.task_id).in_(task_ids_filter))
    else:
        booked = booked.where(col(Shift.task_id).notin_(_non_sandbox_tasks()))
    booked = _apply_shift_date_filters(booked, date_from, date_to)

    members = select(col(EventMembership.user_id)).join(
        Event, col(Event.id) == col(EventMembership.event_id)
    )
    if event_ids_filter is not None:
        members = members.where(col(Event.id).in_(event_ids_filter))
    else:
        members = members.where(col(Event.is_sandbox).is_(False))
    if date_from:
        members = members.where(col(Event.end_date) >= date_from)
    if date_to:
        members = members.where(col(Event.start_date) <= date_to)

    active = await session.execute(
        select(func.count()).select_from(booked.distinct().subquery())
    )
    total = await session.execute(
        select(func.count()).select_from(union(members, booked).subquery())
    )
    return active.scalar_one(), total.scalar_one()


async def _bookings_trend(  # noqa: ANN001
    session,
    date_from: dt.date | None,
    date_to: dt.date | None,
    task_ids_filter: list[uuid.UUID] | None = None,
) -> list[BookingsTrendPoint]:
    query = (
        select(
            col(Shift.date).label("date"),
            func.count().filter(col(Booking.status) == "confirmed").label("confirmed"),
            func.count().filter(col(Booking.status) == "cancelled").label("cancelled"),
        )
        .select_from(Booking)
        .join(Shift, col(Booking.shift_id) == col(Shift.id))
        .group_by(col(Shift.date))
        .order_by(col(Shift.date))
    )
    if task_ids_filter is not None:
        query = query.where(col(Shift.task_id).in_(task_ids_filter))
    else:
        query = query.where(col(Shift.task_id).notin_(_non_sandbox_tasks()))
    query = _apply_shift_date_filters(query, date_from, date_to)

    result = await session.execute(query)
    return [
        BookingsTrendPoint(date=r.date, confirmed=r.confirmed, cancelled=r.cancelled)
        for r in result.all()
    ]


async def _top_volunteers(  # noqa: ANN001
    session,
    date_from: dt.date | None,
    date_to: dt.date | None,
    task_ids_filter: list[uuid.UUID] | None = None,
) -> list[TopVolunteer]:
    """The ten people with the most confirmed bookings. A guest account pools
    the sign-ups of several people, so its bookings count per name."""
    name = person_name_sql()
    query = (
        select(
            col(User.id).label("user_id"),
            name.label("name"),
            col(User.email),
            func.count().label("booking_count"),
        )
        .select_from(Booking)
        .join(User, col(Booking.user_id) == col(User.id))
        .outerjoin(Shift, col(Booking.shift_id) == col(Shift.id))
        .where(col(Booking.status) == "confirmed")
        .group_by(col(User.id), name, col(User.email))
        .order_by(func.count().desc())
        .limit(10)
    )
    if task_ids_filter is not None:
        query = query.where(col(Shift.task_id).in_(task_ids_filter))
    else:
        query = query.where(col(Shift.task_id).notin_(_non_sandbox_tasks()))
    query = _apply_shift_date_filters(query, date_from, date_to)

    result = await session.execute(query)
    return [
        TopVolunteer(
            user_id=r.user_id,
            name=r.name,
            email=r.email,
            booking_count=r.booking_count,
        )
        for r in result.all()
    ]


async def _category_breakdown(  # noqa: ANN001
    session,
    date_from: dt.date | None,
    date_to: dt.date | None,
    task_ids_filter: list[uuid.UUID] | None = None,
) -> list[CategoryBreakdown]:
    confirmed_count_sq = (
        select(func.count())
        .select_from(Booking)
        .where(
            col(Booking.shift_id) == col(Shift.id),
            col(Booking.status) == "confirmed",
        )
        .correlate(Shift)
        .scalar_subquery()
    )
    query = (
        select(
            col(Shift.category),
            func.count().label("slot_count"),
            func.coalesce(func.sum(col(Shift.max_bookings)), 0).label("total_capacity"),
            func.coalesce(func.sum(confirmed_count_sq), 0).label("confirmed_bookings"),
        )
        .select_from(Shift)
        .group_by(col(Shift.category))
        .order_by(func.count().desc())
    )
    if task_ids_filter is not None:
        query = query.where(col(Shift.task_id).in_(task_ids_filter))
    else:
        query = query.where(col(Shift.task_id).notin_(_non_sandbox_tasks()))
    if date_from:
        query = query.where(col(Shift.date) >= date_from)
    if date_to:
        query = query.where(col(Shift.date) <= date_to)

    result = await session.execute(query)
    return [
        CategoryBreakdown(
            category=r.category,
            slot_count=r.slot_count,
            total_capacity=r.total_capacity,
            confirmed_bookings=r.confirmed_bookings,
            fill_rate=round(
                r.confirmed_bookings / r.total_capacity * 100
                if r.total_capacity > 0
                else 0.0,
                1,
            ),
        )
        for r in result.all()
    ]


async def _bookings_by_hour(  # noqa: ANN001
    session,
    date_from: dt.date | None,
    date_to: dt.date | None,
    task_ids_filter: list[uuid.UUID] | None = None,
) -> list[BookingsByHour]:
    hour_expr = func.extract("hour", col(Shift.start_time))
    query = (
        select(
            hour_expr.label("hour"),
            func.count().label("booking_count"),
        )
        .select_from(Booking)
        .join(Shift, col(Booking.shift_id) == col(Shift.id))
        .where(
            col(Booking.status) == "confirmed",
            col(Shift.start_time).is_not(None),
        )
        .group_by(hour_expr)
        .order_by(hour_expr)
    )
    if task_ids_filter is not None:
        query = query.where(col(Shift.task_id).in_(task_ids_filter))
    else:
        query = query.where(col(Shift.task_id).notin_(_non_sandbox_tasks()))
    query = _apply_shift_date_filters(query, date_from, date_to)

    result = await session.execute(query)
    return [
        BookingsByHour(hour=int(r.hour), booking_count=r.booking_count)
        for r in result.all()
    ]


async def _task_fill_rates(  # noqa: ANN001
    session,
    date_from: dt.date | None,
    date_to: dt.date | None,
    task_ids_filter: list[uuid.UUID] | None = None,
) -> list[TaskFillRate]:
    confirmed_count_sq = (
        select(func.count())
        .select_from(Booking)
        .where(
            col(Booking.shift_id) == col(Shift.id),
            col(Booking.status) == "confirmed",
        )
        .correlate(Shift)
        .scalar_subquery()
    )
    query = (
        select(
            col(Task.id).label("task_id"),
            col(Task.name).label("task_name"),
            func.coalesce(func.sum(col(Shift.max_bookings)), 0).label("total_capacity"),
            func.coalesce(func.sum(confirmed_count_sq), 0).label("confirmed_bookings"),
        )
        .select_from(Task)
        .join(Shift, col(Shift.task_id) == col(Task.id))
        .group_by(col(Task.id), col(Task.name))
        .order_by(col(Task.name))
    )
    if task_ids_filter is not None:
        query = query.where(col(Task.id).in_(task_ids_filter))
    else:
        query = query.where(col(Task.id).notin_(_non_sandbox_tasks()))
    if date_from:
        query = query.where(col(Shift.date) >= date_from)
    if date_to:
        query = query.where(col(Shift.date) <= date_to)

    result = await session.execute(query)
    return [
        TaskFillRate(
            task_id=r.task_id,
            task_name=r.task_name,
            total_capacity=r.total_capacity,
            confirmed_bookings=r.confirmed_bookings,
            fill_rate=round(
                r.confirmed_bookings / r.total_capacity * 100
                if r.total_capacity > 0
                else 0.0,
                1,
            ),
        )
        for r in result.all()
    ]
