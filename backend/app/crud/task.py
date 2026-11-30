import datetime as dt
import uuid
from collections.abc import Iterable
from typing import Any, Literal, cast

from sqlalchemy import ColumnElement, CursorResult, exists, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import Select
from sqlmodel import col

from app.crud.base import CRUDBase
from app.crud.shift import WallClocks, on_own_clock, task_zone, upcoming_condition
from app.models.booking import Booking
from app.models.event import Event
from app.models.shift import Shift
from app.models.task import Task
from app.schemas.task import TaskCreate, TaskUpdate

TaskSortField = Literal["name", "start_date", "end_date", "status", "created_at"]


class CRUDTask(CRUDBase[Task, TaskCreate, TaskUpdate]):
    async def create(self, db: AsyncSession, *, obj_in: TaskCreate) -> Task:
        """Insert a task, with ``is_sandbox`` copied from its event.

        ``TaskCreate`` has no such field, so a task a demo guest adds through
        the API would otherwise be a real task inside a sandbox: listed to the
        superadmin and, once published, announced to every account. The seeder
        and the event clone build their rows themselves and set it there.
        """
        task = await super().create(db, obj_in=obj_in)
        if task.event_id is not None and await db.scalar(
            select(col(Event.is_sandbox)).where(col(Event.id) == task.event_id)
        ):
            task.is_sandbox = True
            db.add(task)
            await db.flush()
        return task

    def _apply_common_filters(
        self,
        query: Select[Any],
        *,
        search: str | None = None,
        status: str | None = None,
        only_status: str | None = None,
        created_by_id: str | None = None,
        booked_by_user_id: str | None = None,
        date_from: dt.date | None = None,
        date_to: dt.date | None = None,
        not_ended_on: WallClocks | None = None,
        has_future_shifts: WallClocks | None = None,
        open_shift_exempt_task_ids: list[uuid.UUID] | None = None,
        open_shift_exempt_event_ids: list[uuid.UUID] | None = None,
        also_include_group_ids: list[uuid.UUID] | None = None,
        also_include_task_ids: list[uuid.UUID] | None = None,
        event_id: uuid.UUID | None = None,
        restrict_to_event_ids: list[uuid.UUID] | None = None,
        location_id: uuid.UUID | None = None,
        bookable_team_ids: list[uuid.UUID] | None = None,
        bookable_admin_event_ids: list[uuid.UUID] | None = None,
    ) -> Select[Any]:
        if restrict_to_event_ids is not None:
            # A hard AND, unlike also_include_group_ids which widens the status
            # filter. None means unrestricted; an empty list means nothing is
            # visible, and must not silently degrade to unrestricted.
            query = query.where(col(Task.event_id).in_(restrict_to_event_ids))
        else:
            # Unrestricted means the platform superadmin. Demo tasks are still
            # excluded - and the flag is read from the task rather than from
            # its event because ``tasks.event_id`` is ON DELETE SET NULL, so a
            # task can outlive its event and a NULL matches no ``IN`` list.
            query = query.where(col(Task.is_sandbox).is_(False))
        if event_id is not None:
            query = query.where(col(Task.event_id) == event_id)
        if bookable_team_ids is not None:
            # "Only tasks I can book": no team, a team the caller is approved
            # in, or an event they run (admins pass every team gate). Mirrors
            # app.logic.permissions.may_book_task for a whole list.
            query = query.where(
                or_(
                    col(Task.team_id).is_(None),
                    col(Task.team_id).in_(bookable_team_ids),
                    col(Task.event_id).in_(bookable_admin_event_ids or []),
                )
            )
        if location_id is not None:
            # The task itself, or any one of its shifts: a task held in the
            # foyer with one shift at the entrance shows up for both.
            query = query.where(
                or_(
                    col(Task.location_id) == location_id,
                    exists(
                        select(col(Shift.id)).where(
                            col(Shift.task_id) == col(Task.id),
                            col(Shift.location_id) == location_id,
                        )
                    ),
                )
            )
        if search:
            query = query.where(
                col(Task.name).ilike(f"%{search}%")
                | col(Task.description).ilike(f"%{search}%")
            )
        if status:
            status_filter = col(Task.status) == status
            if also_include_group_ids:
                status_filter = or_(
                    status_filter,
                    col(Task.event_id).in_(also_include_group_ids),
                )
            if also_include_task_ids:
                # The drafts of tasks the caller is in charge of. Still inside
                # restrict_to_event_ids above, so a task in an event they have
                # left never shows up.
                status_filter = or_(
                    status_filter,
                    col(Task.id).in_(also_include_task_ids),
                )
            query = query.where(status_filter)
        if only_status:
            # The caller's own filter, ANDed on top. ``status`` above is the
            # visibility rule, which the also_include_* lists widen; letting a
            # query parameter take its place would hand a plain member every
            # draft in their events with ``?status=draft``.
            query = query.where(col(Task.status) == only_status)
        if created_by_id:
            query = query.where(col(Task.created_by_id) == created_by_id)
        if booked_by_user_id:
            query = query.where(
                col(Task.id).in_(
                    select(col(Shift.task_id))
                    .join(Booking, col(Booking.shift_id) == col(Shift.id))
                    .where(
                        col(Booking.user_id) == booked_by_user_id,
                        col(Booking.status) == "confirmed",
                    )
                )
            )
        if date_from:
            query = query.where(col(Task.end_date) >= date_from)
        if date_to:
            query = query.where(col(Task.start_date) <= date_to)
        if not_ended_on is not None:
            # "Today" differs per zone, so each task's own event decides.
            query = query.where(
                on_own_clock(
                    not_ended_on,
                    task_zone(),
                    lambda now: col(Task.end_date) >= now.date(),
                )
            )
        if has_future_shifts is not None:
            # A shift still to come (event wall clock) with a free place. Plain
            # members do not get a fully booked task in the default list; the
            # ones who run it always do, or a person in charge could not find
            # their own task once it filled up. Both exemptions stay inside
            # restrict_to_event_ids above, so a task in an event the caller
            # has left never comes back through them.
            booking_count_sq = (
                select(func.count())
                .select_from(Booking)
                .where(
                    col(Booking.shift_id) == col(Shift.id),
                    col(Booking.status) == "confirmed",
                )
                .correlate(Shift)
                .scalar_subquery()
            )
            open_shift = col(Task.id).in_(
                select(col(Shift.task_id)).where(
                    upcoming_condition(has_future_shifts),
                    col(Shift.max_bookings) > booking_count_sq,
                )
            )
            exempt: list[ColumnElement[bool]] = []
            if open_shift_exempt_task_ids:
                exempt.append(col(Task.id).in_(open_shift_exempt_task_ids))
            if open_shift_exempt_event_ids:
                exempt.append(col(Task.event_id).in_(open_shift_exempt_event_ids))
            query = query.where(or_(open_shift, *exempt))
        return query

    async def get_multi_filtered(
        self,
        db: AsyncSession,
        *,
        skip: int = 0,
        limit: int = 100,
        search: str | None = None,
        status: str | None = None,
        only_status: str | None = None,
        created_by_id: str | None = None,
        booked_by_user_id: str | None = None,
        date_from: dt.date | None = None,
        date_to: dt.date | None = None,
        not_ended_on: WallClocks | None = None,
        has_future_shifts: WallClocks | None = None,
        open_shift_exempt_task_ids: list[uuid.UUID] | None = None,
        open_shift_exempt_event_ids: list[uuid.UUID] | None = None,
        sort_by: TaskSortField = "start_date",
        sort_dir: Literal["asc", "desc"] = "asc",
        also_include_group_ids: list[uuid.UUID] | None = None,
        also_include_task_ids: list[uuid.UUID] | None = None,
        event_id: uuid.UUID | None = None,
        restrict_to_event_ids: list[uuid.UUID] | None = None,
        location_id: uuid.UUID | None = None,
        bookable_team_ids: list[uuid.UUID] | None = None,
        bookable_admin_event_ids: list[uuid.UUID] | None = None,
    ) -> list[Task]:
        query = select(Task)
        query = self._apply_common_filters(
            query,
            search=search,
            status=status,
            only_status=only_status,
            created_by_id=created_by_id,
            booked_by_user_id=booked_by_user_id,
            date_from=date_from,
            date_to=date_to,
            not_ended_on=not_ended_on,
            has_future_shifts=has_future_shifts,
            open_shift_exempt_task_ids=open_shift_exempt_task_ids,
            open_shift_exempt_event_ids=open_shift_exempt_event_ids,
            also_include_group_ids=also_include_group_ids,
            also_include_task_ids=also_include_task_ids,
            event_id=event_id,
            restrict_to_event_ids=restrict_to_event_ids,
            location_id=location_id,
            bookable_team_ids=bookable_team_ids,
            bookable_admin_event_ids=bookable_admin_event_ids,
        )
        order_col = getattr(Task, sort_by)
        query = query.order_by(
            col(order_col).asc() if sort_dir == "asc" else col(order_col).desc()
        )
        query = query.offset(skip).limit(limit)
        result = await db.execute(query)
        return list(result.scalars().all())

    async def get_count_filtered(
        self,
        db: AsyncSession,
        *,
        search: str | None = None,
        status: str | None = None,
        only_status: str | None = None,
        created_by_id: str | None = None,
        booked_by_user_id: str | None = None,
        date_from: dt.date | None = None,
        date_to: dt.date | None = None,
        not_ended_on: WallClocks | None = None,
        has_future_shifts: WallClocks | None = None,
        open_shift_exempt_task_ids: list[uuid.UUID] | None = None,
        open_shift_exempt_event_ids: list[uuid.UUID] | None = None,
        also_include_group_ids: list[uuid.UUID] | None = None,
        also_include_task_ids: list[uuid.UUID] | None = None,
        event_id: uuid.UUID | None = None,
        restrict_to_event_ids: list[uuid.UUID] | None = None,
        location_id: uuid.UUID | None = None,
        bookable_team_ids: list[uuid.UUID] | None = None,
        bookable_admin_event_ids: list[uuid.UUID] | None = None,
    ) -> int:
        query = select(func.count()).select_from(Task)
        query = self._apply_common_filters(
            query,
            search=search,
            status=status,
            only_status=only_status,
            created_by_id=created_by_id,
            booked_by_user_id=booked_by_user_id,
            date_from=date_from,
            date_to=date_to,
            not_ended_on=not_ended_on,
            has_future_shifts=has_future_shifts,
            open_shift_exempt_task_ids=open_shift_exempt_task_ids,
            open_shift_exempt_event_ids=open_shift_exempt_event_ids,
            also_include_group_ids=also_include_group_ids,
            also_include_task_ids=also_include_task_ids,
            event_id=event_id,
            restrict_to_event_ids=restrict_to_event_ids,
            location_id=location_id,
            bookable_team_ids=bookable_team_ids,
            bookable_admin_event_ids=bookable_admin_event_ids,
        )
        result = await db.execute(query)
        return result.scalar_one()

    async def voucher_counts_by_event(
        self, db: AsyncSession, *, event_ids: list[uuid.UUID]
    ) -> dict[uuid.UUID, tuple[int, int]]:
        """``{event_id: (tasks that earn vouchers, points that take them)}``.

        A draft earns nobody anything yet, and the navigation should not offer
        a voucher page for it. An archived task's shifts still count, so its
        volunteers still hold balances and the organisers still need the
        overview to correct them: it counts as earning. Only a published task
        takes vouchers.
        """
        if not event_ids:
            return {}
        earning = func.count().filter(col(Task.vouchers_per_shift) > 0)
        points = func.count().filter(
            col(Task.is_voucher_point).is_(True), col(Task.status) == "published"
        )
        rows = await db.execute(
            select(col(Task.event_id), earning, points)
            .where(
                col(Task.event_id).in_(event_ids),
                col(Task.status).in_(("published", "archived")),
                or_(
                    col(Task.vouchers_per_shift) > 0,
                    col(Task.is_voucher_point).is_(True),
                ),
            )
            .group_by(col(Task.event_id))
        )
        return {
            event_id: (int(earn), int(point))
            for event_id, earn, point in rows.all()
            if event_id is not None
        }

    async def count_owned_by(self, db: AsyncSession, *, user_id: uuid.UUID) -> int:
        """Count tasks created by the given user."""
        result = await db.execute(
            select(func.count())
            .select_from(Task)
            .where(col(Task.created_by_id) == user_id)
        )
        return result.scalar_one()

    async def ids_created_by_zone(
        self, db: AsyncSession, *, user_id: uuid.UUID
    ) -> dict[str | None, list[uuid.UUID]]:
        """The ids of the tasks created by the given user, by their event's zone
        (``None`` for a task without an event)."""
        result = await db.execute(
            select(col(Task.id), col(Event.timezone))
            .outerjoin(Event, col(Event.id) == col(Task.event_id))
            .where(col(Task.created_by_id) == user_id)
        )
        by_zone: dict[str | None, list[uuid.UUID]] = {}
        for task_id, zone in result.all():
            by_zone.setdefault(zone, []).append(task_id)
        return by_zone

    async def reassign_owner(
        self,
        db: AsyncSession,
        *,
        from_user_id: uuid.UUID,
        to_user_id: uuid.UUID,
    ) -> int:
        """Reassign all tasks created by one user to another. Returns row count."""
        result = cast(
            CursorResult[Any],
            await db.execute(
                update(Task)
                .where(col(Task.created_by_id) == from_user_id)
                .values(created_by_id=to_user_id)
            ),
        )
        return result.rowcount if result.rowcount > 0 else 0

    async def get_for_update(self, db: AsyncSession, task_id: uuid.UUID) -> Task | None:
        """The task, locked until commit: two requests that each add something
        to it, such as a help call, take turns."""
        result = await db.execute(
            select(Task).where(col(Task.id) == task_id).with_for_update()
        )
        return result.scalar_one_or_none()

    async def names_by_id(
        self, db: AsyncSession, task_ids: Iterable[uuid.UUID]
    ) -> dict[uuid.UUID, str]:
        ids = list(set(task_ids))
        if not ids:
            return {}
        result = await db.execute(
            select(col(Task.id), col(Task.name)).where(col(Task.id).in_(ids))
        )
        return {row[0]: row[1] for row in result.all()}


task = CRUDTask(Task)
