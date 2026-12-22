"""The superadmin's critical actions on accounts and list guests, under ``/admin``.

Suspend, reinstate, the platform role, deleting an account, handing on what it
created, and erasing a list guest: each needs a reason and, without a recent
confirmation on this device, the password. Requests go through
``async_client`` under ``as_admin``, which carries no session, so there is
never a grace there; ``TestGrace`` uses real tokens for that. Also here: what
the older ``/users`` routes still do (PATCH and POST refuse the two critical
fields, the three removed routes are gone).
"""

import datetime as dt
import json
import uuid

import pytest
from httpx import AsyncClient, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.logic.auth import tokens
from app.logic.notifications import triggers
from app.models.event import Event
from app.models.shared_list import SharedList
from app.models.shift import Shift
from app.models.user import User
from tests.fixtures.admin import NOW, audit_rows, make_event, make_user
from tests.fixtures.auth import AuthHeadersFactory
from tests.fixtures.clock import set_instant
from tests.fixtures.sandbox import SandboxSetup
from tests.fixtures.shared_lists import ListGuestFactory
from tests.fixtures.users import TEST_USER_PASSWORD

API = "/api/v1/admin"
REASON = "Meldung von drei Veranstaltungen"


@pytest.fixture(autouse=True)
def _frozen(monkeypatch: pytest.MonkeyPatch) -> None:
    set_instant(monkeypatch, NOW)


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict[str, object]]]:
    """The suspension and reinstatement notifications, recorded, not sent."""
    calls: list[tuple[str, dict[str, object]]] = []

    def spy(name: str):
        async def record(**kwargs: object) -> None:
            calls.append((name, kwargs))

        return record

    for name in ("dispatch_user_suspended", "dispatch_user_reinstated"):
        monkeypatch.setattr(triggers, name, spy(name))
    return calls


def _body(
    password: str | None = TEST_USER_PASSWORD, **extra: object
) -> dict[str, object]:
    body: dict[str, object] = {"reason": REASON, **extra}
    if password is not None:
        body["password"] = password
    return body


async def _call(
    client: AsyncClient,
    action: str,
    user_id: uuid.UUID,
    *,
    password: str | None = TEST_USER_PASSWORD,
    headers: dict[str, str] | None = None,
    **extra: object,
) -> Response:
    """One of the five account actions on ``user_id``."""
    method, path = {
        "suspend": ("POST", f"/users/{user_id}/suspend"),
        "reinstate": ("POST", f"/users/{user_id}/reinstate"),
        "platform-admin": ("PUT", f"/users/{user_id}/platform-admin"),
        "transfer": ("POST", f"/users/{user_id}/transfer-ownership"),
        "delete": ("DELETE", f"/users/{user_id}"),
    }[action]
    if action == "platform-admin":
        extra.setdefault("is_admin", True)
    if action == "transfer":
        extra.setdefault("to_user_id", str(uuid.uuid4()))
    return await client.request(
        method, f"{API}{path}", json=_body(password, **extra), headers=headers
    )


ACTIONS = ["suspend", "reinstate", "platform-admin", "transfer", "delete"]


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin", "sent")
class TestGate:
    @pytest.mark.parametrize("action", ACTIONS)
    @pytest.mark.parametrize("kind", ["sandbox", "list_guest", "missing"])
    async def test_not_an_account_here_is_404_before_the_password(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        action: str,
        kind: str,
    ) -> None:
        if kind == "missing":
            target_id = uuid.uuid4()
        else:
            target = await make_user(
                db_session,
                "Gerda Gast",
                sandbox=kind == "sandbox",
                list_guest=kind == "list_guest",
            )
            target_id = target.id

        # Without a password: the 404 comes first.
        response = await _call(async_client, action, target_id, password=None)

        assert response.status_code == 404, response.text
        assert response.json()["code"] == "user.not_found"
        assert await audit_rows(db_session) == []

    @pytest.mark.parametrize("action", ["suspend", "revoke", "delete"])
    async def test_own_account_is_refused_before_the_password(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_admin_user: User,
        action: str,
    ) -> None:
        """The last superadmin cannot lock the platform out."""
        if action == "revoke":
            response = await _call(
                async_client,
                "platform-admin",
                test_admin_user.id,
                password=None,
                is_admin=False,
            )
        else:
            response = await _call(
                async_client, action, test_admin_user.id, password=None
            )

        assert response.status_code == 409, response.text
        assert response.json()["code"] == "admin.self_target"
        await db_session.refresh(test_admin_user)
        assert test_admin_user.is_active
        assert test_admin_user.is_admin
        assert await audit_rows(db_session) == []

    @pytest.mark.parametrize("action", ACTIONS)
    @pytest.mark.parametrize(
        ("password", "code"),
        [(None, "admin.reauth_required"), ("falsch", "admin.password_incorrect")],
    )
    async def test_without_the_right_password_nothing_changes(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        action: str,
        password: str | None,
        code: str,
    ) -> None:
        target = await make_user(
            db_session,
            "Maria Weber",
            active=action != "reinstate",
            roles=["admin"] if action == "platform-admin" else (),
        )
        heir = await make_user(db_session, "Erik Erbe")
        event = await make_event(db_session, "Bleibt", owner=target)
        before = (target.is_active, list(target.roles))

        response = await _call(
            async_client,
            action,
            target.id,
            password=password,
            is_admin=False,
            to_user_id=str(heir.id),
            transfer_to_user_id=str(heir.id),
        )

        assert response.status_code == 403, response.text
        assert response.json()["code"] == code
        await db_session.refresh(target)
        await db_session.refresh(event)
        assert (target.is_active, list(target.roles)) == before
        assert event.created_by_id == target.id
        assert [r.action for r in await audit_rows(db_session)] == (
            ["reauth.failed"] if password else []
        )

    async def test_a_reason_is_required(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        target = await make_user(db_session, "Maria Weber")
        response = await async_client.post(
            f"{API}/users/{target.id}/suspend",
            json={"reason": "  a ", "password": TEST_USER_PASSWORD},
        )
        assert response.status_code == 422
        await db_session.refresh(target)
        assert target.is_active is True


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestSuspendAndReinstate:
    async def test_suspend_with_a_message(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        sent: list[tuple[str, dict[str, object]]],
    ) -> None:
        target = await make_user(db_session, "Maria Weber")

        response = await _call(
            async_client, "suspend", target.id, message="  Bitte melde dich bei uns.  "
        )

        assert response.status_code == 200, response.text
        assert response.json()["is_active"] is False
        assert response.json()["rejection_reason"] == "Bitte melde dich bei uns."
        assert sent == [
            (
                "dispatch_user_suspended",
                {"user_id": target.id, "reason": "Bitte melde dich bei uns."},
            )
        ]
        [row] = await audit_rows(db_session)
        assert row.action == "user.suspended"
        assert (row.target_type, row.target_id, row.target_label) == (
            "user",
            target.id,
            "M. Weber",
        )
        # The admin's reason; the message the person reads is a value, not logged.
        assert row.reason == REASON
        assert row.confirmed_by_password is True
        assert row.details == {"reauth": "password", "notified": True}
        assert "melde" not in json.dumps(row.details)

    @pytest.mark.parametrize("message", [None, "   "])
    async def test_suspend_without_a_message_sends_nothing(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        sent: list[tuple[str, dict[str, object]]],
        message: str | None,
    ) -> None:
        target = await make_user(db_session, "Maria Weber")

        response = await _call(async_client, "suspend", target.id, message=message)

        assert response.status_code == 200, response.text
        assert response.json()["rejection_reason"] is None
        assert sent == []
        [row] = await audit_rows(db_session)
        assert row.details == {"reauth": "password", "notified": False}

    async def test_suspending_a_suspended_account_writes_nothing(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        sent: list[tuple[str, dict[str, object]]],
    ) -> None:
        target = await make_user(db_session, "Maria Weber", active=False)

        response = await _call(async_client, "suspend", target.id, message="Neu")

        assert response.status_code == 200, response.text
        assert sent == []
        assert await audit_rows(db_session) == []

    async def test_reinstate(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        sent: list[tuple[str, dict[str, object]]],
    ) -> None:
        target = await make_user(db_session, "Maria Weber", active=False)
        target.rejection_reason = "Spam"
        await db_session.flush()

        response = await _call(async_client, "reinstate", target.id)
        again = await _call(async_client, "reinstate", target.id)

        assert response.status_code == 200, response.text
        assert again.status_code == 200
        assert response.json()["is_active"] is True
        assert response.json()["rejection_reason"] is None
        assert sent == [("dispatch_user_reinstated", {"user_id": target.id})]
        [row] = await audit_rows(db_session)
        assert row.action == "user.reinstated"
        assert row.reason == REASON
        assert row.details == {"reauth": "password"}


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestPlatformAdmin:
    async def test_grant_then_revoke_and_no_op(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        target = await make_user(db_session, "Maria Weber", roles=["user"])

        granted = await _call(async_client, "platform-admin", target.id, is_admin=True)
        unchanged = await _call(
            async_client, "platform-admin", target.id, is_admin=True
        )
        revoked = await _call(async_client, "platform-admin", target.id, is_admin=False)

        assert granted.status_code == 200, granted.text
        assert granted.json()["roles"] == ["user", "admin"]
        assert unchanged.status_code == 200
        assert revoked.json()["roles"] == ["user"]
        rows = await audit_rows(db_session)
        assert [(r.action, r.reason, r.details) for r in rows] == [
            ("user.admin_granted", REASON, {"reauth": "password"}),
            ("user.admin_revoked", REASON, {"reauth": "password"}),
        ]
        assert all(r.confirmed_by_password for r in rows)


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestDeleteAndTransfer:
    async def test_delete(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        target = await make_user(db_session, "Dora Delete")
        target_id = target.id

        response = await _call(async_client, "delete", target_id)

        assert response.status_code == 204, response.text
        assert await db_session.get(User, target_id) is None
        [row] = await audit_rows(db_session)
        assert row.action == "user.deleted"
        assert (row.target_id, row.target_label) == (target_id, "D. Delete")
        assert row.reason == REASON
        assert row.confirmed_by_password is True
        assert row.details == {"reauth": "password", "transferred_to": None}

    async def test_delete_refused_while_content_is_owned(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        target = await make_user(db_session, "Olga Owner")
        await make_event(db_session, "Erbstück", owner=target)

        # Without a password: the refusal comes before it is asked for.
        response = await _call(async_client, "delete", target.id, password=None)

        assert response.status_code == 409
        assert response.json()["code"] == "user.owns_content"
        assert await db_session.get(User, target.id) is not None
        assert [r.action for r in await audit_rows(db_session)] == []

    async def test_delete_with_transfer(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        target = await make_user(db_session, "Olga Owner")
        heir = await make_user(db_session, "Erik Erbe")
        event = await make_event(db_session, "Erbstück", owner=target)

        response = await _call(
            async_client, "delete", target.id, transfer_to_user_id=str(heir.id)
        )

        assert response.status_code == 204, response.text
        await db_session.refresh(event)
        assert event.created_by_id == heir.id
        [row] = await audit_rows(db_session)
        assert row.details == {"reauth": "password", "transferred_to": str(heir.id)}

    async def test_transfer(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        source = await make_user(db_session, "Olga Owner")
        heir = await make_user(db_session, "Theo Ziel")
        await make_event(db_session, "Erstes", owner=source)
        await make_event(db_session, "Zweites", owner=source)

        response = await _call(
            async_client, "transfer", source.id, to_user_id=str(heir.id)
        )

        assert response.status_code == 200, response.text
        assert response.json() == {"events_transferred": 2, "tasks_transferred": 0}
        [row] = await audit_rows(db_session)
        assert row.action == "user.content_transferred"
        assert (row.target_id, row.target_label) == (source.id, "O. Owner")
        assert row.reason == REASON
        assert row.details == {
            "reauth": "password",
            "to_user_id": str(heir.id),
            "to_label": "T. Ziel",
            "events": 2,
            "tasks": 0,
        }

    async def test_target_must_be_a_usable_account(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_sandbox: SandboxSetup,
        test_shared_list: SharedList,
        make_list_guest: ListGuestFactory,
    ) -> None:
        """Neither a sandbox visitor (whose purge would cascade to the events),
        nor a list guest, nor an unapproved account can take content over,
        whether by transfer or on delete. Each is refused before the password
        is asked for, so none spends one."""
        source = await make_user(db_session, "Olga Owner")
        event = await make_event(db_session, "Bleibt bei Olga", owner=source)
        guest = (await make_list_guest(test_shared_list, name="Gerda Gast")).user
        pending = await make_user(db_session, "Paul Pending", approval="pending")
        refusals = [
            (test_sandbox.guest, 404, "user.transfer_target_not_found"),
            (guest, 404, "user.transfer_target_not_found"),
            (pending, 400, "user.transfer_target_inactive"),
            (source, 400, "user.transfer_same_user"),
        ]

        for target, status, code in refusals:
            moved = await _call(
                async_client,
                "transfer",
                source.id,
                password=None,
                to_user_id=str(target.id),
            )
            deleted = await _call(
                async_client,
                "delete",
                source.id,
                password=None,
                transfer_to_user_id=str(target.id),
            )
            for response in (moved, deleted):
                assert response.status_code == status, response.text
                assert response.json()["code"] == code

        await db_session.refresh(event)
        assert event.created_by_id == source.id
        assert await audit_rows(db_session) == []


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestEraseListGuest:
    async def test_erase(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_shared_list: SharedList,
        make_list_guest: ListGuestFactory,
        test_shift: Shift,
    ) -> None:
        signed = await make_list_guest(
            test_shared_list,
            name="Kai Klar",
            email="kai@example.org",
            shifts=[test_shift],
        )
        guest_id = signed.user.id

        response = await async_client.post(
            f"{API}/list-guests/{guest_id}/erase", json=_body()
        )

        assert response.status_code == 204, response.text
        export = await async_client.get(f"/api/v1/list-guests/{guest_id}")
        assert export.json()["erased"] is True
        erase = (await audit_rows(db_session, "list_guest.erased"))[0]
        assert (erase.target_type, erase.target_id, erase.target_label) == (
            "list_guest",
            guest_id,
            None,
        )
        assert erase.reason == REASON
        assert erase.confirmed_by_password is True
        assert erase.details == {"reauth": "password"}
        assert "kai" not in json.dumps(erase.details).lower()

    async def test_not_a_guest_is_404_before_the_password(
        self, async_client: AsyncClient, db_session: AsyncSession, test_user: User
    ) -> None:
        for guest_id in (test_user.id, uuid.uuid4()):
            response = await async_client.post(
                f"{API}/list-guests/{guest_id}/erase", json=_body(password=None)
            )
            assert response.status_code == 404
            assert response.json()["code"] == "guest_signup.not_found"
        assert await audit_rows(db_session) == []

    async def test_a_demo_guest_is_404_before_the_password(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_shared_list: SharedList,
        make_list_guest: ListGuestFactory,
    ) -> None:
        """A demo's lists take sign-ups too, but no sandbox row exists under
        ``/admin``, and the guest's id must not outlive the demo in the log."""
        signed = await make_list_guest(test_shared_list, email="demo@example.org")
        event = await db_session.get(Event, test_shared_list.event_id)
        assert event is not None
        event.is_sandbox = True
        await db_session.flush()

        response = await async_client.post(
            f"{API}/list-guests/{signed.user.id}/erase", json=_body(password=None)
        )

        assert response.status_code == 404
        assert response.json()["code"] == "guest_signup.not_found"
        assert await audit_rows(db_session) == []

    async def test_without_password_nothing_is_erased(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_shared_list: SharedList,
        make_list_guest: ListGuestFactory,
    ) -> None:
        signed = await make_list_guest(test_shared_list, email="lea@example.org")

        response = await async_client.post(
            f"{API}/list-guests/{signed.user.id}/erase", json=_body(password=None)
        )

        assert response.status_code == 403
        assert response.json()["code"] == "admin.reauth_required"
        export = await async_client.get(f"/api/v1/list-guests/{signed.user.id}")
        assert export.json()["erased"] is False


@pytest.mark.asyncio
class TestGrace:
    async def test_a_recent_confirmation_stands_in_for_the_password(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
        auth_headers: AuthHeadersFactory,
        test_admin_user: User,
        sent: list[tuple[str, dict[str, object]]],
    ) -> None:
        issued = await tokens.issue_refresh_session(
            db_session, user_id=test_admin_user.id
        )
        headers = auth_headers(test_admin_user, session_id=issued.session.id)
        confirmed = await unauthenticated_client.post(
            f"{API}/reauth", json={"password": TEST_USER_PASSWORD}, headers=headers
        )
        assert confirmed.status_code == 200, confirmed.text
        target = await make_user(db_session, "Maria Weber")
        set_instant(monkeypatch, NOW + dt.timedelta(minutes=9))

        response = await _call(
            unauthenticated_client, "suspend", target.id, password=None, headers=headers
        )

        assert response.status_code == 200, response.text
        [row] = await audit_rows(db_session, "user.suspended")
        assert row.confirmed_by_password is True
        assert row.details["reauth"] == "grace"
        assert sent == []


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin", "sent")
class TestOlderRoutes:
    @pytest.mark.parametrize(
        "body",
        [
            {"is_active": False},
            {"roles": ["admin"]},
            {"name": "Neu", "is_active": False, "rejection_reason": "Spam"},
            {"is_active": None},
            {"roles": None},
        ],
    )
    async def test_patch_refuses_a_critical_change(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        body: dict[str, object],
    ) -> None:
        target = await make_user(db_session, "Maria Weber")

        response = await async_client.patch(f"/api/v1/users/{target.id}", json=body)

        assert response.status_code == 422
        assert response.json()["code"] == "user.critical_field"
        await db_session.refresh(target)
        assert (target.is_active, target.roles, target.name) == (
            True,
            [],
            "Maria Weber",
        )
        assert await audit_rows(db_session) == []

    @pytest.mark.parametrize("own", [False, True])
    async def test_patch_refuses_a_new_address_for_an_administrator(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_admin_user: User,
        own: bool,
    ) -> None:
        """Whoever holds the address can reset the password, and with it pass
        every confirmation."""
        target = (
            test_admin_user
            if own
            else await make_user(db_session, "Ada Admin", roles=["admin"])
        )
        before = target.email

        response = await async_client.patch(
            f"/api/v1/users/{target.id}", json={"email": "neu@example.org"}
        )

        assert response.status_code == 422
        assert response.json()["code"] == "user.critical_field"
        await db_session.refresh(target)
        assert target.email == before
        assert await audit_rows(db_session) == []

    async def test_patch_changes_the_address_of_anyone_else(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        target = await make_user(db_session, "Maria Weber")
        admin = await make_user(db_session, "Ada Admin", roles=["admin"])

        moved = await async_client.patch(
            f"/api/v1/users/{target.id}", json={"email": "maria.neu@example.org"}
        )
        same = await async_client.patch(
            f"/api/v1/users/{admin.id}", json={"email": admin.email, "name": "Ada"}
        )

        assert moved.status_code == 200, moved.text
        assert moved.json()["email"] == "maria.neu@example.org"
        assert same.status_code == 200, same.text

    async def test_patch_accepts_the_current_values(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        """A form that sends the whole object keeps working."""
        target = await make_user(db_session, "Maria Weber", roles=["admin", "user"])

        response = await async_client.patch(
            f"/api/v1/users/{target.id}",
            json={"is_active": True, "roles": ["user", "admin"], "name": "Maria Lang"},
        )

        assert response.status_code == 200, response.text
        [row] = await audit_rows(db_session)
        assert row.action == "user.updated"
        assert row.details == {"fields": ["name", "roles"]}

    async def test_patch_message_of_a_suspended_account_notifies_once(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        sent: list[tuple[str, dict[str, object]]],
    ) -> None:
        target = await make_user(db_session, "Maria Weber", active=False)

        first = await async_client.patch(
            f"/api/v1/users/{target.id}", json={"rejection_reason": "Spam"}
        )
        second = await async_client.patch(
            f"/api/v1/users/{target.id}", json={"rejection_reason": "Mehr Spam"}
        )

        assert first.status_code == 200, first.text
        assert second.status_code == 200
        assert sent == [
            ("dispatch_user_suspended", {"user_id": target.id, "reason": "Spam"})
        ]

    async def test_patch_message_of_an_active_account_sends_nothing(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        sent: list[tuple[str, dict[str, object]]],
    ) -> None:
        target = await make_user(db_session, "Maria Weber")
        response = await async_client.patch(
            f"/api/v1/users/{target.id}", json={"rejection_reason": "Hinweis"}
        )
        assert response.status_code == 200
        assert sent == []

    async def test_create_refuses_the_admin_role(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        response = await async_client.post(
            "/api/v1/users/",
            json={
                "subject": "local|neu",
                "email": "neu@example.org",
                "roles": ["admin"],
            },
        )
        assert response.status_code == 422
        assert response.json()["code"] == "user.critical_field"
        assert await audit_rows(db_session) == []

    async def test_the_removed_routes_are_gone(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_shared_list: SharedList,
        make_list_guest: ListGuestFactory,
    ) -> None:
        target = await make_user(db_session, "Dora Delete")
        heir = await make_user(db_session, "Erik Erbe")
        guest = await make_list_guest(test_shared_list, email="mo@example.org")

        deleted = await async_client.delete(f"/api/v1/users/{target.id}")
        moved = await async_client.post(
            f"/api/v1/users/{target.id}/transfer-ownership",
            json={"target_user_id": str(heir.id)},
        )
        erased = await async_client.post(f"/api/v1/list-guests/{guest.user.id}/erase")

        assert deleted.status_code == 405
        assert moved.status_code in (404, 405)
        assert erased.status_code in (404, 405)
        assert await db_session.get(User, target.id) is not None
        assert await audit_rows(db_session) == []
