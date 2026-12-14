"""The audit rows the existing superadmin endpoints write (spec section 5).

One case per hooked endpoint, asserting the action, the target and the
``details``, plus what must never be in a row: a search text, an address, a
list guest's label. And the sandbox stays invisible to the superadmin on the
user and event routes, with a 404.
"""

import json
import re
import uuid
from pathlib import Path
from typing import get_args

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

import app as app_package
from app.logic.admin.audit import AdminAuditAction, ViewScope
from app.logic.notifications import triggers
from app.logic.shared_lists import guest_quota
from app.models.admin_audit import AdminAudit
from app.models.event import Event
from app.models.shared_list import SharedList
from app.models.task import Task
from app.models.user import User
from tests.fixtures.admin import add_member, audit_rows, make_event, make_user
from tests.fixtures.guest_signups import add_shift
from tests.fixtures.sandbox import SandboxSetup
from tests.fixtures.shared_lists import ListGuestFactory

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

        first = await async_client.get(
            f"{API}/users/", params={"q": "clara@example", "status_filter": "active"}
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
            "result_count": 1,
        }
        assert "clara" not in json.dumps(view.details)

    async def test_profile_view(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        user = await make_user(db_session, "Maria Weber")
        other = await make_user(db_session, "Otto Anders")

        for _ in range(2):
            assert (await async_client.get(f"{API}/users/{user.id}")).status_code == 200
        assert (await async_client.get(f"{API}/users/{other.id}")).status_code == 200

        rows = await audit_rows(db_session)
        # One per profile within ten minutes, however often it is opened.
        assert [_target(r) for r in rows] == [
            ("user", user.id, "M. Weber"),
            ("user", other.id, "O. Anders"),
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
                "roles": ["admin"],
            },
        )
        assert response.status_code == 201, response.text

        [row] = await audit_rows(db_session)
        assert row.action == "user.created"
        assert _target(row) == ("user", uuid.UUID(response.json()["id"]), "N. Neu")
        assert row.details == {"admin": True}
        assert row.confirmed_by_password is False

    async def test_patch_roles_and_name(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        user = await make_user(db_session, "Maria Weber")

        response = await async_client.patch(
            f"{API}/users/{user.id}",
            json={"roles": ["admin"], "name": "Maria Weber-Lang"},
        )

        assert response.status_code == 200, response.text
        rows = await audit_rows(db_session)
        assert [(r.action, r.details) for r in rows] == [
            ("user.admin_granted", {}),
            ("user.updated", {"fields": ["name"]}),
        ]
        assert all(_target(r) == ("user", user.id, "M. Weber-Lang") for r in rows)
        # Values never: neither the old nor the new name.
        assert "Weber" not in json.dumps([r.details for r in rows])

    async def test_patch_suspend_reinstate_and_revoke(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        user = await make_user(db_session, "Maria Weber", roles=["admin"])

        suspended = await async_client.patch(
            f"{API}/users/{user.id}",
            json={"is_active": False, "rejection_reason": "Spam"},
        )
        assert suspended.status_code == 200, suspended.text
        reinstated = await async_client.patch(
            f"{API}/users/{user.id}", json={"is_active": True, "rejection_reason": None}
        )
        assert reinstated.status_code == 200
        revoked = await async_client.patch(f"{API}/users/{user.id}", json={"roles": []})
        assert revoked.status_code == 200
        # Setting a field to what it already is changes nothing.
        unchanged = await async_client.patch(
            f"{API}/users/{user.id}", json={"name": "Maria Weber"}
        )
        assert unchanged.status_code == 200

        rows = await audit_rows(db_session)
        assert [(r.action, r.reason, r.details) for r in rows] == [
            ("user.suspended", "Spam", {}),
            ("user.reinstated", None, {}),
            ("user.admin_revoked", None, {}),
        ]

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

    async def test_transfer_ownership(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        source = await make_user(db_session, "Olga Owner")
        target = await make_user(db_session, "Theo Ziel")
        await make_event(db_session, "Erstes", owner=source)
        await make_event(db_session, "Zweites", owner=source)

        response = await async_client.post(
            f"{API}/users/{source.id}/transfer-ownership",
            json={"target_user_id": str(target.id)},
        )

        assert response.status_code == 200, response.text
        [row] = await audit_rows(db_session)
        assert row.action == "user.content_transferred"
        assert _target(row) == ("user", source.id, "O. Owner")
        assert row.details == {
            "to_user_id": str(target.id),
            "to_label": "T. Ziel",
            "events": 2,
            "tasks": 0,
        }

    async def test_delete(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        user = await make_user(db_session, "Dora Delete")
        user_id = user.id

        response = await async_client.delete(f"{API}/users/{user_id}")

        assert response.status_code == 200, response.text
        assert await db_session.get(User, user_id) is None
        [row] = await audit_rows(db_session)
        assert row.action == "user.deleted"
        assert _target(row) == ("user", user_id, "D. Delete")
        assert row.details == {"transferred_to": None}

    async def test_delete_with_transfer(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        user = await make_user(db_session, "Dora Delete")
        heir = await make_user(db_session, "Erik Erbe")
        await make_event(db_session, "Erbstück", owner=user)

        response = await async_client.delete(
            f"{API}/users/{user.id}", params={"transfer_to_user_id": str(heir.id)}
        )

        assert response.status_code == 200, response.text
        [row] = await audit_rows(db_session)
        assert row.action == "user.deleted"
        assert row.details == {"transferred_to": str(heir.id)}

    async def test_sandbox_user_is_not_found(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_sandbox: SandboxSetup,
    ) -> None:
        visitor = test_sandbox.guest
        heir = await make_user(db_session, "Erik Erbe")
        attempts = [
            await async_client.get(f"{API}/users/{visitor.id}"),
            await async_client.patch(f"{API}/users/{visitor.id}", json={"name": "X"}),
            await async_client.post(f"{API}/users/{visitor.id}/approve"),
            await async_client.post(f"{API}/users/{visitor.id}/reject", json={}),
            await async_client.get(f"{API}/users/{visitor.id}/owned-content"),
            await async_client.post(
                f"{API}/users/{visitor.id}/transfer-ownership",
                json={"target_user_id": str(heir.id)},
            ),
            # Nor deleted: the E2E cleanup only ever deletes ordinary accounts.
            await async_client.delete(f"{API}/users/{visitor.id}"),
        ]
        for response in attempts:
            assert response.status_code == 404, response.request.url
            assert response.json()["code"] == "user.not_found"
        await db_session.refresh(visitor)
        assert visitor.name != "X"
        assert await audit_rows(db_session) == []

    async def test_list_guest_is_no_account_to_manage(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_shared_list: SharedList,
        make_list_guest: ListGuestFactory,
    ) -> None:
        """A guest's id is visible through ``/list-guests``, but every
        ``/users/{id}`` route answers 404 for it, so no ``user.*`` row ever
        carries a guest's name as its label."""
        guest = (await make_list_guest(test_shared_list, name="Gerda Gast")).user
        heir = await make_user(db_session, "Erik Erbe")
        attempts = [
            await async_client.get(f"{API}/users/{guest.id}"),
            await async_client.patch(f"{API}/users/{guest.id}", json={"name": "X"}),
            await async_client.post(f"{API}/users/{guest.id}/approve"),
            await async_client.post(f"{API}/users/{guest.id}/reject", json={}),
            await async_client.get(f"{API}/users/{guest.id}/owned-content"),
            await async_client.post(
                f"{API}/users/{guest.id}/transfer-ownership",
                json={"target_user_id": str(heir.id)},
            ),
            await async_client.delete(f"{API}/users/{guest.id}"),
        ]
        for response in attempts:
            assert response.status_code == 404, response.request.url
            assert response.json()["code"] == "user.not_found"
        await db_session.refresh(guest)
        assert guest.name == "Gerda Gast"
        assert await audit_rows(db_session) == []

    async def test_transfer_target_must_be_a_usable_account(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_sandbox: SandboxSetup,
        test_shared_list: SharedList,
        make_list_guest: ListGuestFactory,
    ) -> None:
        """Neither a sandbox visitor (whose purge would cascade to the events),
        nor a list guest, nor an unapproved account can take content over,
        whether by transfer or on delete."""
        source = await make_user(db_session, "Olga Owner")
        event = await make_event(db_session, "Bleibt bei Olga", owner=source)
        guest = (await make_list_guest(test_shared_list, name="Gerda Gast")).user
        pending = await make_user(db_session, "Paul Pending", approval="pending")
        refusals = [
            (test_sandbox.guest, 404, "user.transfer_target_not_found"),
            (guest, 404, "user.transfer_target_not_found"),
            (pending, 400, "user.transfer_target_inactive"),
        ]

        for target, status, code in refusals:
            moved = await async_client.post(
                f"{API}/users/{source.id}/transfer-ownership",
                json={"target_user_id": str(target.id)},
            )
            deleted = await async_client.delete(
                f"{API}/users/{source.id}",
                params={"transfer_to_user_id": str(target.id)},
            )
            for response in (moved, deleted):
                assert response.status_code == status, response.text
                assert response.json()["code"] == code

        await db_session.refresh(event)
        assert event.created_by_id == source.id
        assert await audit_rows(db_session) == []

    async def test_overlong_reasons_are_cut_to_fit(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        """A rejection reason may be 1000 characters and a suspension reason
        any length; the audit column holds 500, and the action must not fail
        over it."""
        rejected = await make_user(db_session, "Paul Pending", approval="pending")
        suspended = await make_user(db_session, "Sara Sperre")

        reject = await async_client.post(
            f"{API}/users/{rejected.id}/reject", json={"reason": "r" * 1000}
        )
        suspend = await async_client.patch(
            f"{API}/users/{suspended.id}",
            json={"is_active": False, "rejection_reason": "s" * 2000},
        )

        assert reject.status_code == 200, reject.text
        assert suspend.status_code == 200, suspend.text
        await db_session.refresh(rejected)
        assert rejected.rejection_reason == "r" * 1000
        rows = await audit_rows(db_session)
        assert [r.action for r in rows] == ["user.rejected", "user.suspended"]
        assert [r.reason for r in rows] == ["r" * 499 + "…", "s" * 499 + "…"]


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
        # Taking a demo off the home screen is refused too: a success would
        # answer with the whole demo event.
        for on in (True, False):
            response = await async_client.patch(
                f"{API}/events/{test_sandbox.event.id}/featured",
                json={"is_featured": on},
            )
            assert response.status_code == 422, on
            assert response.json()["code"] == "event.sandbox_not_featurable"
            assert test_sandbox.event.name not in response.text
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
        deleted = await async_client.delete(f"{API}/events/{event_id}")

        assert featured.status_code == 200, featured.text
        assert deleted.status_code == 204, deleted.text
        rows = await audit_rows(db_session)
        assert [r.action for r in rows] == ["event.featured", "event.deleted"]
        assert all(r.target_label == name[:199] + "…" for r in rows)

    async def test_delete_someone_elses_event(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        owner = await make_user(db_session, "Olga Owner")
        event = await make_event(db_session, "Fremdes Fest", owner=owner)
        event_id = event.id

        response = await async_client.delete(f"{API}/events/{event_id}")

        assert response.status_code == 204, response.text
        assert await db_session.get(Event, event_id) is None
        [row] = await audit_rows(db_session)
        assert row.action == "event.deleted"
        assert _target(row) == ("event", event_id, "Fremdes Fest")
        assert row.confirmed_by_password is False
        assert row.reason is None
        assert row.details["via"] == "event_route"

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

    async def test_transfer_someone_elses_event(
        self, async_client: AsyncClient, db_session: AsyncSession
    ) -> None:
        owner = await make_user(db_session, "Olga Owner")
        heir = await make_user(db_session, "Theo Ziel")
        event = await make_event(db_session, "Fremdes Fest", owner=owner)
        await add_member(db_session, event, heir)

        response = await async_client.post(
            f"{API}/events/{event.id}/transfer-ownership",
            json={"new_owner_id": str(heir.id)},
        )

        assert response.status_code == 200, response.text
        [row] = await audit_rows(db_session)
        assert row.action == "event.owner_assigned"
        assert _target(row) == ("event", event.id, "Fremdes Fest")
        assert row.confirmed_by_password is False
        assert row.details["via"] == "event_route"
        assert row.details["new_owner_id"] == str(heir.id)
        assert row.details["new_owner_label"] == "T. Ziel"

    async def test_owner_superadmin_transferring_own_event_is_not_logged(
        self,
        async_client: AsyncClient,
        db_session: AsyncSession,
        test_event: Event,
        test_event_admin_user: User,
    ) -> None:
        response = await async_client.post(
            f"{API}/events/{test_event.id}/transfer-ownership",
            json={"new_owner_id": str(test_event_admin_user.id)},
        )
        assert response.status_code == 200, response.text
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
        erased = await async_client.post(f"{API}/list-guests/{guest_id}/erase")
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
        assert erase.details == {}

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


#: ``action="…"`` and ``write("…")`` literals in the application code.
_ACTION_LITERAL = re.compile(
    r"""(?:action=|write\()\s*"([a-z_]+\.[a-z_]+)"(?:\s+if\s+[^"]+\s+else\s+"([a-z_]+\.[a-z_]+)")?"""
)
_SCOPE_LITERAL = re.compile(r"""scope="([a-z_]+)\"""")


def _source() -> str:
    root = Path(app_package.__file__).resolve().parent
    return "\n".join(
        p.read_text(encoding="utf-8")
        for p in root.rglob("*.py")
        if "alembic" not in p.parts
    )


def test_code_writes_only_known_actions_and_scopes() -> None:
    """The vocabulary has no CHECK in the database; this keeps code and
    ``AdminAuditAction`` / ``ViewScope`` in step instead."""
    source = _source()
    actions = {a for match in _ACTION_LITERAL.findall(source) for a in match if a}
    scopes = set(_SCOPE_LITERAL.findall(source))

    assert actions <= set(get_args(AdminAuditAction))
    assert scopes <= set(get_args(ViewScope))
    # Every action and scope is written somewhere ("personal_data.viewed"
    # through ``record_view``).
    assert set(get_args(AdminAuditAction)) - actions <= {"personal_data.viewed"}
    assert set(get_args(ViewScope)) == scopes


@pytest.mark.asyncio
@pytest.mark.usefixtures("as_admin")
@pytest.mark.parametrize("action", get_args(AdminAuditAction))
async def test_every_action_can_be_filtered_on(
    async_client: AsyncClient, action: str
) -> None:
    response = await async_client.get(f"{API}/admin/audit", params={"action": action})
    assert response.status_code == 200
    assert response.json()["total"] == 0
