"""Re-authentication before critical superadmin actions, with real tokens.

The grace is stamped on the ``auth_sessions`` row the access token names, so
these tests open real sessions (``tokens.issue_refresh_session``) and present
tokens naming them through ``unauthenticated_client``, where the identity
dependencies run for real.
"""

import datetime as dt
import uuid
from collections.abc import Iterator

import pytest
from fastapi import HTTPException
from httpx import AsyncClient, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.rate_limit import password_confirm_limiter
from app.logic.auth import tokens
from app.models.auth_session import AuthSession
from app.models.event import Event
from app.models.user import User
from tests.fixtures.admin import NOW, audit_rows, make_event, make_user
from tests.fixtures.auth import AuthHeadersFactory
from tests.fixtures.clock import set_instant
from tests.fixtures.users import TEST_USER_PASSWORD

API = "/api/v1/admin"


@pytest.fixture(autouse=True)
def _frozen(monkeypatch: pytest.MonkeyPatch) -> None:
    set_instant(monkeypatch, NOW)


async def _open_session(db: AsyncSession, user: User) -> tokens.IssuedRefreshToken:
    return await tokens.issue_refresh_session(db, user_id=user.id)


async def _reauth(
    client: AsyncClient, headers: dict[str, str], password: str = TEST_USER_PASSWORD
) -> Response:
    return await client.post(
        f"{API}/reauth", json={"password": password}, headers=headers
    )


async def _delete(
    client: AsyncClient,
    event: Event,
    headers: dict[str, str],
    *,
    password: str | None = None,
) -> Response:
    body: dict[str, object] = {"reason": "Testevent aufräumen"}
    if password is not None:
        body["password"] = password
    return await client.request(
        "DELETE", f"{API}/events/{event.id}", json=body, headers=headers
    )


@pytest.mark.asyncio
class TestReauth:
    async def test_confirming_stamps_the_session(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
    ) -> None:
        issued = await _open_session(db_session, test_admin_user)
        headers = auth_headers(test_admin_user, session_id=issued.session.id)

        before = await unauthenticated_client.get(f"{API}/reauth", headers=headers)
        assert before.status_code == 200
        assert before.json() == {"valid_until": None}

        response = await _reauth(unauthenticated_client, headers)

        assert response.status_code == 200, response.text
        until = (NOW + dt.timedelta(minutes=10)).isoformat()
        assert response.json() == {"valid_until": until}
        await db_session.refresh(issued.session)
        assert issued.session.reauthenticated_at == NOW
        status = await unauthenticated_client.get(f"{API}/reauth", headers=headers)
        assert status.json() == {"valid_until": until}

        [entry] = await audit_rows(db_session)
        assert entry.action == "reauth.confirmed"
        assert (entry.target_type, entry.target_id) == ("session", issued.session.id)
        assert entry.confirmed_by_password is True
        assert entry.actor_label == "A. U."

    async def test_wrong_password_is_refused_and_logged(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
    ) -> None:
        issued = await _open_session(db_session, test_admin_user)
        headers = auth_headers(test_admin_user, session_id=issued.session.id)
        # In production the 403 rolls the request back, and only the commit
        # in ``reauthenticate`` keeps the row; the test ``get_db`` override
        # never rolls back, so the commit itself is what is checked.
        committed: list[list[str]] = []
        real_commit = db_session.commit

        async def commit() -> None:
            committed.append([r.action for r in await audit_rows(db_session)])
            await real_commit()

        monkeypatch.setattr(db_session, "commit", commit)

        response = await _reauth(unauthenticated_client, headers, password="falsch")

        assert response.status_code == 403
        assert committed == [["reauth.failed"]]
        assert response.json()["code"] == "admin.password_incorrect"
        await db_session.refresh(issued.session)
        assert issued.session.reauthenticated_at is None
        [entry] = await audit_rows(db_session)
        assert entry.action == "reauth.failed"
        assert entry.target_id == issued.session.id
        assert entry.confirmed_by_password is False

    async def test_critical_action_within_the_grace(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
    ) -> None:
        issued = await _open_session(db_session, test_admin_user)
        headers = auth_headers(test_admin_user, session_id=issued.session.id)
        assert (await _reauth(unauthenticated_client, headers)).status_code == 200
        event = await make_event(db_session, "Gnadenfrist")
        set_instant(monkeypatch, NOW + dt.timedelta(minutes=9))

        response = await _delete(unauthenticated_client, event, headers)

        assert response.status_code == 204, response.text
        [entry] = await audit_rows(db_session, "event.deleted")
        assert entry.confirmed_by_password is True
        assert entry.details["reauth"] == "grace"

    async def test_inline_password_stamps_the_session_too(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
    ) -> None:
        issued = await _open_session(db_session, test_admin_user)
        headers = auth_headers(test_admin_user, session_id=issued.session.id)
        first = await make_event(db_session, "Erstes")
        second = await make_event(db_session, "Zweites")

        with_password = await _delete(
            unauthenticated_client, first, headers, password=TEST_USER_PASSWORD
        )
        assert with_password.status_code == 204, with_password.text
        assert (
            await _delete(unauthenticated_client, second, headers)
        ).status_code == 204

        assert [r.details["reauth"] for r in await audit_rows(db_session)] == [
            "password",
            "grace",
        ]

    async def test_grace_runs_out_after_ten_minutes(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
    ) -> None:
        issued = await _open_session(db_session, test_admin_user)
        headers = auth_headers(test_admin_user, session_id=issued.session.id)
        assert (await _reauth(unauthenticated_client, headers)).status_code == 200
        event = await make_event(db_session, "Zu spät")
        set_instant(monkeypatch, NOW + dt.timedelta(minutes=11))

        status = await unauthenticated_client.get(f"{API}/reauth", headers=headers)
        response = await _delete(unauthenticated_client, event, headers)

        assert status.json() == {"valid_until": None}
        assert response.status_code == 403
        assert response.json()["code"] == "admin.reauth_required"
        assert response.json()["grace_minutes"] == 10
        assert await db_session.get(Event, event.id) is not None

    async def test_another_session_gets_no_grace(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
        test_user: User,
    ) -> None:
        laptop = await _open_session(db_session, test_admin_user)
        phone = await _open_session(db_session, test_admin_user)
        someone_else = await _open_session(db_session, test_user)
        laptop_headers = auth_headers(test_admin_user, session_id=laptop.session.id)
        assert (
            await _reauth(unauthenticated_client, laptop_headers)
        ).status_code == 200
        event = await make_event(db_session, "Nicht von hier")

        for session_id in (phone.session.id, someone_else.session.id, uuid.uuid4()):
            headers = auth_headers(test_admin_user, session_id=session_id)
            response = await _delete(unauthenticated_client, event, headers)
            assert response.status_code == 403, session_id
            assert response.json()["code"] == "admin.reauth_required"
            status = await unauthenticated_client.get(f"{API}/reauth", headers=headers)
            assert status.json() == {"valid_until": None}

        # Confirming on another user's session row stamps nothing.
        foreign = auth_headers(test_admin_user, session_id=someone_else.session.id)
        confirmed = await _reauth(unauthenticated_client, foreign)
        assert confirmed.json() == {"valid_until": None}
        await db_session.refresh(someone_else.session)
        assert someone_else.session.reauthenticated_at is None

    async def test_rotation_carries_the_grace(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
    ) -> None:
        issued = await _open_session(db_session, test_admin_user)
        old_headers = auth_headers(test_admin_user, session_id=issued.session.id)
        assert (await _reauth(unauthenticated_client, old_headers)).status_code == 200

        rotated = await tokens.rotate_refresh_session(
            db_session, raw_token=issued.raw_token
        )

        assert rotated.session.id != issued.session.id
        assert rotated.session.reauthenticated_at == NOW
        new_headers = auth_headers(test_admin_user, session_id=rotated.session.id)
        assert (
            await _delete(
                unauthenticated_client, await make_event(db_session, "Neu"), new_headers
            )
        ).status_code == 204
        # A tab still holding a token for the rotated-away row keeps the grace:
        # the token itself was validated, and lives at most 15 minutes.
        assert (
            await _delete(
                unauthenticated_client, await make_event(db_session, "Alt"), old_headers
            )
        ).status_code == 204

    async def test_grace_survives_many_rotations(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
    ) -> None:
        """Every new tab and reload rotates the cookie; an older tab's token
        still names the row it was minted with, however many came after."""
        issued = await _open_session(db_session, test_admin_user)
        old_headers = auth_headers(test_admin_user, session_id=issued.session.id)
        assert (await _reauth(unauthenticated_client, old_headers)).status_code == 200

        latest = issued
        for _ in range(8):
            latest = await tokens.rotate_refresh_session(
                db_session, raw_token=latest.raw_token
            )

        until = (NOW + dt.timedelta(minutes=10)).isoformat()
        for headers in (
            old_headers,
            auth_headers(test_admin_user, session_id=latest.session.id),
        ):
            status = await unauthenticated_client.get(f"{API}/reauth", headers=headers)
            assert status.json() == {"valid_until": until}
            event = await make_event(db_session, "Viele Tabs")
            response = await _delete(unauthenticated_client, event, headers)
            assert response.status_code == 204, response.text

    async def test_confirming_through_a_rotated_away_row_stamps_the_live_one(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
    ) -> None:
        """A refresh that lands just before the confirmation must not lose it:
        the stamp goes on the row that is live now, which the next rotation
        carries on, not on the spent row the token names."""
        issued = await _open_session(db_session, test_admin_user)
        old_headers = auth_headers(test_admin_user, session_id=issued.session.id)
        rotated = await tokens.rotate_refresh_session(
            db_session, raw_token=issued.raw_token
        )

        assert (await _reauth(unauthenticated_client, old_headers)).status_code == 200

        await db_session.refresh(issued.session)
        await db_session.refresh(rotated.session)
        assert issued.session.reauthenticated_at is None
        assert rotated.session.reauthenticated_at == NOW
        again = await tokens.rotate_refresh_session(
            db_session, raw_token=rotated.raw_token
        )
        assert again.session.reauthenticated_at == NOW

    async def test_signing_out_ends_the_grace(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
    ) -> None:
        """Logout ends the grace for every access token of the device, even
        one that is still good, and one that names a rotated-away row."""
        issued = await _open_session(db_session, test_admin_user)
        old_headers = auth_headers(test_admin_user, session_id=issued.session.id)
        assert (await _reauth(unauthenticated_client, old_headers)).status_code == 200
        rotated = await tokens.rotate_refresh_session(
            db_session, raw_token=issued.raw_token
        )
        new_headers = auth_headers(test_admin_user, session_id=rotated.session.id)
        event = await make_event(db_session, "Abgemeldet")

        assert await tokens.revoke_refresh_session(
            db_session, raw_token=rotated.raw_token
        )

        for headers in (old_headers, new_headers):
            response = await _delete(unauthenticated_client, event, headers)
            assert response.status_code == 403, response.text
            assert response.json()["code"] == "admin.reauth_required"
            status = await unauthenticated_client.get(f"{API}/reauth", headers=headers)
            assert status.json() == {"valid_until": None}
        assert await db_session.get(Event, event.id) is not None

    async def test_ending_the_session_elsewhere_ends_the_grace(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
    ) -> None:
        """Ending the session from another device, or a password change,
        revokes the row without a successor, so its token loses the grace."""
        laptop = await _open_session(db_session, test_admin_user)
        headers = auth_headers(test_admin_user, session_id=laptop.session.id)
        assert (await _reauth(unauthenticated_client, headers)).status_code == 200
        event = await make_event(db_session, "Beendet")

        assert (
            await tokens.revoke_all_sessions(db_session, user_id=test_admin_user.id)
            == 1
        )

        response = await _delete(unauthenticated_client, event, headers)
        assert response.status_code == 403, response.text
        assert response.json()["code"] == "admin.reauth_required"

    async def test_reuse_detection_ends_a_stolen_cookies_grace(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
    ) -> None:
        """A copied refresh cookie redeemed elsewhere inherits the grace, but
        only until the real device presents the spent token and every session
        is revoked; then neither side's still-good access token has it."""
        issued = await _open_session(db_session, test_admin_user)
        device = auth_headers(test_admin_user, session_id=issued.session.id)
        assert (await _reauth(unauthenticated_client, device)).status_code == 200
        stolen = await tokens.rotate_refresh_session(
            db_session, raw_token=issued.raw_token
        )
        thief = auth_headers(test_admin_user, session_id=stolen.session.id)
        event = await make_event(db_session, "Gestohlen")

        with pytest.raises(HTTPException) as reused:
            _ = await tokens.rotate_refresh_session(
                db_session, raw_token=issued.raw_token
            )
        assert reused.value.status_code == 401

        for headers in (thief, device):
            response = await _delete(unauthenticated_client, event, headers)
            assert response.status_code == 403, response.text
            assert response.json()["code"] == "admin.reauth_required"
        assert await db_session.get(Event, event.id) is not None

    async def test_rotation_of_an_unconfirmed_session_carries_nothing(
        self, db_session: AsyncSession, test_admin_user: User
    ) -> None:
        issued = await _open_session(db_session, test_admin_user)
        rotated = await tokens.rotate_refresh_session(
            db_session, raw_token=issued.raw_token
        )
        assert rotated.session.reauthenticated_at is None

    async def test_account_without_password(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        auth_headers: AuthHeadersFactory,
    ) -> None:
        admin = await make_user(
            db_session, "Passwortlos Admin", roles=["admin"], password_hash=None
        )
        issued = await _open_session(db_session, admin)
        headers = auth_headers(admin, session_id=issued.session.id)
        event = await make_event(db_session, "Bleibt")

        response = await _reauth(unauthenticated_client, headers, password="egal")
        inline = await _delete(unauthenticated_client, event, headers, password="egal")

        for refused in (response, inline):
            assert refused.status_code == 400
            assert refused.json()["code"] == "auth.no_password_set"
        assert await audit_rows(db_session) == []


@pytest.fixture
def rate_limited(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """The limiter counting for real, from an empty bucket, and emptied after."""
    monkeypatch.setattr(settings, "TESTING", False)
    password_confirm_limiter.reset()
    yield
    password_confirm_limiter.reset()


@pytest.mark.asyncio
@pytest.mark.usefixtures("rate_limited")
async def test_sixth_attempt_in_fifteen_minutes_is_refused(
    unauthenticated_client: AsyncClient,
    db_session: AsyncSession,
    auth_headers: AuthHeadersFactory,
    test_admin_user: User,
) -> None:
    issued = await _open_session(db_session, test_admin_user)
    headers = auth_headers(test_admin_user, session_id=issued.session.id)
    event = await make_event(db_session, "Bleibt")

    # Attempts on /admin/reauth and inline on a critical action count together.
    for attempt in range(5):
        if attempt % 2:
            response = await _reauth(unauthenticated_client, headers, password="falsch")
        else:
            response = await _delete(
                unauthenticated_client, event, headers, password="falsch"
            )
        assert response.status_code == 403, attempt
        assert response.json()["code"] == "admin.password_incorrect"

    # The sixth is refused before the password is looked at, even the right one.
    sixth = await _reauth(unauthenticated_client, headers)

    assert sixth.status_code == 429
    assert sixth.json()["code"] == "auth.rate_limited"
    session_row = await db_session.get(AuthSession, issued.session.id)
    assert session_row is not None
    await db_session.refresh(session_row)
    assert session_row.reauthenticated_at is None
    assert len(await audit_rows(db_session, "reauth.failed")) == 5
