"""Reads and inserts on ``admin_audit``, the append-only superadmin log.

There is no update and no delete here, and there must never be one: a trigger
refuses both. Rows are written through ``app.logic.admin.audit`` (``record`` /
``record_view``), which decides what goes into them; this module only stores
and reads.
"""

import uuid
from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.models.admin_audit import AdminAudit


class CRUDAdminAudit:
    """Insert, page and the recent-view lookup behind the view dedupe."""

    async def insert(self, db: AsyncSession, *, row: AdminAudit) -> AdminAudit:
        """Add one row and flush, so it gets its id. Never commits."""
        db.add(row)
        await db.flush()
        return row

    async def page(
        self,
        db: AsyncSession,
        *,
        skip: int,
        limit: int,
        action: str | None = None,
    ) -> tuple[Sequence[AdminAudit], int]:
        """One page, newest first, and the total under the same filter."""
        filters = [col(AdminAudit.action) == action] if action is not None else []
        total = await db.scalar(
            select(func.count()).select_from(AdminAudit).where(*filters)
        )
        result = await db.execute(
            select(AdminAudit)
            .where(*filters)
            .order_by(col(AdminAudit.created_at).desc(), col(AdminAudit.id).desc())
            .offset(skip)
            .limit(limit)
        )
        return result.scalars().all(), int(total or 0)

    async def recent_view_exists(
        self,
        db: AsyncSession,
        *,
        actor_id: uuid.UUID,
        scope: str,
        target_type: str | None,
        target_id: uuid.UUID | None,
        since: datetime,
    ) -> bool:
        """Whether this admin already logged this view of this target since ``since``.

        A ``None`` target matches only a row without one, so a list view and a
        profile view never stand in for each other.
        """
        target_type_match = (
            col(AdminAudit.target_type).is_(None)
            if target_type is None
            else col(AdminAudit.target_type) == target_type
        )
        target_id_match = (
            col(AdminAudit.target_id).is_(None)
            if target_id is None
            else col(AdminAudit.target_id) == target_id
        )
        found = await db.scalar(
            select(col(AdminAudit.id))
            .where(
                col(AdminAudit.actor_id) == actor_id,
                col(AdminAudit.action) == "personal_data.viewed",
                AdminAudit.details["scope"].astext == scope,  # type: ignore[index]
                target_type_match,
                target_id_match,
                col(AdminAudit.created_at) >= since,
            )
            .limit(1)
        )
        return found is not None


admin_audit = CRUDAdminAudit()
