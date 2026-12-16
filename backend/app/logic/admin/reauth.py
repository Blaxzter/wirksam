"""Re-authentication: a superadmin confirms their password before a critical action.

The confirmation is stamped on the device's live ``auth_sessions`` row
(``reauthenticated_at``), found through the ``family_id`` of the row the
request's access token names, so it is per device and ends with the session;
rotation carries it to the successor row (``tokens.rotate_refresh_session``).
For ``REAUTH_GRACE`` afterwards, critical actions from that device go through
without asking again. An access token of another session gets no grace, nor one
whose session was signed out, revoked or caught in reuse detection, and under
the E2E header bypass there is no session at all, so every critical call there
must carry the password.

``require_recent_reauth`` is the gate. Call it first in a critical route,
before any write: its failure path commits (see ``reauthenticate``).
"""

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import col

from app.core.errors import raise_problem
from app.core.rate_limit import password_confirm_limiter
from app.core.security import verify_password
from app.crud.user import user as crud_user
from app.logic import clock
from app.logic.admin import audit
from app.models.auth_session import AuthSession
from app.models.user import User

REAUTH_GRACE = timedelta(minutes=10)
_GRACE_MINUTES = int(REAUTH_GRACE.total_seconds() // 60)


async def _own_session(
    session: AsyncSession, admin: User, session_id: uuid.UUID | None
) -> AuthSession | None:
    """The live ``auth_sessions`` row of the device the request's token names.

    The token may name a row a refresh has since rotated away: another tab
    holds an access token for up to 15 minutes. Every row of a device shares
    its ``family_id``, and at most one of them is live. Sign-out, "end this
    session", a password change and reuse detection revoke that one, so they
    end the grace with the session, even for an access token that is still
    good. A copied refresh cookie redeemed elsewhere does inherit it, but only
    until the real device's next refresh trips reuse detection.
    """
    if session_id is None:
        return None
    family = (
        select(col(AuthSession.family_id))
        .where(col(AuthSession.id) == session_id)
        .scalar_subquery()
    )
    result = await session.execute(
        select(AuthSession)
        .where(
            col(AuthSession.family_id) == family,
            col(AuthSession.user_id) == admin.id,
            col(AuthSession.revoked_at).is_(None),
            col(AuthSession.expires_at) > clock.utc_now(),
        )
        .execution_options(populate_existing=True)
    )
    return result.scalar_one_or_none()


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
    against ``password_confirm_limiter``, right or wrong.

    The account is locked first, as sign-in and refresh do before they touch
    its sessions: the password is checked as it is now, not as a mailed link
    may have replaced it since the request began, and a refresh running
    alongside either copies the stamp to its successor or rotates before the
    live row is read here.
    """
    await password_confirm_limiter.check(str(admin.id))
    locked = await crud_user.lock(session, user_id=admin.id)
    password_hash = locked.password_hash if locked is not None else None
    if not password_hash:
        raise_problem(
            400,
            code="auth.no_password_set",
            detail=(
                "This account does not have a password yet. "
                "Use the password-reset link to set one."
            ),
        )
    if not verify_password(password, password_hash):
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
        # The test ``get_db`` override does not roll back, so
        # ``test_wrong_password_is_refused_and_logged`` spies on this commit.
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
    until = await valid_until(session, admin=admin, session_id=session_id)
    if until is not None:
        return Confirmation(confirmed_at=until - REAUTH_GRACE, method="grace")
    raise_problem(
        403,
        code="admin.reauth_required",
        detail="Confirm your password to continue.",
        extensions={"grace_minutes": _GRACE_MINUTES},
    )
