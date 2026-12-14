"""Re-authentication: a superadmin confirms their password before a critical action.

The confirmation is stamped on the device's live ``auth_sessions`` row
(``reauthenticated_at``), found from the row the request's access token names,
so it is per device and ends with the session; rotation carries it to the
successor row (``tokens.rotate_refresh_session``). For ``REAUTH_GRACE``
afterwards, critical actions from that device go through without asking again.
An access token of another session gets no grace, nor one whose session was
signed out, revoked or caught in reuse detection, and under the E2E header
bypass there is no session at all, so every critical call there must carry the
password.

``require_recent_reauth`` is the gate. Call it first in a critical route,
before any write: its failure path commits (see ``reauthenticate``).
"""

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import raise_problem
from app.core.rate_limit import admin_reauth_limiter
from app.core.security import verify_password
from app.logic import clock
from app.logic.admin import audit
from app.models.auth_session import AuthSession
from app.models.user import User

REAUTH_GRACE = timedelta(minutes=10)
_GRACE_MINUTES = int(REAUTH_GRACE.total_seconds() // 60)

#: How many rotations to follow from the row a token names. An access token
#: lives 15 minutes and a refresh comes about as often, so one hop is the
#: usual case; the bound only stops a walk that should never be long.
_MAX_HOPS = 5


async def _own_session(
    session: AsyncSession, admin: User, session_id: uuid.UUID | None
) -> AuthSession | None:
    """The live ``auth_sessions`` row of the device the request's token names.

    The token may name a row a refresh has since rotated away: another tab
    holds an access token for up to 15 minutes. So a revoked row is followed
    along ``replaced_by_id`` to the session that is live now. A row revoked
    any other way has no successor, and there the walk ends with no session:
    sign-out, "end this session", a password change and reuse detection all
    end the grace with the session, even for an access token that is still
    good. A copied refresh cookie redeemed elsewhere does inherit it, but only
    until the real device's next refresh trips reuse detection.
    """
    if session_id is None:
        return None
    row = await session.get(AuthSession, session_id)
    for _ in range(_MAX_HOPS):
        if row is None or row.revoked_at is None or row.replaced_by_id is None:
            break
        row = await session.get(AuthSession, row.replaced_by_id)
    if (
        row is None
        or row.user_id != admin.id
        or row.revoked_at is not None
        or row.expires_at <= clock.utc_now()
    ):
        return None
    return row


async def reauthenticate(
    session: AsyncSession,
    *,
    admin: User,
    session_id: uuid.UUID | None,
    password: str,
) -> datetime | None:
    """Check the admin's password and stamp the session.

    Returns until when the confirmation holds, or ``None`` when the request has
    no session row to stamp (the E2E header bypass). Every attempt counts
    against ``admin_reauth_limiter``, right or wrong.
    """
    await admin_reauth_limiter.check(str(admin.id))
    if not admin.password_hash:
        raise_problem(
            400,
            code="auth.no_password_set",
            detail=(
                "This account does not have a password yet. "
                "Use the password-reset link to set one."
            ),
        )
    if not verify_password(password, admin.password_hash):
        _ = await audit.record(
            session,
            actor=admin,
            action="reauth.failed",
            target_type="session",
            target_id=session_id,
        )
        # Commit before raising. ``deps.get_db`` owns this transaction inside
        # an exit stack, and unwinding it with an exception rolls it back, so
        # the 403 below would otherwise undo the very audit row that records
        # the failed attempt. This is also why the gate must run before the
        # route writes anything: whatever it wrote would be committed here.
        # The test ``get_db`` override does not roll back, so no test can
        # prove this line matters; keep it.
        await session.commit()
        raise_problem(
            403,
            code="admin.password_incorrect",
            detail="That password is not correct.",
        )
    now = clock.utc_now()
    row = await _own_session(session, admin, session_id)
    if row is None:
        return None
    row.reauthenticated_at = now
    session.add(row)
    await session.flush()
    return now + REAUTH_GRACE


async def valid_until(
    session: AsyncSession, *, admin: User, session_id: uuid.UUID | None
) -> datetime | None:
    """Until when this device's last confirmation holds; ``None`` once it has run out."""
    row = await _own_session(session, admin, session_id)
    if row is None or row.reauthenticated_at is None:
        return None
    until = row.reauthenticated_at + REAUTH_GRACE
    return until if until > clock.utc_now() else None


@dataclass(frozen=True)
class Confirmation:
    """How a critical action was confirmed: just now by password, or within the grace."""

    confirmed_at: datetime
    method: Literal["password", "grace"]


async def require_recent_reauth(
    session: AsyncSession,
    *,
    admin: User,
    session_id: uuid.UUID | None,
    password: str | None,
) -> Confirmation:
    """The gate for every critical admin action.

    With a password, checks it (and stamps the session). Without one, accepts a
    confirmation on this device within ``REAUTH_GRACE``, and otherwise answers
    ``403 admin.reauth_required`` so the client can ask for the password.

    Call it FIRST in the route, before any write, because the failure path of
    a wrong password commits.
    """
    if password is not None:
        _ = await reauthenticate(
            session, admin=admin, session_id=session_id, password=password
        )
        return Confirmation(confirmed_at=clock.utc_now(), method="password")
    row = await _own_session(session, admin, session_id)
    if (
        row is not None
        and row.reauthenticated_at is not None
        and row.reauthenticated_at > clock.utc_now() - REAUTH_GRACE
    ):
        return Confirmation(confirmed_at=row.reauthenticated_at, method="grace")
    raise_problem(
        403,
        code="admin.reauth_required",
        detail="Confirm your password to continue.",
        extensions={"grace_minutes": _GRACE_MINUTES},
    )
