# API Routes

This directory holds the FastAPI routers, one file per domain. Each is
registered in `app/api/api.py`.

## Tech Stack

-   **FastAPI** routers and dependency injection
-   **Local, database-backed auth** via the identity aliases in `app.api.deps`
-   **SQLModel + AsyncSession** via `DBDep`
-   **Pydantic** schemas for request/response models

## Route Structure Guidelines

```python
from fastapi import APIRouter, status

from app.api.deps import CurrentUser, DBDep
from app.core.errors import raise_problem

router = APIRouter(prefix="/your-prefix", tags=["your-tag"])


@router.get("/", response_model=ThingRead)
async def get_thing(
    current_user: CurrentUser,
    session: DBDep,
) -> ThingRead:
    """One sentence on what this returns, then *why* anything non-obvious."""
    thing = await crud_thing.get(session, id=..., raise_404_error=True)
    if thing.owner_id != current_user.id:
        raise_problem(
            status.HTTP_403_FORBIDDEN,
            code="thing.not_yours",
            detail="This item belongs to someone else.",
        )
    return thing
```

`current_user` is a fully loaded `User` row — id, email, roles, everything. There
is no separate "claims" object to consult and no profile living somewhere else:
the access token carries the user id and nothing more, precisely so that a
single primary-key lookup answers the whole identity question.

## Authentication Patterns

Take identity through the aliases in `app/api/deps.py` and nowhere else:

- **`CurrentUser`** — the default. Validates the bearer token, loads the row,
  requires `is_active` and `approval_status == "approved"` (the latter only ever
  differs under `REGISTRATION_MODE=approval`).
- **`CurrentSuperuser`** — additionally requires the platform `admin` role. For
  user management and other install-wide operations only. The dependency
  inside it is the one object `require_superuser` (see below).
- **`AnyUser`** — same as `CurrentUser` but does *not* require `is_active` or an
  approved registration, so a suspended or still-pending account can still read
  or delete its own profile.
- **`QueryTokenUser`** — for SSE endpoints only. `EventSource` cannot send
  headers, so the token arrives as `?token=…`.
- **`AccessClaimsDep`** — claims without a database hit, for the rare case where
  the *session* matters and the user row does not. It answers 401 without a
  bearer token, so it fails under the E2E header bypass.
- **`RequestSessionId`** — the `auth_sessions` id (`jti`) of the request's
  bearer token, or `None` when there is none (the E2E header bypass) or it does
  not decode. It never raises, so put it next to an identity alias that has
  already checked the token. Used to mark "this device" in the session list, to
  spare the caller's own session when a password change signs the others out,
  and to find the session a superadmin's password confirmation is stamped on.

### A router behind one gate

When every route of a router needs the same identity, gate the router itself.
The superadmin's `/admin` router does:

```python
from app.api.deps import CurrentSuperuser, require_superuser

router = APIRouter(
    prefix="/admin",
    tags=["admin"],
    dependencies=[Depends(require_superuser)],
)


@router.get("/badge", response_model=AdminBadge)
async def get_badge(session: DBDep) -> AdminBadge:
    ...


@router.post("/events/{event_id}/owner", response_model=AdminEventRow)
async def assign_event_owner(..., admin: CurrentSuperuser) -> AdminEventRow:
    ...
```

Use `require_superuser`, the object `CurrentSuperuser` wraps, and never a new
`current_user("admin")`. `current_user` builds a new closure on every call, and
FastAPI and the test fixtures' overrides key on that object, so a second one
would run real authentication in every test that uses `as_admin`. A handler
that needs the user still declares `admin: CurrentSuperuser`; FastAPI resolves
the dependency once per request.

### Critical superadmin actions

An `/admin` action that cannot be undone (assigning an event's owner, deleting
an event) takes the body `AdminCriticalConfirm` from `app/schemas/admin.py`, or
a subclass of it:

- `reason`: 3 to 500 characters after stripping; stored in the audit log.
- `password`: needed unless this device confirmed the password in the last ten
  minutes.

The handler takes `session_id: RequestSessionId` and calls
`app/logic/admin/reauth.py::require_recent_reauth` **first**, before any write:
a wrong password commits its `reauth.failed` audit row before the 403, and
would commit whatever the route had written by then too. Then it writes its
audit row through `app/logic/admin/audit.py::record` with
`confirmed_by_password=True`. Every superadmin change and every superadmin view
of personal data goes through `record` / `record_view`; see `docs/ADMIN.md`.

Per-event authorisation is **not** done here. It goes through
`app/logic/permissions.py`:

- `require_event_role(user, session, event_id, minimum=...)` for mutations — 403
- `require_event_visible(user, session, event)` for reads — **404**, so a private
  event cannot be probed by id

Inside an event, a few gates in the same file narrow or widen those two:

- **Teams** (`teams.py`) add `require_team_manager` (deciding requests,
  editing a roster) and `require_team_for_booking`.
- **People in charge** (`tasks/managers.py`) add `require_task_manager` (edit a
  task's details and shifts; admin-only fields refused with `403
  task.admin_only_field`; booked shifts that have started are the organisers'
  through `check_shift_history`), `require_shift_editor` (adding, deleting and
  regenerating shifts and batches: on a task that earns vouchers a person in
  charge gets `403 task.voucher_shifts_admin_only` unless the event's
  `managers_edit_voucher_shifts` is on; `PATCH /shifts/{id}` asks
  `check_voucher_shifts` only when it changes `SHIFT_EARNING_FIELDS`) and
  `require_task_visible` (reading one task; drafts for admins and the task's
  people in charge). Naming people in charge, and inviting them by address
  (`POST /tasks/{id}/managers/invite` and `.../managers/invitations`), is
  `require_event_role` (event admins only); inviting refuses demo events
  through `logic/sandbox/guards.py::refuse_if_sandbox`, the same guard the
  event invitations use.
- **Vouchers** (`vouchers.py`) add `require_voucher_redeemer` (taking vouchers
  at a task flagged `is_voucher_point`: event admins, its people in charge,
  and whoever is on a running shift there; without a code, admins and people
  in charge always, the staff on shift only while the event's
  `voucher_manual_redeem` is `on_shift`, the default:
  `may_redeem_manually`). Every voucher route starts with
  `require_event_visible`, as `work_hours.py` does.

Grepping those names must keep finding every check, so do not inline an
equivalent condition.

Authentication itself — register, login, refresh, logout, password reset, email
verification, session management — lives in `auth.py` under its own `/auth`
prefix. See `docs/AUTH.md`. Keep it there: `GET /users/{user_id}` in `users.py`
is a catch-all, and a literal `/users/<something>` route registered after it is
shadowed silently.

## Best Practices

### Route Organization

- One route file per logical domain/resource
- Use descriptive prefixes and tags — `custom_generate_unique_id` builds the
  operation id as `{tag}-{function_name}`, which becomes the **generated
  frontend client's method name**. Renaming a function here renames a method in
  the Vue app.
- Register the router in `app/api/api.py`

### Errors

- `raise_problem(status, code="domain.reason", detail="A human sentence.")` from
  `app/core/errors.py` for anything the frontend should be able to switch on. The
  code is translated through the frontend's `errorCodes` i18n namespace; a code
  with no entry renders as the raw string on screen.
- A bare `HTTPException` carries no code at all. It survives in older routes;
  prefer `raise_problem` in new ones.

### Transactions

- Routes and CRUD **flush**, they do not commit. `deps.get_db` owns the
  transaction and commits *before* the response is sent, so a client's immediate
  follow-up request cannot race its own write.
- Side effects that must not block the response (mail, notifications) go through
  `BackgroundTasks`. They run after the commit, which is exactly the ordering a
  token-bearing mail needs.

### Response Models

- Declare the model **both** as `response_model=` and as the return annotation
- Use the appropriate status code; `status.HTTP_*` constants, not integers

## Registration

```python
# app/api/api.py
from app.api.routes import auth, users, your_routes

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(your_routes.router)
```

After any change to the OpenAPI surface, regenerate the typed frontend client
with `just generate-client` — never hand-edit `frontend/src/client/`.
