"""The schema ``20261212_0001_admin_audit`` creates.

``admin_audit`` is append-only: triggers refuse UPDATE, DELETE and TRUNCATE.
It has no foreign keys, so deleting the people and events its rows name never
touches a row (and so never runs into those triggers).
"""

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.logic.admin import audit
from app.models.admin_audit import AdminAudit
from app.models.event import Event
from app.models.user import User
from tests.fixtures.admin import audit_rows, make_event, make_user


async def _row(db: AsyncSession, actor: User) -> AdminAudit:
    return await audit.record(
        db, actor=actor, action="event.featured", target_type="event"
    )


@pytest.mark.asyncio
async def test_triggers_exist(db_session: AsyncSession) -> None:
    rows = await db_session.execute(
        text(
            "SELECT tgname FROM pg_trigger "
            "WHERE tgrelid = 'admin_audit'::regclass AND NOT tgisinternal"
        )
    )
    assert set(rows.scalars()) == {
        "admin_audit_no_update_delete",
        "admin_audit_no_truncate",
    }


@pytest.mark.asyncio
async def test_no_foreign_keys(db_session: AsyncSession) -> None:
    rows = await db_session.execute(
        text(
            "SELECT conname FROM pg_constraint WHERE contype = 'f' "
            "AND (conrelid = 'admin_audit'::regclass "
            "OR confrelid = 'admin_audit'::regclass)"
        )
    )
    assert list(rows.scalars()) == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "statement",
    [
        "UPDATE admin_audit SET reason = 'changed'",
        "DELETE FROM admin_audit",
        "TRUNCATE admin_audit",
    ],
)
async def test_rows_cannot_be_changed(
    db_session: AsyncSession, test_admin_user: User, statement: str
) -> None:
    row = await _row(db_session, test_admin_user)

    savepoint = await db_session.begin_nested()
    with pytest.raises(DBAPIError, match="append-only"):
        await db_session.execute(text(statement))
    await savepoint.rollback()

    assert [r.id for r in await audit_rows(db_session)] == [row.id]
    await db_session.refresh(row)
    assert row.reason is None


@pytest.mark.asyncio
async def test_deleting_what_rows_name_keeps_the_rows(
    db_session: AsyncSession,
) -> None:
    person = await make_user(db_session, "Maria Weber")
    event = await make_event(db_session, "Gemeindefest", owner=person)
    actor = await make_user(db_session, "Frederic Abraham", roles=["admin"])
    about_person = await audit.record(
        db_session,
        actor=actor,
        action="user.approved",
        target_type="user",
        target_id=person.id,
        target_label="M. Weber",
    )
    about_event = await audit.record(
        db_session,
        actor=actor,
        action="event.featured",
        target_type="event",
        target_id=event.id,
        target_label="Gemeindefest",
    )
    event_id, person_id = event.id, person.id

    # The event goes with its creator (``created_by_id`` cascades), the
    # superadmin who acted goes too: the audit rows stay.
    await db_session.delete(event)
    await db_session.delete(person)
    await db_session.delete(actor)
    await db_session.flush()

    assert await db_session.get(Event, event_id) is None
    assert await db_session.get(User, person_id) is None
    rows = await audit_rows(db_session)
    assert [r.id for r in rows] == [about_person.id, about_event.id]
    assert [(r.actor_label, r.target_label) for r in rows] == [
        ("F. A.", "M. Weber"),
        ("F. A.", "Gemeindefest"),
    ]
