"""The superadmin audit log: what may be written, and the two ways to write it.

Every superadmin change and every superadmin look at personal data writes an
``admin_audit`` row through this module, and through nothing else: ``record``
for a change, ``record_view`` for a view. Grepping for them finds every hook.

What a row may hold:

* who acted (id and initials), what kind of thing happened (``action``), and
  at which target (type, id, a label snapshot);
* the reason the superadmin gave, and whether the password gate was passed;
* structured, non-personal context in ``details``: ids, counts, field names,
  filter names, ``has_query``.

What it must never hold: a search text, an email, a phone number, a list
guest's name, a changed value, or anything else that was shown on screen. A
list guest's row carries the guest's id and no label at all.

Both helpers flush and never commit; the request's transaction carries the row,
so a change that rolls back takes its audit row with it.
"""

import uuid
from datetime import timedelta
from typing import Any, Literal, overload

from sqlalchemy.ext.asyncio import AsyncSession

from app.crud.admin_audit import admin_audit as crud_admin_audit
from app.logic import clock
from app.logic.admin import labels
from app.models.admin_audit import (
    ACTOR_LABEL_MAX,
    REASON_MAX,
    TARGET_LABEL_MAX,
    AdminAudit,
)
from app.models.user import User

#: Every action an audit row can name. Not a database CHECK, so adding one needs
#: no migration; a test keeps code and vocabulary in step.
AdminAuditAction = Literal[
    "reauth.confirmed",
    "reauth.failed",
    "event.owner_assigned",
    "event.deleted",
    "event.featured",
    "event.unfeatured",
    "user.created",
    "user.updated",
    "user.approved",
    "user.rejected",
    "user.suspended",
    "user.reinstated",
    "user.admin_granted",
    "user.admin_revoked",
    "user.content_transferred",
    "user.deleted",
    "list_guest.erased",
    "list_guest.mail_suppression_lifted",
    "personal_data.viewed",
]

#: What kind of personal data a ``personal_data.viewed`` row is about; stored
#: as ``details.scope``.
ViewScope = Literal[
    "user_list",
    "user_profile",
    "owner_candidates",
    "list_guest_search",
    "list_guest_export",
    "reporting_overview",
    "reporting_export",
]

AuditTargetType = Literal[
    "event", "user", "list_guest", "user_list", "report", "session"
]

#: At most one view row per admin, scope and target in this long, so reloading
#: or paging a list does not flood the log.
VIEW_DEDUPE = timedelta(minutes=10)


@overload
def _fit(value: str, width: int) -> str: ...
@overload
def _fit(value: None, width: int) -> None: ...
@overload
def _fit(value: str | None, width: int) -> str | None: ...
def _fit(value: str | None, width: int) -> str | None:
    """``value`` cut to ``width`` characters, the cut marked with an ellipsis.

    The free-text columns are narrower than what feeds them: an event's name
    has no length limit, a rejection reason may run to 1000 characters and the
    suspension reason of ``PATCH /users/{id}`` to any length. Without the cut,
    Postgres would refuse the insert and the request would roll back the
    superadmin action together with its audit row.
    """
    if value is None or len(value) <= width:
        return value
    return value[: width - 1] + "…"


async def record(
    session: AsyncSession,
    *,
    actor: User,
    action: AdminAuditAction,
    target_type: AuditTargetType | None = None,
    target_id: uuid.UUID | None = None,
    target_label: str | None = None,
    reason: str | None = None,
    confirmed_by_password: bool = False,
    details: dict[str, Any] | None = None,
) -> AdminAudit:
    """Write one audit row for ``actor``. Flushes, never commits.

    A label or reason longer than its column is cut to fit (see ``_fit``).
    """
    row = AdminAudit(
        actor_id=actor.id,
        actor_label=_fit(labels.initials(actor), ACTOR_LABEL_MAX),
        action=action,
        target_type=target_type,
        target_id=target_id,
        target_label=_fit(target_label, TARGET_LABEL_MAX),
        reason=_fit(reason, REASON_MAX),
        confirmed_by_password=confirmed_by_password,
        details=dict(details or {}),
    )
    return await crud_admin_audit.insert(session, row=row)


async def record_view(
    session: AsyncSession,
    *,
    actor: User,
    scope: ViewScope,
    target_type: AuditTargetType | None = None,
    target_id: uuid.UUID | None = None,
    target_label: str | None = None,
    reason: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    """Log that ``actor`` looked at personal data, at most once per ten minutes.

    Pass counts, filter names and ``has_query`` in ``details``, never the query
    or a returned value. The race between the lookup and the insert is
    harmless: at worst two rows for one look.
    """
    if await crud_admin_audit.recent_view_exists(
        session,
        actor_id=actor.id,
        scope=scope,
        target_type=target_type,
        target_id=target_id,
        since=clock.utc_now() - VIEW_DEDUPE,
    ):
        return
    _ = await record(
        session,
        actor=actor,
        action="personal_data.viewed",
        target_type=target_type,
        target_id=target_id,
        target_label=target_label,
        reason=reason,
        details={"scope": scope, **(details or {})},
    )
