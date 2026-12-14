"""Deleting an event: one place for the owner's route and the superadmin's.

What a delete does and does not take with it, so nobody has to rediscover it:

* Tasks, and with them their shifts and bookings, survive with ``event_id``
  NULL (``tasks.event_id`` is ``ON DELETE SET NULL``). ``tasks.is_sandbox``
  keeps an orphaned sandbox task out of every list (``models/CLAUDE.md``).
* Voucher rows cascade away with the event, so there are no earnings to settle
  first (``docs/VOUCHERS.md``: "Deleting an event removes its voucher rows").
* Files (logos, venue plans, team documents) are queued for deletion by the
  storage triggers, however their rows go (``docs/STORAGE.md``).

Callers check who may delete, and commit right after, so a deferred constraint
(``tasks.location_id``) fails inside the route (and rolls back anything written
with the delete, such as its audit row).
"""

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import Event


async def delete_event(session: AsyncSession, event: Event) -> None:
    """Delete ``event`` and flush. Permission checks are the caller's."""
    await session.delete(event)
    await session.flush()
