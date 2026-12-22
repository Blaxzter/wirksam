"""The audit rows the existing superadmin endpoints write (spec section 5).

One case per hooked endpoint, asserting the action, the target and the
``details``, plus what must never be in a row: a search text, an address, a
list guest's label. And the sandbox stays invisible to the superadmin on the
user and event routes, with a 404. The owner's delete and transfer routes
refuse a superadmin who does not own the event and write nothing.
"""

import datetime as dt
import json
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.logic.notifications import triggers
from app.logic.shared_lists import guest_quota
from app.models.admin_audit import AdminAudit
from app.models.event import Event
from app.models.shared_list import SharedList
from app.models.task import Task
from app.models.user import User
from tests.fixtures.admin import (
    NOW,
    add_member,
    audit_rows,
    make_event,
    make_user,
    role_of,
)
from tests.fixtures.clock import set_instant
from tests.fixtures.guest_signups import add_shift
from tests.fixtures.sandbox import SandboxSetup
from tests.fixtures.shared_lists import ListGuestFactory
from tests.fixtures.users import TEST_USER_PASSWORD

API = "/api/v1"


@pytest.fixture(autouse=True)
def _quiet_notifications(monkeypatch: pytest.MonkeyPatch) -> None:
    """The user routes queue mails and pushes; none of that is under test."""

    async def nothing(**_: object) -> None:
        return None

    for name in (
        "dispatch_user_suspended",
        "dispatch_user_reinstated",
        "dispatch_user_approved",
        "dispatch_user_rejected",
    ):
        monkeypatch.setattr(triggers, name, nothing)


def _target(row: AdminAudit) -> tuple[str | None, uuid.UUID | None, str | None]:
    return row.target_type, row.target_id, row.target_label


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestUserRoutes:
    async def test_user_list_is_a_deduped_view(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_admin_user: User,
    ) -> None:
        await make_user(db_session, "Clara Such", email="clara@example.org")
        await make_user(db_session, "Clara Zwei", email="clara@example.net")

        # One row shown, but the count is every match, not the page.
        first = await async_client.get(
            f"{API}/users/",
            params={"q": "clara@example", "status_filter": "active", "limit": 1},
        )
        assert first.status_code == 200, first.text
        again = await async_client.get(f"{API}/users/", params={"skip": 0})
        assert again.status_code == 200

        [view] = await audit_rows(db_session)
        assert view.action == "personal_data.viewed"
        assert view.actor_id == test_admin_user.id
        assert _target(view) == ("user_list", None, None)
        assert view.details == {
            "scope": "user_list",
            "status_filter": "active",
            "has_query": True,
            "result_count": 2,
        }
        assert "clara" not in json.dumps(view.details)

    async def test_profile_view(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        user = await make_user(db_session, "Maria Weber")
        other = await make_user(db_session, "Otto Anders")

        async def view(target: User, minutes: int) -> None:
            set_instant(monkeypatch, NOW + dt.timedelta(minutes=minutes))
            response = await async_client.get(f"{API}/users/{target.id}")
            assert response.status_code == 200

        # One per profile within ten minutes, however often it is opened, and
        # another once ten minutes have passed since the logged one.
        for target, minutes in ((user, 0), (user, 9), (other, 9), (user, 11)):
            await view(target, minutes)

        rows = await audit_rows(db_session)
        assert [(_target(r), r.created_at) for r in rows] == [
            (("user", user.id, "M. Weber"), NOW),
            (("user", other.id, "O. Anders"), NOW + dt.timedelta(minutes=9)),
            (("user", user.id, "M. Weber"), NOW + dt.timedelta(minutes=11)),
        ]
        assert all(r.details == {"scope": "user_profile"} for r in rows)

    async def test_create(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        response = await async_client.post(
            f"{API}/users/",
            json={
                "subject": "local|neu",
                "email": "neu@example.org",
                "name": "Nina Neu",
            },
        )
        assert response.status_code == 201, response.text

        [row] = await audit_rows(db_session)
        assert row.action == "user.created"
        assert _target(row) == ("user", uuid.UUID(response.json()["id"]), "N. Neu")
        assert row.details == {}
        assert row.confirmed_by_password is False

    async def test_patch_suspension_message_only(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        """Suspending, reinstating and the platform role are the ``/admin``
        routes' (``test_admin_users.py``); PATCH keeps the message a suspended
        account reads, logged by field name only."""
        user = await make_user(db_session, "Maria Weber", active=False)

        response = await async_client.patch(
            f"{API}/users/{user.id}",
            json={"rejection_reason": "Spam", "is_active": False},
        )
        # Setting a field to what it already is changes nothing.
        unchanged = await async_client.patch(
            f"{API}/users/{user.id}", json={"name": "Maria Weber"}
        )

        assert response.status_code == 200, response.text
        assert unchanged.status_code == 200
        [row] = await audit_rows(db_session)
        assert (row.action, row.reason) == ("user.updated", None)
        assert row.details == {"fields": ["rejection_reason"]}
        assert "Spam" not in json.dumps(row.details)

    async def test_patch_other_fields(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        user = await make_user(db_session, "Maria Weber")

        response = await async_client.patch(
            f"{API}/users/{user.id}",
            json={
                "email": "maria.neu@example.org",
                "theme": "classic",
                "name": "Maria Weber",
            },
        )

        assert response.status_code == 200, response.text
        [row] = await audit_rows(db_session)
        assert row.action == "user.updated"
        assert row.details == {"fields": ["email", "theme"]}
        assert "maria" not in json.dumps(row.details)

    async def test_approve_only_on_change(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        user = await make_user(db_session, "Paul Pending", approval="pending")

        for _ in range(2):
            response = await async_client.post(f"{API}/users/{user.id}/approve")
            assert response.status_code == 200, response.text

        [row] = await audit_rows(db_session)
        assert row.action == "user.approved"
        assert _target(row) == ("user", user.id, "P. Pending")

    async def test_reject(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        user = await make_user(db_session, "Paul Pending", approval="pending")

        response = await async_client.post(
            f"{API}/users/{user.id}/reject", json={"reason": "Unbekannt"}
        )

        assert response.status_code == 200, response.text
        [row] = await audit_rows(db_session)
        assert row.action == "user.rejected"
        assert row.reason == "Unbekannt"
        assert _target(row) == ("user", user.id, "P. Pending")

    async def test_owned_content_is_not_logged(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        user = await make_user(db_session, "Olga Owner")
        response = await async_client.get(f"{API}/users/{user.id}/owned-content")
        assert response.status_code == 200
        assert await audit_rows(db_session) == []

    @pytest.mark.parametrize("kind", ["sandbox", "list_guest"])
    async def test_sandbox_visitor_or_list_guest_is_not_found(
        self, async_client: AsyncClient, db_session: AsyncSession, kind: str
    ) -> None:
        """A sandbox visitor is invisible to everyone. A list guest's id is
        visible through ``/list-guests``, but is no account to manage here, so
        no ``user.*`` row ever carries a guest's name as its label."""
        target = await make_user(
            db_session,
            "Gerda Gast",
            sandbox=kind == "sandbox",
            list_guest=kind == "list_guest",
        )
        url = f"{API}/users/{target.id}"
        attempts = [
            await async_client.get(url),
            await async_client.patch(url, json={"name": "X"}),
            await async_client.post(f"{url}/approve"),
            await async_client.post(f"{url}/reject", json={}),
            await async_client.get(f"{url}/owned-content"),
        ]
        for response in attempts:
            assert response.status_code == 404, response.request.url
            assert response.json()["code"] == "user.not_found"
        await db_session.refresh(target)
        assert target.name == "Gerda Gast"
        assert await audit_rows(db_session) == []

    async def test_overlong_reasons_are_cut_to_fit(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        """A rejection reason may be 1000 characters; the audit column holds
        500, and the action must not fail over it."""
        rejected = await make_user(db_session, "Paul Pending", approval="pending")

        reject = await async_client.post(
            f"{API}/users/{rejected.id}/reject", json={"reason": "r" * 1000}
        )

        assert reject.status_code == 200, reject.text
        await db_session.refresh(rejected)
        assert rejected.rejection_reason == "r" * 1000
        [row] = await audit_rows(db_session)
        assert row.action == "user.rejected"
        assert row.reason == "r" * 499 + "…"


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestEventRoutes:
    async def test_featured(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        event = await make_event(
            db_session, "Hervorgehoben", owner=await make_user(db_session, "O O")
        )

        for on in (True, True, False):
            response = await async_client.patch(
                f"{API}/events/{event.id}/featured", json={"is_featured": on}
            )
            assert response.status_code == 200, response.text

        rows = await audit_rows(db_session)
        assert [r.action for r in rows] == ["event.featured", "event.unfeatured"]
        assert all(_target(r) == ("event", event.id, "Hervorgehoben") for r in rows)

    async def test_featured_sandbox_is_refused_unlogged(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_sandbox: SandboxSetup,
    ) -> None:
        # The refusals themselves are ``test_sandbox_visibility.py``'s.
        for on in (True, False):
            response = await async_client.patch(
                f"{API}/events/{test_sandbox.event.id}/featured",
                json={"is_featured": on},
            )
            assert response.status_code == 422, on
        assert await audit_rows(db_session) == []

    async def test_overlong_event_name_is_cut_to_fit(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        """An event's name has no length limit; the audit label holds 200, and
        featuring or deleting the event must not fail over it."""
        name = "Sommerfest " + "x" * 300
        event = await make_event(
            db_session, name, owner=await make_user(db_session, "O O")
        )
        event_id = event.id

        featured = await async_client.patch(
            f"{API}/events/{event_id}/featured", json={"is_featured": True}
        )
        deleted = await async_client.request(
            "DELETE",
            f"{API}/admin/events/{event_id}",
            json={"reason": "Doppelt", "password": TEST_USER_PASSWORD},
        )

        assert featured.status_code == 200, featured.text
        assert deleted.status_code == 204, deleted.text
        rows = await audit_rows(db_session)
        assert [r.action for r in rows] == ["event.featured", "event.deleted"]
        assert all(r.target_label == name[:199] + "…" for r in rows)

    @pytest.mark.parametrize("own_role", [None, "admin", "member"])
    async def test_delete_someone_elses_event_is_refused(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_admin_user: User,
        own_role: str | None,
    ) -> None:
        """The owner's route is not the superadmin's: no reason, no password.
        Refused before anything is written, whatever the superadmin's own
        place in the event."""
        owner = await make_user(db_session, "Olga Owner")
        event = await make_event(db_session, "Fremdes Fest", owner=owner)
        if own_role is not None:
            await add_member(db_session, event, test_admin_user, own_role)
        event_id = event.id

        response = await async_client.delete(f"{API}/events/{event_id}")

        assert response.status_code == 403, response.text
        assert response.json()["code"] == "event.admin_route_required"
        assert f"DELETE {API}/admin/events/{event_id}" in response.json()["detail"]
        assert await db_session.get(Event, event_id, populate_existing=True)
        assert await role_of(db_session, event, owner) == "owner"
        assert await role_of(db_session, event, test_admin_user) == own_role
        assert await audit_rows(db_session) == []

    async def test_owner_superadmin_deleting_own_event_is_not_logged(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
    ) -> None:
        # ``test_event`` is owned by the superadmin: that is just its owner.
        response = await async_client.delete(f"{API}/events/{test_event.id}")
        assert response.status_code == 204, response.text
        assert await audit_rows(db_session) == []

    async def test_delete_sandbox_is_not_found(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_sandbox: SandboxSetup,
    ) -> None:
        response = await async_client.delete(f"{API}/events/{test_sandbox.event.id}")
        assert response.status_code == 404
        assert await db_session.get(Event, test_sandbox.event.id) is not None
        assert await audit_rows(db_session) == []

    @pytest.mark.parametrize("own_role", [None, "admin", "member"])
    async def test_transfer_someone_elses_event_is_refused(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_admin_user: User,
        own_role: str | None,
    ) -> None:
        owner = await make_user(db_session, "Olga Owner")
        heir = await make_user(db_session, "Theo Ziel")
        event = await make_event(db_session, "Fremdes Fest", owner=owner)
        await add_member(db_session, event, heir)
        if own_role is not None:
            await add_member(db_session, event, test_admin_user, own_role)

        response = await async_client.post(
            f"{API}/events/{event.id}/transfer-ownership",
            json={"new_owner_id": str(heir.id)},
        )

        assert response.status_code == 403, response.text
        assert response.json()["code"] == "event.admin_route_required"
        assert f"POST {API}/admin/events/{event.id}/owner" in response.json()["detail"]
        assert await role_of(db_session, event, owner) == "owner"
        assert await role_of(db_session, event, heir) == "member"
        assert await role_of(db_session, event, test_admin_user) == own_role
        await db_session.refresh(event)
        assert event.created_by_id == owner.id
        assert await audit_rows(db_session) == []

    async def test_owner_superadmin_transferring_own_event_is_not_logged(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_admin_user: User,
        test_event_admin_user: User,
    ) -> None:
        response = await async_client.post(
            f"{API}/events/{test_event.id}/transfer-ownership",
            json={"new_owner_id": str(test_event_admin_user.id)},
        )
        assert response.status_code == 200, response.text
        assert await role_of(db_session, test_event, test_event_admin_user) == "owner"
        assert await role_of(db_session, test_event, test_admin_user) == "admin"
        assert await audit_rows(db_session) == []

    async def test_transfer_sandbox_is_not_found(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_sandbox: SandboxSetup,
    ) -> None:
        response = await async_client.post(
            f"{API}/events/{test_sandbox.event.id}/transfer-ownership",
            json={"new_owner_id": str(test_sandbox.guest.id)},
        )
        assert response.status_code == 404
        assert await audit_rows(db_session) == []


@pytest.mark.asyncio
class TestOwnerRoutesAsOrdinaryOwner:
    async def test_owner_deleting_their_event_is_not_logged(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_user: User,
    ) -> None:
        event = await make_event(db_session, "Meins", owner=test_user)
        response = await async_client.delete(f"{API}/events/{event.id}")
        assert response.status_code == 204, response.text
        assert await audit_rows(db_session) == []

    async def test_stranger_gets_404_on_a_private_event(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_private_event: Event,
    ) -> None:
        # ``test_user`` is not in it: it does not exist for them.
        deleted = await async_client.delete(f"{API}/events/{test_private_event.id}")
        moved = await async_client.post(
            f"{API}/events/{test_private_event.id}/transfer-ownership",
            json={"new_owner_id": str(uuid.uuid4())},
        )
        assert deleted.status_code == 404
        assert moved.status_code == 404


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
class TestListGuestRoutes:
    async def test_search_export_and_erase(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_shared_list: SharedList,
        test_task: Task,
        make_list_guest: ListGuestFactory,
    ) -> None:
        shift = await add_shift(db_session, test_task)
        hanna = await make_list_guest(
            test_shared_list,
            name="Hanna Lind",
            email="hanna@example.org",
            phone="+49 30 1234",
            shifts=[shift],
        )
        guest_id = hanna.user.id

        for _ in range(2):
            found = await async_client.get(f"{API}/list-guests", params={"q": "hanna"})
            assert found.status_code == 200, found.text
        exported = await async_client.get(f"{API}/list-guests/{guest_id}")
        assert exported.status_code == 200, exported.text
        erased = await async_client.post(
            f"{API}/admin/list-guests/{guest_id}/erase",
            json={"reason": "Auskunftsersuchen", "password": TEST_USER_PASSWORD},
        )
        assert erased.status_code == 204, erased.text

        search, export, erase = await audit_rows(db_session)
        assert search.action == "personal_data.viewed"
        assert _target(search) == (None, None, None)
        assert search.details == {"scope": "list_guest_search", "result_count": 1}
        assert export.action == "personal_data.viewed"
        assert _target(export) == ("list_guest", guest_id, None)
        assert export.details == {"scope": "list_guest_export"}
        assert erase.action == "list_guest.erased"
        assert _target(erase) == ("list_guest", guest_id, None)
        assert erase.reason == "Auskunftsersuchen"
        assert erase.confirmed_by_password is True
        assert erase.details == {"reauth": "password"}

        raw = json.dumps(
            [[r.details, r.target_label, r.reason] for r in (search, export, erase)]
        ).lower()
        for personal in ("hanna", "lind", "1234", "example.org"):
            assert personal not in raw

    async def test_lift_mail_suppression(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        await guest_quota.suppress(db_session, address="nina@example.org")

        response = await async_client.post(
            f"{API}/list-guests/mail-suppressions/lift",
            json={"email": "nina@example.org"},
        )

        assert response.status_code == 204, response.text
        [row] = await audit_rows(db_session)
        assert row.action == "list_guest.mail_suppression_lifted"
        assert _target(row) == (None, None, None)
        assert row.details == {}
        assert "nina" not in json.dumps(row.details)


@pytest.mark.asyncio
class TestReporting:
    @pytest.mark.usefixtures("as_admin")
    async def test_superadmin_views_are_logged(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        params = {"date_from": "2026-06-01", "date_to": "2026-06-30"}
        for _ in range(2):
            overview = await async_client.get(
                f"{API}/reporting/overview", params=params
            )
            assert overview.status_code == 200, overview.text
        export = await async_client.get(f"{API}/reporting/export")
        assert export.status_code == 200, export.text

        rows = await audit_rows(db_session)
        assert [(r.action, _target(r), r.details) for r in rows] == [
            (
                "personal_data.viewed",
                ("report", None, None),
                {
                    "scope": "reporting_overview",
                    "date_from": "2026-06-01",
                    "date_to": "2026-06-30",
                },
            ),
            (
                "personal_data.viewed",
                ("report", None, None),
                {"scope": "reporting_export", "date_from": None, "date_to": None},
            ),
        ]

    @pytest.mark.usefixtures("as_event_admin", "test_event")
    async def test_event_admin_views_are_not_logged(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        response = await async_client.get(f"{API}/reporting/overview")
        assert response.status_code == 200
        assert await audit_rows(db_session) == []
