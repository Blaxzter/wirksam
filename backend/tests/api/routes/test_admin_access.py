"""Nobody but the platform superadmin gets into ``/admin``.

The list of routes is read from the app itself, so a route added later is
covered without touching this file: it must refuse an anonymous caller (401),
an ordinary account (403) and an admin-role account that is suspended or still
pending (403 for that reason), with real tokens and the real dependency chain (``unauthenticated_client``), and it must carry the
router-level ``require_superuser`` that the test overrides key on.
"""

import re
import uuid

import pytest
from fastapi.routing import APIRoute, iter_route_contexts
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import deps
from app.core.config import settings
from app.main import app as fastapi_app
from app.models.user import User
from tests.fixtures.admin import make_user
from tests.fixtures.auth import AuthHeadersFactory

ADMIN_PREFIX = f"{settings.API_V1_STR}/admin"

# ``fastapi_app.routes`` no longer flattens included routers (FastAPI 0.16x
# keeps them as one lazy entry each), so the mounted routes are walked with
# ``iter_route_contexts``, which yields each one with its full path.
_CONTEXTS = [
    c
    for c in iter_route_contexts(fastapi_app.routes)
    if isinstance(c.original_route, APIRoute)
    and (c.path or "").startswith(ADMIN_PREFIX)
]
ADMIN_API_ROUTES: list[APIRoute] = [
    c.original_route for c in _CONTEXTS if isinstance(c.original_route, APIRoute)
]
ADMIN_ROUTES = sorted((m, c.path or "") for c in _CONTEXTS for m in c.methods or ())


def _fill(path: str) -> str:
    return re.sub(r"\{[^}]+\}", lambda _: str(uuid.uuid4()), path)


def test_admin_routes_are_collected() -> None:
    # The eleven endpoints of the spec and the six critical account and guest
    # actions, so a route lost in a refactor shows up.
    assert len(ADMIN_ROUTES) >= 17


@pytest.mark.parametrize("route", ADMIN_API_ROUTES, ids=lambda r: r.path)
def test_every_admin_route_carries_require_superuser(route: APIRoute) -> None:
    """The very object ``CurrentSuperuser`` wraps, not a second
    ``current_user("admin")``, which the test overrides would not reach."""
    assert any(d.call is deps.require_superuser for d in route.dependant.dependencies)


@pytest.mark.asyncio
@pytest.mark.parametrize(("method", "path"), ADMIN_ROUTES)
class TestAdminAccess:
    async def test_anonymous_is_refused(
        self, unauthenticated_client: AsyncClient, method: str, path: str
    ) -> None:
        response = await unauthenticated_client.request(method, _fill(path), json={})
        assert response.status_code == 401

    async def test_ordinary_account_is_refused(
        self,
        unauthenticated_client: AsyncClient,
        auth_headers: AuthHeadersFactory,
        test_user: User,
        method: str,
        path: str,
    ) -> None:
        response = await unauthenticated_client.request(
            method, _fill(path), json={}, headers=auth_headers(test_user)
        )
        assert response.status_code == 403

    async def test_unusable_admin_is_refused(
        self,
        unauthenticated_client: AsyncClient,
        db_session: AsyncSession,
        auth_headers: AuthHeadersFactory,
        method: str,
        path: str,
    ) -> None:
        """The role alone is not enough: the gate checks the account as well."""
        suspended = await make_user(
            db_session, "Sus Pended", roles=["admin"], active=False
        )
        pending = await make_user(
            db_session, "Pen Ding", roles=["admin"], approval="pending"
        )

        refused = [
            await unauthenticated_client.request(
                method, _fill(path), json={}, headers=auth_headers(user)
            )
            for user in (suspended, pending)
        ]

        assert [r.status_code for r in refused] == [403, 403]
        assert refused[0].json()["detail"] == "Inactive user"
        assert refused[1].json()["code"] == "auth.account_pending"
