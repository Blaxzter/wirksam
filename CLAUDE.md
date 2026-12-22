# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Package Managers

- **Backend:** `uv` only — never pip/pip3
- **Frontend:** `pnpm` only — never npm/yarn

## Common Commands

Use `just <command>` (see `justfile`) for most tasks.

### Development

Two modes, controlled by `dev_mode` at the top of `justfile` (default: `"local"`):

```bash
just dev               # Uses dev_mode default
just dev docker        # Full stack via Docker Compose watch (hot reload)
just dev local         # DB in Docker, migrations, demo seed, then backend + frontend in one terminal
just dev-backend       # or start either one on its own
just dev-frontend
```

Local mode runs `scripts/dev.mjs`: Docker services, migrations, then `just seed`
(a dev admin `dev@example.com` / `devpassword` that owns the public demo's event —
the sandbox seed's manager variant as an ordinary, permanent event; a no-op once
they exist), then backend and frontend. Ctrl+C stops backend and frontend (the DB
container keeps running), and if either one dies the other is stopped too;
`--no-migrate` / `--no-seed` skip those steps. `just seed --force` adds another
demo event dated around today, `just seed --lang de` seeds it in German.

`just test-e2e` also respects `dev_mode`: docker runs Playwright in a container, local runs `pnpm exec playwright test` directly.

`just dev` URLs: frontend `http://wirksam.localhost:47300`, backend
`http://wirksam.localhost:47301`, OpenAPI docs `http://wirksam.localhost:47301/docs`.
Both share one host so the refresh cookie stays same-site; the launcher passes
`FRONTEND_HOST` and `VITE_API_URL` to match, so `.env` needs no change. Browsers
resolve `*.localhost` themselves, but Node on Windows cannot, so the Docker
stack, `just dev-backend`/`dev-frontend` and E2E keep `http://localhost:5555` / `:8787`.

### Linting & Formatting

```bash
just lint                     # Both backend + frontend
just lint-backend             # ruff + basedpyright
just lint-frontend            # ESLint
just format                   # Both
```

### Testing

```bash
just test-backend             # pytest with coverage (runs inside backend/)
bash ./backend/scripts/test.sh
pnpm --prefix frontend test:e2e   # Playwright E2E
```

Run a single backend test:
```bash
uv run --directory backend pytest tests/api/routes/test_users.py::TestUserRoutes::test_list_users -v
```

### Database Migrations

```bash
# Inside backend/ venv or container:
alembic revision --autogenerate -m "Add <feature>"
alembic upgrade head

# Or via just:
just migration "Add <feature>"
just migrate
just check-migrations   # fails if models and migrations have diverged
```

`alembic check` also runs in the *Test Backend* CI job, so a model change without
a matching migration fails the PR rather than surfacing at deploy time.

### API Client Generation

Run after any backend OpenAPI schema change:
```bash
just generate-client          # or: cd frontend && pnpm run generate-client
```

## Architecture Overview

### Stack

- **Backend:** FastAPI + SQLModel (async SQLAlchemy) + PostgreSQL + local JWT auth (bcrypt + PyJWT)
- **Frontend:** Vue 3 + TypeScript + Vite + Pinia + Vue Router + Tailwind CSS v4 + shadcn-vue
- **Infra:** Docker Compose + Traefik reverse proxy + GitHub Actions

### Backend Pattern (Model → Schema → CRUD → Route → Register)

```
backend/app/
├── models/        # SQLModel table definitions
├── schemas/       # Pydantic create/read/update schemas
├── crud/          # CRUDBase + per-model classes
├── api/routes/    # FastAPI routers (one file per domain)
├── api/api.py     # Router registration
├── logic/         # Business logic / services
└── core/          # config.py, db.py, security.py, rate_limit.py, errors.py
```

When adding a feature: model → schema → CRUD → route → register in `api/api.py` → Alembic migration.

### Auth Pattern

Signup is open by default: anyone who registers gets an active account, and
that account grants nothing on its own. A self-hosted deployment can restrict it
with `REGISTRATION_MODE` (`open` / `approval` / `invite`),
`REGISTRATION_ALLOWED_DOMAINS` and `REGISTRATION_INVITE_BYPASS`; the rules live
in `app/logic/auth/registration.py` and are described in
[`docs/AUTH.md`](docs/AUTH.md#who-may-register). **Authorisation lives on the event**, not on
the user — every event is its own tenancy with an `EventMembership` row per
participant (`owner` > `admin` > `member`). The single remaining global role is
`admin`, the platform superadmin, who passes every check.

Identity, from `backend/app/api/deps.py`:

- `CurrentUser` — validates the bearer JWT, loads the DB user, requires `is_active` and an approved registration; use for all protected endpoints
- `CurrentSuperuser` — platform superadmin only (user management, featuring events). The object inside it is `require_superuser`; use that one wherever a gate goes in `dependencies=[...]`, never a second `current_user("admin")`, which the test overrides would not catch
- `RequestSessionId` — the `auth_sessions` id the bearer token names, or `None` (E2E header bypass); never raises
- `AnyUser` — same, minus those two checks, so a suspended or still-pending account can still read or delete its own profile
- `QueryTokenUser` — SSE only (`EventSource` cannot send headers, so the token arrives as `?token=…`)
- `AccessClaimsDep` — token claims without a DB hit, for the rare case where the *session* matters and the user row does not

`CurrentUser` **is** the full `User` row. There is no separate claims object and
no remote profile: the access token carries the user id (`sub`) and the session
id (`jti`) and nothing else, so identity is one primary-key lookup. A guest of a
shared list (`users.is_list_guest`) has no password and no session, and every
dependency that loads a user refuses one anyway (`403 auth.guest_account`).

**The superadmin's own API** is `/admin` (`app/api/routes/admin.py` →
`app/logic/admin/`), gated once at the router with
`dependencies=[Depends(require_superuser)]`. Sandbox rows do not exist there
(`404 event.not_found` before any other check), list guests appear only as
counts, and people only as a short label (`labels.person_label`, "M. Weber").
Every superadmin change and every superadmin view of personal data writes
`admin_audit` through `app/logic/admin/audit.py` (`record` / `record_view`);
grep for them to find every hook. Never put a search text, an address, a phone
number, a list guest's name or a changed value in a row. The table is
append-only (trigger) and has no foreign keys. A critical action (assigning an
event owner, deleting an event, suspending or reinstating an account, the
platform role, deleting an account or handing on what it created, erasing a
list guest) takes `reason` + `password` and calls
`reauth.require_recent_reauth` **first**, before any write, because a wrong
password commits its `reauth.failed` row. Those live under `/admin` only:
`PATCH /users/{id}` and `POST /users/` refuse `is_active` and admin-role changes
(`422 user.critical_field`), and the owner's `DELETE /events/{id}` and
`POST /events/{id}/transfer-ownership` refuse a superadmin who does not own the
event (`403 event.admin_route_required`), so never add an ungated twin. E2E
cleanup deletes accounts and events through the TESTING-only
`DELETE /testing/users/{id}` and `DELETE /testing/events/{id}`. See
[`docs/ADMIN.md`](docs/ADMIN.md).

Per-event permission, from `backend/app/logic/permissions.py` — these are
the *only* gates, so grepping for them finds every check:

- `require_event_role(user, session, event_id, minimum=...)` — for mutations; raises 403
- `require_event_visible(user, session, event)` — for reads; raises **404** (not 403) so a private event cannot be probed by id

Inside an event, **teams** (`app/api/routes/teams.py`) add two more gates in the
same file: `require_team_manager` (team leads and event admins decide requests
and edit a roster) and `require_team_for_booking` (a task with a `team_id` can
only be booked by approved members of that team, or event admins —
`403 booking.team_required`). A team can list **requirements** (police
certificate, first aid); approving someone needs the decider to tick each one
(`422 team.checks_missing`), which stores only a check record (who, when,
issue date, expiry) — **never a copy of the document**. A file a requester
attaches to a pending request (`PUT …/join/documents/{requirement_id}`, stored
like avatars through `app/core/storage.py`) is readable by the team's managers and the requester
only, and deleted as soon as the request is decided or withdrawn. Checks are
reused only within one event, and an expired one flags the member without
revoking access. Design note:
[`docs/plans/2026-10-26-event-teams.md`](docs/plans/2026-10-26-event-teams.md).

**People in charge** of a task (`task_managers`; "Verantwortliche" in the German UI)
add `require_task_manager`, `require_shift_editor`, `check_voucher_shifts`,
`check_shift_history` and `require_task_visible`, also in `permissions.py`; grepping
for them finds every check. Being in charge counts only while the person is an event
member, so never grant on the row alone. See [`docs/PEOPLE_IN_CHARGE.md`](docs/PEOPLE_IN_CHARGE.md).

**Vouchers** ("Marken"; `app/api/routes/vouchers.py`, `app/logic/vouchers.py`) add one
gate, `require_voucher_redeemer`; grepping for it finds every check. Earned is earned:
anything that changes what an ended booking earned (a rate, moving or deleting a shift
or task, attendance) must call `vouchers.settle_earnings` first, and a balance only
goes down under `crud_voucher.lock_ledger`. See [`docs/VOUCHERS.md`](docs/VOUCHERS.md).

**Availability in use** (`app/logic/availability.py`): `event_candidates` /
`shift_candidates` judge every member against a stretch of time (coverage by the
availability they entered, a clashing confirmed shift of any event, the team gate)
and are the only "who is free" there is. On top of it: suggestions, requests and
direct assignment for a shift (`app/api/routes/shift_requests.py`, organiser side is
`require_task_manager`; assignment needs `user_availabilities.open_for_assignment`),
and help calls from a task (`app/api/routes/help_requests.py`, `app/logic/help_requests.py`,
gate `require_help_requester` / `help_call_refusal` from `events.help_requests`). A help
call is an ordinary shift plus recipients. A live "on site and free"
(`event_memberships.on_site_until`) counts before planned availability there, and
`staffing_needs` / `mark_my_coverage` / `without_time_for_task` in the same module feed
the heatmap's demand row, "fits your availability" and `task.published`. Every way of booking someone goes through
`app/logic/booking.py::book_shift`, so it runs every check `POST /bookings/` runs. An
availability end at or before its start runs past midnight, as for shifts (#85). See
[`docs/plans/2026-11-29-availability-in-use.md`](docs/plans/2026-11-29-availability-in-use.md).

For queries, `backend/app/logic/event_scope.py` returns the id list to filter
by. `None` means unrestricted (superadmin only); an **empty list means "nothing"
and must never be collapsed to `None`** — that would hand a new account the
whole database.

A visitor can also skip all of this: **`POST /auth/sandbox`** mints a throwaway
guest account plus one seeded event dated around today, opens the app straight
on the dashboard with the event preselected, and hard-deletes the lot on a TTL
sweep. Sandbox rows are invisible to every other account *including the
superadmin*, and the deletion order in `app/logic/sandbox/cleanup.py` is
load-bearing — read [`docs/SANDBOX.md`](docs/SANDBOX.md) before touching it.

Authentication itself lives under `/auth` (`backend/app/api/routes/auth.py` →
`app/logic/auth/`): register, login, refresh, logout, password reset, email
verification, session list. Access tokens are HS256, 15 minutes, held in memory
by the client; refresh tokens are opaque, 30 days, rotated on every use, stored
hashed in `auth_sessions`, and carried in an httpOnly cookie scoped to
`/api/v1/auth`. `GET /users/me` is a plain read — registration supplies the
profile, so there is no upsert on first login. Full description in
[`docs/AUTH.md`](docs/AUTH.md).

`app/logic/auth/service.py::sync_superadmin_role` is the only automatic
mechanism that grants the platform `admin` role (from `SUPERADMIN_EMAILS`;
otherwise only an existing superadmin grants it, by hand through
`PUT /admin/users/{id}/platform-admin`, a critical action, which is audited), and only to an
account whose address is **verified**: it runs only where a mailed link is
redeemed together with a new password (verification or reset link), never on
register or sign-in. Without it a fresh deployment has no administrator; without
the verified check, whoever registers a listed address first is the
administrator. A verification link that would promote also takes the account
over like a reset (asks for a password, revokes every session, cuts off live
access tokens through `users.sessions_revoked_at` and drops the Telegram, push
and calendar-feed channels), so the mailbox owner, not whoever chose the first
password, ends up admin. Sign-in, refresh and that takeover lock the `users` row
(`crud_user.lock`) before they touch sessions; keep that order. Anything that
changes `users.email` must reset `email_verified`
(`service.forget_verification_if_moved`).

Getting into an event: its admins invite by email or share a link
(`/events/{id}/invitations` → `/invitations/{token}/accept`), or someone asks
to join a **public** event and an event admin decides
(`/events/{id}/join-request` → `.../join-requests/{id}/decide`). Private events
are invitation-only. A targeted invitation can also name tasks to run; see
[`docs/PEOPLE_IN_CHARGE.md`](docs/PEOPLE_IN_CHARGE.md#invitations-that-carry-tasks). `is_featured` (superadmin-only) curates the home screen.

**Shared lists** ("Geteilte Listen"; `app/api/routes/shared_lists.py`,
`shared_list_guests.py` and `public_shared_lists.py` → `app/logic/shared_lists/`)
are public links, `/l/<code>`, through which people sign up for shifts of one
event without an account. They add `shared_list_scope`,
`require_shared_list_visible`, `require_shared_list_manager` and
`require_shared_list_tasks` to `permissions.py`; grepping for them finds every
check. Event admins manage every list of their event, a person in charge only a
list whose current tasks are all theirs, and `events.managers_share_lists`
decides whether people in charge may share at all. Everyone who signs up becomes a
password-less guest `users` row (`is_list_guest`, subject `listguest|…`, no
email) with the address in `shared_list_guests`, so **exclude or tag list guests
wherever users are listed**, as with `is_sandbox`. Guests earn vouchers like
members and redeem them by code only. A guest who confirms their address from a
mail link gets one guest account per event and address, into which later
sign-ups with that address are merged; `guest_account.confirm` is the only code
that promotes or merges guest users, under the lock order in
docs/SHARED_LISTS.md. A guest booking's person is `bookings.guest_name` /
`guest_phone`, its consent `bookings.show_first_name`: never show a list guest's
`users.name` for a booking, nor count a guest account's hours under it; use
`app.crud.booking.person_name`. Every guest
mail goes through `guest_quota.reserve_mail` and is written from database
fields only. Every path that adds a confirmed booking takes
`booking_capacity.lock_shifts` before it counts, and reminders for a booking
that may have had some are written with `crud_reminder.replace_for_booking`,
never a plain insert. See [`docs/SHARED_LISTS.md`](docs/SHARED_LISTS.md).

### Frontend Structure

```
frontend/src/
├── client/        # AUTO-GENERATED from OpenAPI — never hand-edit
├── stores/        # Pinia
├── router/        # Vue Router (PreAuth / PostAuth layouts + authGuard)
├── views/         # Page components (preauth/ and authenticated)
├── components/ui/ # shadcn-vue components — add via CLI only
├── locales/{en,de}/ # i18n JSON — both locales required
└── composables/   # Vue composables
```

Two layouts: `PreAuthLayout` (public pages) and `PostAuthLayout` (authenticated pages, wraps with `authGuard`).

The public pages are **prerendered at build time** (`frontend/scripts/prerender.mjs`,
run by `pnpm build-only`) in English at `/` and German at `/de/…`, together with
`sitemap.xml`, `robots.txt` and `llms.txt`. `src/lib/seo.ts` is the single list of
public pages and FAQ keys. Anything those pages render must survive Node: no
`window`/`document`/`localStorage` at module scope or in `setup()`.

### Frontend–Backend Connection

- API base path: `/api/v1`
- Frontend reads `VITE_API_URL` (set to `http://localhost:8787/api/v1` locally)
- Auto-generated client in `src/client/` handles auth tokens and typed requests

## Shell Commands

- **Never use `cd <dir> && <command>`** — this triggers an extra permission prompt. Instead use `--prefix`, `--cwd`, or run the command with an absolute/relative path directly (e.g., `pnpm --prefix frontend generate-changelog`, `uv run --directory backend pytest`).

## Key Rules

- **Tailwind CSS v4:** Config is CSS-only in `src/index.css` — do not create `tailwind.config.js`
- **Event colours:** `events.primary_color`, `events.secondary_color` and `events.base_color` (the tone of background, cards and menu) are each one of a fixed set of presets (the secondary list adds yellow and green: it is only ever a fill under dark text) or an own colour `#rrggbb`, which `src/lib/custom-colour.ts` turns into a preset at runtime, keeping its hue and moving its lightness only as far as 4.5:1 needs (a base tone takes only the hue). Adding a preset touches `EVENT_PRIMARY_COLORS` / `EVENT_SECONDARY_COLORS` / `EVENT_BASE_COLORS` (model), the `Literal` in `app/schemas/event.py`, a migration for the CHECK, the list in `src/lib/event-appearance.ts` and its block in `src/index.css` (light + dark for a colour, a hue and strength for a base tone); `event-colour-contrast.spec.ts` fails until every pairing reads at 4.5:1 on both palettes. A base tone only changes hue and chroma, never lightness. Logos: `event_logos` has a `light` and an optional `dark` row per event; the dark one needs the light one and goes with it, and print always shows the light one
- **shadcn-vue:** Add components via `npx shadcn-vue@latest add <component>` from `frontend/` — do not manually create files in `src/components/ui/`
- **i18n:** All user-facing strings must have keys in both `src/locales/en/` and `src/locales/de/`
- **Generated client:** Never edit `frontend/src/client/` — regenerate with `just generate-client` instead
- **API path:** `API_V1_STR = "/api/v1"` in `backend/app/core/config.py`
- **basedpyright:** Run `uv run basedpyright` (no arguments) inside `backend/` — never pass `.` as it bypasses the `include` config and crawls `.venv`

## Environment

- Root `.env` — used by Docker Compose (copy from `.env.example`); restart stack after changes
- `frontend/.env` — Vite env vars (copy from `frontend/.env.example`)
- `SECRET_KEY` in root `.env` signs the access tokens. It defaults to `changethis`, which is fine locally (a warning) and refuses to boot in every other environment. Generate one with `python -c "import secrets; print(secrets.token_urlsafe(32))"`
- `SUPERADMIN_EMAILS` in root `.env` decides who gets the platform `admin` role once their address is verified (register, open the confirmation link and choose the password there; without SMTP the link is in the backend log) — set it before you expect to reach the admin screens
- `REGISTRATION_MODE` (`open`, `approval`, `invite`), `REGISTRATION_ALLOWED_DOMAINS` and `REGISTRATION_INVITE_BYPASS` in root `.env` decide who may sign up. `SUPERADMIN_EMAILS` are never turned away (where the rules would refuse them they wait as pending until their confirmation link approves them), so set those first before closing signup
- `TURNSTILE_SECRET_KEY` in root `.env` turns on the Cloudflare Turnstile bot check in front of
  registration and the shared-list sign-up; unset (the default) disables it, which is what local dev
  and the E2E suite run with.
  The matching public site key is `TURNSTILE_SITE_KEY`, served to the browser as runtime config —
  see [`docs/AUTH.md`](docs/AUTH.md) for the test keys that let you exercise it locally
- `SANDBOX_ENABLED` (default on), `SANDBOX_TTL_MINUTES` (60) and
  `SANDBOX_MAX_ACTIVE` (25) tune the "check out a test event" demo. The first is
  also served to the browser as runtime config, so the landing page never shows
  a button the backend would refuse — see [`docs/SANDBOX.md`](docs/SANDBOX.md)
- `SHARED_LISTS_ENABLED` (default on) is the shared lists' kill switch: off, every list endpoint
  answers `404 shared_list.disabled`, while the guests' own manage link and the operator's
  `/list-guests` stay up. It is also served to the browser as runtime config.
  `GUEST_DATA_RETENTION_DAYS` (30) anonymises a guest that many days after their own last shift; any
  text that tells guests how long their data is kept must match it. The guest pages read it from the
  API (`retention_days`, `erase_on`); only the privacy policy, which belongs to no list, reads the
  frontend container's copy (`guestRetentionDays()` in `useAppConfig.ts`). The daily ceilings on guest sign-ups and guest mail
  (`GUEST_SIGNUPS_PER_ADDRESS_PER_DAY`, `GUEST_SIGNUP_EVENTS_PER_ADDRESS_PER_DAY`,
  `GUEST_MAILS_PER_ADDRESS_PER_DAY`, `GUEST_MAILS_PER_EVENT_PER_DAY`,
  `GUEST_MAILS_PER_ORGANISER_PER_DAY`, `SHARED_LIST_SIGNUPS_PER_LIST_PER_DAY`) and
  `SHARED_LISTS_PER_EVENT` have working defaults — see [`docs/SHARED_LISTS.md`](docs/SHARED_LISTS.md#settings)
- `EVENT_TIMEZONE` (IANA name, default `Europe/Berlin`) is the zone a new event starts with,
  and what a task without an event is read in. Each event has its own (`events.timezone`).
  Shift dates and times carry no zone; "has this shift started / ended" compares them with
  `app/logic/clock.py::wall_clock_now(zone)`, passing the zone of the event the shift belongs
  to. A view across events judges each shift on its own clock, in one query
  (`crud/shift.py`: `wall_clocks`, `on_own_clock`). Moving a shift or changing an event's zone
  must call `crud_reminder.reschedule`, and changing the zone settles earnings first. Stored
  timestamps stay naive UTC (`clock.utc_now()`). An unknown name refuses to boot, or is a 422 on
  an event. Tests patch `app.logic.clock.wall_clock_now` with something taking the zone
  (`tests/fixtures/clock.py`)
- `STORAGE_BACKEND` decides where uploaded files live: `.env.example` sets `s3` with the bundled
  Garage container (`COMPOSE_PROFILES=s3`; `just dev local` starts it), the code default is
  `postgres`. Rows hold a `storage_key`; read and write through `app/core/storage.py`, never a
  bytes column, and serve a file through `serve_file` in `app/api/files.py` (on S3 it redirects to a
  signed link; team documents pass `link=False`). Deleting a row queues its file by trigger — see
  [`docs/STORAGE.md`](docs/STORAGE.md). The backend suite runs on Postgres whatever `.env` says,
  or on moto with `TEST_STORAGE_BACKEND=s3`
- `LANDING_ENABLED=false` in root `.env` drops the landing page for an app-only deployment: `/` redirects to sign-in or the dashboard (guard in `router/index.ts`), the prerender writes the empty shell there instead, and the legal pages and changelog stay. Runtime switches are read with `isSwitchOn()` from `composables/useAppConfig.ts`; one that changes a prerendered page also goes into `TOGGLES` in `scripts/prerender.mjs` and the matching `is_off` line in `frontend/docker-entrypoint.sh`
- `SEARCH_INDEXING=false` in root `.env` makes the frontend container serve a `robots.txt` that disallows everything (for private deployments). `FRONTEND_HOST` also sets the absolute URLs in the prerendered pages and sitemap
- Local mail (verification, password reset) goes to the mailcatcher container on port 1025; its inbox is at `http://localhost:1080`. With no SMTP configured at all, the link is written to the backend log instead. Guest mail of shared lists is the exception: without SMTP it is not sent, and its manage link never reaches a log
- E2E tests authenticate through the `X-Test-User-Email` bypass, enabled by `VITE_E2E_AUTH_BYPASS` in `frontend/.env` and gated server-side on `TESTING`
