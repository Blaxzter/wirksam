# The platform superadmin

The platform superadmin is the one global role left (`users.roles` contains
`admin`). Inside an event it passes every permission check, and it manages
accounts and the platform as a whole. This document covers the superadmin's own
API under `/api/v1/admin`, the audit log that records what a superadmin does,
and the password check in front of the critical actions.

Who becomes superadmin is in [`AUTH.md`](AUTH.md#bootstrapping-the-first-administrator).

| Layer | Where |
|---|---|
| Router | `backend/app/api/routes/admin.py` |
| Logic | `backend/app/logic/admin/`: `audit.py`, `reauth.py`, `labels.py`, `events.py`, `users.py`, `activity.py`, `overview.py`, `system.py` |
| Queries | `backend/app/crud/admin_audit.py`, `admin_events.py`, `admin_activity.py`, `admin_overview.py` |
| Schemas | `backend/app/schemas/admin.py` |
| Audit table | `backend/app/models/admin_audit.py`, migration `20261212_0001_admin_audit.py` |

## Who gets in

The router carries the gate itself:

```python
router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(require_superuser)])
```

`require_superuser` (`app/api/deps.py`) is the object inside
`CurrentSuperuser = Annotated[User, Depends(require_superuser)]`. It has to be
that one object. `current_user("admin")` builds a new closure on every call,
and FastAPI and the test overrides (`as_admin` in `tests/fixtures/client.py`)
key on the object. A second `current_user("admin")` on a route would run the
real check in every test and pass review unnoticed. A handler that needs the
user also declares `admin: CurrentSuperuser`; FastAPI resolves it once per
request.

No token gives 401. A signed-in account without the role, or a suspended one,
gives 403.

## The platform area

The screens are an area of their own next to the everyday app, `/app/admin`, with
its own menu and a dark frame (`meta.area: 'platform'`, see
[`LAYOUT_USAGE.md`](LAYOUT_USAGE.md#the-three-levels-of-the-app)). The way in is the
account menu: "Plattform verwalten" / "Manage platform". A dot on the avatar says
that registrations are waiting. The everyday menu has no entry for it, and "Back to
the app" leads to the page one came from. Whoever belongs to no event yet, as on a
fresh deployment, finds the same way in on the event picker.

| Page | Path | View |
|---|---|---|
| Übersicht / Overview | `/app/admin` | `PlatformOverviewView` |
| Veranstaltungen / Events | `/app/admin/events` | `PlatformEventsView` |
| Benutzer / Users | `/app/admin/users` | `UsersView` |
| Aktivität & Protokoll / Activity & log | `/app/admin/activity` | `PlatformActivityView` |

Only the list under `/app/admin/events` has every event, and only there is one
featured. "Meine Veranstaltungen" / "My events" (`/app/events`) lists the events the
superadmin belongs to, as for everybody else. Opening an event from the platform
list leads into that event's own area (`/app/manage/:eventId`), whose title then says
"Platform admin" when the superadmin does not run it, and whose way back leads to
the list.

## Endpoints

All under `/api/v1/admin`. Operation ids are `admin-<function name>`, so the
generated client's types are named `AdminGetOverviewData`,
`AdminGetOverviewResponse` and so on. Renaming a handler renames them.

| Method | Path | Result |
|---|---|---|
| GET | `/admin/badge` | `AdminBadge`: registrations waiting for approval, for the nav badge |
| GET | `/admin/overview?days=7` | `AdminOverview`: key numbers, what needs attention, sign-ups per week, newest feed items, system block. `days` is 1 to 365 |
| GET | `/admin/events?filter=&q=&skip=&limit=` | `AdminEventListResponse`: the events table and the count behind each filter chip |
| GET | `/admin/events/{id}/owner-candidates?q=&reason=` | `list[OwnerCandidate]`, up to 10. Logged as a view |
| POST | `/admin/events/{id}/owner` | `AdminEventRow`. **Critical** |
| DELETE | `/admin/events/{id}` | 204. **Critical**, the body is `AdminCriticalConfirm` |
| PUT | `/admin/events/{id}/featured` | `AdminEventRow`. Logged when the flag changes |
| POST | `/admin/users/{id}/suspend` | `UserRead`. **Critical**, body `AdminSuspendUser` (+ `message`, what the person reads) |
| POST | `/admin/users/{id}/reinstate` | `UserRead`. **Critical**, body `AdminCriticalConfirm` |
| PUT | `/admin/users/{id}/platform-admin` | `UserRead`. **Critical**, body `AdminSetPlatformAdmin` (+ `is_admin`) |
| POST | `/admin/users/{id}/transfer-ownership` | `OwnershipTransferResult`. **Critical**, body `AdminTransferContent` (+ `to_user_id`) |
| DELETE | `/admin/users/{id}` | 204. **Critical**, body `AdminDeleteUser` (+ `transfer_to_user_id`) |
| POST | `/admin/list-guests/{id}/erase` | 204. **Critical**, body `AdminCriticalConfirm` |
| GET | `/admin/activity?before=&limit=30` | `ActivityPage`: the platform feed, in whole days |
| GET | `/admin/audit?skip=&limit=50&action=` | `AdminAuditPage`: the audit log, newest first. Reading it is not logged |
| POST | `/admin/reauth` | `AdminReauthStatus`: confirms the password for this device |
| GET | `/admin/reauth` | `AdminReauthStatus`: until when this device's confirmation holds |

The rest of user management stays where it was, in `users.py` under `/users`
(`CurrentSuperuser`): the list, a profile, creating an account, editing its
ordinary fields, approving and rejecting a registration, and the owned-content
counts. So does the operator's `/list-guests` (search, export, lifting a mail
stop; [`SHARED_LISTS.md`](SHARED_LISTS.md#data-subject-requests)). Both are
audited (below). The account actions under `/admin/users` live in
`logic/admin/users.py`, which also holds the helpers `users.py` shares
(`managed_user`, `settle_created_tasks`).

## Privacy rules

- **Sandboxes do not exist here.** Every query leaves out sandbox events,
  tasks and accounts. An action on a sandbox event answers `404
  event.not_found` before any other check, the password check included. See
  [`SANDBOX.md`](SANDBOX.md#invisibility).
- **List guests appear only as numbers**: `guest_count` in the feed, and never
  in a member count or a list of people. Every `/users/{id}` and
  `/admin/users/{id}` route answers `404 user.not_found` for a list guest's
  account (`logic/admin/users.py::managed_user`), as for a sandbox account,
  before the password check, so no `user.*` row ever carries a guest's name.
  Guests are handled through `/list-guests` and
  `/admin/list-guests/{id}/erase`. A demo's guests are not there either: the
  search leaves them out, and the export and the erase answer `404
  guest_signup.not_found`, the erase before the password check.
- **People are named in short.** `labels.person_label` turns "Maria Weber" into
  "M. Weber". A name with a legal-form or organisation word (`e. V.`, `GmbH`,
  `gGmbH`, `UG`, `gUG`, `AG`, `eG`, `KG`, `Stiftung`, `Verein`, `Verband`, as a
  whole word) is an organisation and is shown whole, cut to 60 characters. A
  single word is shown as it is, cut to 30. A blank name becomes `#` and the
  first four hex digits of the id. The superadmin who acted is stored as
  initials ("F. A."). Full names never leave `/admin`. The one exception is the
  address in the owner-candidate search, where the superadmin has to tell two
  people of the same name apart.
- **Every look at personal data is logged**, deduplicated (below).
- **Labels and reasons are cut to fit.** `audit.record` cuts `target_label` to
  200 characters and `reason` to 500, marking the cut with "…". An event's name
  has no length limit and a rejection or suspension reason may be longer, and
  a refused insert would roll back the action it records.

## Re-authentication

Eight actions are critical: assigning an event's owner, deleting an event,
suspending an account, reinstating it, granting or revoking the platform role,
deleting an account, handing on what it created, and erasing a list guest. Each
takes a body with a reason and, usually, the password:

```python
class AdminCriticalConfirm(BaseModel):
    reason: str        # 3 to 500 characters, counted after stripping spaces
    password: str | None = None
```

A missing or short reason is the standard 422. The route looks its target up
first (a missing or sandbox target, or a list guest on the account routes, is a
404 before the password is asked for) and asks every other question about the
target too (one's own account, an heir that cannot take over, content still
owned), so a refusal never spends a typed password. Then it calls
`reauth.require_recent_reauth` before it writes anything:

- With a password, it checks it. Right: the action goes through and this
  device's session is stamped. Wrong: `403 admin.password_incorrect`, and a
  `reauth.failed` row is written.
- Without one, it accepts a confirmation on this device in the last 10 minutes
  (`REAUTH_GRACE`). Otherwise `403 admin.reauth_required` with
  `grace_minutes: 10`, so the client can ask for the password and send the
  request again.
- An account without a password gets `400 auth.no_password_set`.

`POST /admin/reauth` with `{password}` confirms ahead of time and writes
`reauth.confirmed`. `GET /admin/reauth` tells the UI whether to show the
password field (`valid_until`, or `null`).

How the grace works:

- The stamp is `auth_sessions.reauthenticated_at`, on the session the access
  token names (its `jti`, read by `deps.current_session_id`). So it holds for
  one device and ends with that session. An access token of another session
  gets no grace.
- `tokens.rotate_refresh_session` copies it to the successor row. Without that,
  the grace would end at the next token refresh, about every 15 minutes.
- The grace is read from the device's *live* row. Another tab may hold an
  access token (good for up to 15 minutes) that names a row a refresh has
  since replaced, so the live row is found in one query through
  `auth_sessions.family_id`, which sign-in draws and every rotation copies.
  Sign-out, ending the session from the Security settings, a password change
  or reset and reuse detection revoke that live row, so they end the grace
  together with the session, even for an access token that is still good.
- `reauthenticate` locks the account (`crud_user.lock`) before it checks the
  password and stamps the row, in the order sign-in and refresh use, so a
  refresh at the same moment cannot drop the stamp and a password a mailed
  link has just replaced no longer passes.
- Someone who copied the refresh cookie and redeems it inherits the grace with
  the session, as they inherit the session itself, but only until the real
  device's next refresh presents the spent token, reuse detection revokes
  every session, and with them the grace.
- Under the E2E header bypass there is no token and no session, so no grace is
  ever stored and every critical call must carry the password. The E2E seed
  (`POST /testing/seed` with `password`) gives the worker admin one
  (`E2E_ADMIN_PASSWORD` in `frontend/e2e/fixtures.ts`), and the critical
  dialogs always show the password field there. E2E cleanup does not go through
  the gate: disposable accounts are deleted through the TESTING-only
  `DELETE /testing/users/{id}`, which writes no audit row.

**The failure path commits.** `deps.get_db` rolls back when a request raises,
which would also remove the `reauth.failed` row. So `reauthenticate` commits
before it raises the 403. That is why the gate must come first: anything the
route wrote before it would be committed too. The test `get_db` does not roll
back, so `test_wrong_password_is_refused_and_logged` spies on the commit itself.

Every password attempt counts against `password_confirm_limiter` (5 per 15
minutes, keyed by user id, `429 auth.rate_limited`), whether it comes through
`/admin/reauth`, inline with an action or `POST /auth/change-password`. Like every limiter, it counts per
worker and does nothing under `TESTING` ([`AUTH.md`](AUTH.md#rate-limiting)).

The audit row of a critical action has `confirmed_by_password = true` and
`details.reauth` set to `"password"` or `"grace"`.

### The older routes

Suspending, reinstating and the platform role used to be fields of
`PATCH /users/{id}`, and deleting an account, handing on its content and
erasing a list guest had routes of their own, all without a password. Keeping
any of them next to the gated `/admin` routes would leave the gate decorative,
so:

- **`PATCH /users/{id}`** still edits the ordinary fields (name, address,
  language, time format, theme) and the message a suspended account reads
  (`rejection_reason` alone; a suspended account given its first message is
  notified). A body that would change `is_active`, or whether `roles` holds
  `admin`, is refused with `422 user.critical_field`. Sending the current value
  is no change and passes, so a form that sends the whole object keeps working;
  an explicit `null` for either is a change and is refused too. Refused rather
  than ignored: a dropped field would look like success.
- **An administrator's address** is refused there with the same code, the
  caller's own included. Whoever controls the address can reset the password
  (`POST /auth/forgot-password`) and with it pass every confirmation, so a
  stolen session could otherwise turn into a known password. To change it,
  another superadmin revokes the role, changes the address and grants the role
  again: two password confirmations. Nobody can do this for their own account,
  because revoking one's own role is `409 admin.self_target`, so a sole
  superadmin first makes a second account an administrator (or changes the
  address outside the API). Anyone else's address changes as before (and is
  marked unverified).
- **`POST /users/`** refuses `admin` in `roles` with the same code. The role is
  given afterwards through `PUT /admin/users/{id}/platform-admin`; otherwise
  creating an account would be a way round the gate.
- **Removed:** `DELETE /users/{id}`, `POST /users/{id}/transfer-ownership` and
  `POST /list-guests/{id}/erase`. Their `/admin` successors do the same work.
- Approving and rejecting a registration are not critical and stay as they
  are.
- A superadmin cannot suspend, demote or delete **their own account** through
  `/admin/users/{id}`: `409 admin.self_target`, after the lookup and before the
  password check (`logic/admin/users.py::refuse_self`). So the last
  administrator cannot lock the platform out; another one has to do it. The
  "Users" page shows no row menu on one's own row. Deleting one's own
  account stays possible through `DELETE /users/me`.

**The owner's event routes:** `DELETE /events/{id}` and
`POST /events/{id}/transfer-ownership` belong to the event's owner. A
superadmin who is not an owner of the event themselves (not a member, or only
admin or member there) gets through `require_event_role` by the platform role
alone, so both routes then refuse with `403 event.admin_route_required`, whose
`detail` names the `/admin` route to use (`DELETE /admin/events/{id}`,
`POST /admin/events/{id}/owner`). The check
(`logic/admin/events.py::refuse_superadmin_on_owner_route`, which asks
`acting_as_superadmin`) runs after the sandbox 404 and the role check and
before any write, so a refusal leaves no row and changes no role. An owner who
is also superadmin uses them as before. The screens follow: "Meine
Veranstaltungen" (`AdminEventsView`) and the members on the event's "Personen" page
(`EventMembers`) ask the auth store's `ownsOnlyAsSuperadmin(eventId)` (platform role, and no `owner` in
`event_roles`) and send that case through `CriticalConfirmDialog` to the
`/admin` routes; an owner keeps the plain confirmation. Note that the two
hand-overs differ: the owner's makes the new person owner and the old owner an
admin, the platform one leaves one owner and makes every other owner an admin.
E2E cleanup deletes events through the TESTING-only `DELETE /testing/events/{id}`,
as it does accounts.

## The audit log

`admin_audit` holds one row per superadmin change and one per look at personal
data. Rows are written through `app/logic/admin/audit.py` only, and grepping
for its two helpers finds every hook:

- `record(session, actor=..., action=..., target_type=..., target_id=..., target_label=..., reason=..., confirmed_by_password=..., details=...)` for a change.
- `record_view(session, actor=..., scope=..., ...)` for a look at personal data.

Both flush and never commit. The row rides in the request's transaction, so a
change that rolls back takes its audit row with it. The one exception is the
`reauth.failed` commit above.

| Column | Holds |
|---|---|
| `id` | bigint identity |
| `created_at` | naive UTC |
| `actor_id`, `actor_label` | the superadmin, and their initials at the time |
| `action` | one of `AdminAuditAction` |
| `target_type`, `target_id`, `target_label` | what it was about, and a label snapshot: the event's name, or a user's short label. A list guest's row never has a label |
| `reason` | what the superadmin typed for a critical action, or the reason of a suspension or rejection |
| `confirmed_by_password` | whether the password gate was passed |
| `details` | JSONB, structured and non-personal: ids, counts, field names, filter names, `has_query` |

What a row must never hold: a search text, an email, a phone number, a list
guest's name, a changed value, or anything else that was on screen.

**Indexes**: `created_at` for the log page, `(action, created_at)` for the
page filtered by action, `(actor_id, created_at)` for the view dedupe, and
`(target_type, target_id, created_at)` for the planned history of one event or
account (`WHERE target_type = … AND target_id = … ORDER BY created_at DESC`),
which no query reads yet.

**No foreign keys**, in or out. Deleting a user or an event, the sandbox purge
and `/testing/reset` never touch an audit row. That is also why the row keeps
its own labels: they must stay readable after the account or event is gone.

**Append-only.** The migration adds `admin_audit_append_only()` and two
triggers: `admin_audit_no_update_delete` (row level, `BEFORE UPDATE OR
DELETE`) and `admin_audit_no_truncate` (statement level, `BEFORE TRUNCATE`).
Each raises `admin_audit is append-only`. The API has no endpoint that changes
or deletes a row. The trigger guards against application bugs, **not against
a database superuser**: the app's database role owns the table and could
disable the trigger.

**Kept forever.** Nothing prunes the table, and the view dedupe keeps it from
filling with noise. Nothing in the app needs old rows deleted. If an operator
decides to purge old rows, a database superuser (or the table owner) does it
by hand, in one transaction, so no other session ever sees the trigger off:

```sql
BEGIN;
ALTER TABLE admin_audit DISABLE TRIGGER admin_audit_no_update_delete;
DELETE FROM admin_audit WHERE created_at < timezone('utc', now()) - interval '3 years';
ALTER TABLE admin_audit ENABLE TRIGGER admin_audit_no_update_delete;
COMMIT;
```

`created_at` is naive UTC, hence `timezone('utc', now())`. `ALTER TABLE` locks
the table until the commit, so writes wait for that time.

### Actions

The vocabulary is the `AdminAuditAction` Literal. It is not a database CHECK,
so a new action needs no migration.

| Action | Written by |
|---|---|
| `reauth.confirmed` | `POST /admin/reauth` |
| `reauth.failed` | a wrong password, anywhere the gate runs |
| `event.owner_assigned` | `POST /admin/events/{id}/owner` (older rows also came from `POST /events/{id}/transfer-ownership`, see below) |
| `event.deleted` | `DELETE /admin/events/{id}` (older rows also came from `DELETE /events/{id}`, see below) |
| `event.featured`, `event.unfeatured` | `PUT /admin/events/{id}/featured` and `PATCH /events/{id}/featured`, only when the flag changes |
| `user.created` | `POST /users/` (never with the platform role) |
| `user.updated` | `PATCH /users/{id}`; `details.fields` names the changed fields, never their values |
| `user.approved` | `POST /users/{id}/approve`, only when the status changes |
| `user.rejected` | `POST /users/{id}/reject`, with the reason |
| `user.suspended` | `POST /admin/users/{id}/suspend`, only when the account was active. The reason is the superadmin's; the message the person reads is not logged (it is a value). `details.notified` says whether a message went out |
| `user.reinstated` | `POST /admin/users/{id}/reinstate`, only when the account was suspended |
| `user.admin_granted`, `user.admin_revoked` | `PUT /admin/users/{id}/platform-admin`, only when the role changes |
| `user.content_transferred` | `POST /admin/users/{id}/transfer-ownership`; the target is the source account, `details` has `to_user_id`, `to_label`, `events`, `tasks` |
| `user.deleted` | `DELETE /admin/users/{id}`; `details.transferred_to` is the account that took the content, or `null` when nothing was moved |
| `list_guest.erased` | `POST /admin/list-guests/{id}/erase`, by the guest's id only |
| `list_guest.mail_suppression_lifted` | `POST /list-guests/mail-suppressions/lift`, with no target and no address |
| `personal_data.viewed` | `record_view`, see below |

The rows of the critical account and guest actions have the reason,
`confirmed_by_password = true` and `details.reauth`, like the event ones.
Before this, a `user.suspended` row written by `PATCH` carried the message to
the person (`rejection_reason`) as its reason; rows from then on carry the
superadmin's reason, and the message is never logged.

One `PATCH /users/{id}` writes at most one row, `user.updated`. A roles change
that leaves `admin` alone is `user.updated` with `roles`; editing the message of
a suspended account is `user.updated` with `rejection_reason`.

Rows with `details.via = "event_route"` come from before the owner's routes
refused a superadmin. Until then `DELETE /events/{id}` and
`POST /events/{id}/transfer-ownership`, used by a superadmin who did not own the
event, wrote `event.deleted` (with the event's dates) or `event.owner_assigned`
(with the new owner's id and label), without a reason and with
`confirmed_by_password = false`. Those routes write no row any more, but the
old rows stay (the table is append-only), and the activity page still shows
them: the reason and the confirmation read "–" and the new owner's label is
taken from `details` as on any other `event.owner_assigned` row. A superadmin
acting on their own event through those routes is just its owner, and no row
is written, then as now.

### Views of personal data

`record_view` writes `personal_data.viewed` with `details.scope`, and at most
one row per superadmin, scope and target in 10 minutes (`VIEW_DEDUPE`).
Reloading or paging a list writes nothing new. Changing a filter within those
10 minutes writes nothing new either, since a list view has no target id. The
race between the check and the insert is harmless: at worst two rows for one
look.

| Scope | Endpoint | Target | Details |
|---|---|---|---|
| `user_list` | `GET /users/` | `user_list` | `status_filter`, `has_query`, `result_count` |
| `user_profile` | `GET /users/{id}` | the user, with short label | |
| `owner_candidates` | `GET /admin/events/{id}/owner-candidates` | the event, with name | `result_count`; the optional `reason` query parameter becomes the row's reason |
| `list_guest_search` | `GET /list-guests` | none | `result_count` |
| `list_guest_export` | `GET /list-guests/{id}` | `list_guest`, id only | |
| `reporting_overview` | `GET /reporting/overview` by a superadmin | `report` | `date_from`, `date_to` |
| `reporting_export` | `GET /reporting/export` by a superadmin | `report` | `date_from`, `date_to` |

The search text (`q`) is never stored, only whether there was one.
`result_count` is every match, not the length of the page shown.

## The overview

A fixed number of aggregate queries in `crud/admin_overview.py`, however big
the platform is. Let `now` be the request time and `d` the days asked for. The
current period is `[now - d, now)`, the previous one `[now - 2d, now - d)`.

- **Accounts**: in all, and new in each period. Sandbox accounts and list
  guests are left out.
- **Active accounts**: accounts with a session used in the period,
  `coalesce(last_used_at, created_at)` of `auth_sessions`. A rotated row keeps
  the original sign-in time in `created_at`, so that column alone would miss
  people who stay signed in. A fresh registration counts as active, because
  registering opens a session.
- **Bookings** and **list sign-ups**: bookings created in each period,
  whatever their status now. Sign-ups are the ones with a `shared_list_id`.
  Sandbox bookings are left out through the task: a sandbox's list guests are
  not `is_sandbox` themselves.
- **Events running and upcoming**, each judged on the event's own clock, every
  `status` counted.
- **Sandboxes active** against `SANDBOX_MAX_ACTIVE`.

What needs attention (`attention`), each block with `needs_attention`:

| Block | Needs attention when |
|---|---|
| Pending registrations | any are waiting (whatever `REGISTRATION_MODE` is now), with the oldest |
| Events without owner | an event that is not over has no owner who is active, approved and a real account. Up to three are named |
| Guest mail limit | an event sent `GUEST_MAILS_PER_EVENT_PER_DAY` or more guest mails (sign-ups aside) in the last 24 hours |
| Storage deletions | files wait in `storage_deletions` and the oldest has waited more than an hour. The queue is drained every minute by default (`STORAGE_GC_INTERVAL_SECONDS`), so that means deletes are failing |
| Sandbox | `SANDBOX_ENABLED` and at least 80 % of `SANDBOX_MAX_ACTIVE` in use |

`open_items` counts the blocks that need attention; the guest mail list counts
as one block. `weekly_signups` is 12 ISO weeks of new accounts in
`EVENT_TIMEZONE`, oldest first, with 0 for empty weeks. `recent_activity` is
the six newest feed items.

## The events table

`GET /admin/events` lists every non-sandbox event, whatever its status. The
filters are `all`, `running`, `upcoming`, `past` and `no_owner` (no usable
owner and not over, as in the overview). `q` matches the event's name only,
never a person. Running events come first, then upcoming ones, both soonest
first, then past ones, most recently ended first. A page costs seven queries,
however many rows it has.

Each row has:

- the owner shown, as a short label: the active owner with the earliest
  membership, otherwise the earliest owner, otherwise none. `has_active_owner`
  says whether any owner could act.
- `member_count`, list guests not counted.
- `slots_booked` and `slots_total` over every shift of every task, with
  confirmed bookings capped at each shift's places, so an overbooked shift
  counts as full. `booked_percent` is `null` without places.
- `last_activity_at`: the newest of the event's creation and the newest
  membership, task, shift, booking, shared list and help call.
  `events.updated_at` is not used, because nothing updates it.

## Assigning an owner

`POST /admin/events/{id}/owner` with `user_id`, `notify` (default true),
`reason` and `password`. It is for an event whose owner is gone or cannot act,
so the new owner need not be a member yet. In one transaction:

1. Lock the event row. Missing or sandbox: `404 event.not_found`.
2. `require_recent_reauth`.
3. Check the target. Missing, sandbox or list guest: `404
   user.transfer_target_not_found`. Suspended: `400
   user.transfer_target_inactive`. Not approved: `422
   admin.owner_target_unapproved`.
4. Already the only owner: `422 event.already_owner`.
5. Make the target owner, and every other owner an admin. That also repairs an
   event with two owners, which the old superadmin transfer could leave. The
   target's join request goes, as on an accepted invitation, and approving a
   request never changes the role of someone already in the event.
6. Move `events.created_by_id` to the target. **This is load-bearing**: that
   foreign key is `ON DELETE CASCADE`, so left on the old owner, deleting that
   account later would delete the event too.
7. Write `event.owner_assigned` with the reason and, in `details`, the new
   owner's id and label, the role they had before, and the former owners' ids
   and labels.
8. With `notify`, the new owner gets the usual role-changed notice after the
   commit.

## Deleting an event

`DELETE /admin/events/{id}` locks the event (sandbox: 404), runs the gate,
writes `event.deleted` with the name, dates and member count taken before the
delete, then deletes and commits in the route. It commits there, as the
owner's `DELETE /events/{id}` does, so a deferred constraint
(`tasks.location_id`) fails in this request and takes the audit row back with
the delete.

Both routes delete with a plain `session.delete`. Tasks, shifts and bookings
stay, with `event_id` NULL (`tasks.is_sandbox` keeps an orphaned sandbox task
out of every list). Voucher rows go with the event, so nothing needs settling
([`VOUCHERS.md`](VOUCHERS.md)). Files are queued for deletion by triggers
([`STORAGE.md`](STORAGE.md)).

## The platform feed

`GET /admin/activity` rebuilds what happened lately from the tables
themselves, in one `UNION ALL` (`crud/admin_activity.py`):

| Kind | From | One item per |
|---|---|---|
| `event.created` | `events` | event. `actor_label` is the short label of its *current* owner, since `created_by_id` moves with ownership |
| `accounts.registered` | `users` (sandbox and list guests left out) | hour, with `count` and `pending_count` |
| `shared_list.signups` | bookings through a shared list | list and hour, with `count` and `guest_count` |
| `help_request.created` | `help_requests` | help call, with `count` = people reached |
| `event.members_joined` | `event_memberships`, list guests and sandbox accounts left out, and so is the membership made within a minute of the event (its creator's). That is decided by time, not by today's role, so a change of owner rewrites no past item | event and hour, with `count` |

Sandbox events are left out of every source.

A page always ends at a local midnight in `EVENT_TIMEZONE`, so the screen
never splits a day across two pages. The feed takes the `limit` newest items
older than `before`, then the rest of the day the last of them fell on.
`next_before` is that day's midnight (naive UTC), or `null` when nothing older
is left. `before` is naive UTC; a value with a zone is converted. A page shows
at most 500 items of its last day: the rest of a busier day is skipped,
`truncated` is `true`, and the next page starts the day before. One query per
page, plus an `EXISTS` only when a truncated day might be the last. Hours are
local hours in `EVENT_TIMEZONE`, so in a zone a half hour off UTC no hourly
item straddles midnight.

What the feed leaves out, because the tables cannot tell it:

- an event being published (there is no `published_at`);
- an event copied from a template or cloned (there is no source column);
- sandboxes started (their rows are deleted at the end of their time);
- archiving, visibility and role changes, cancellations (there is no
  `cancelled_at`), and every deletion;
- approvals and suspensions. These are in the audit log instead.

## The system block

`AdminOverview.system` makes no outside calls:

- `migrations_current`: whether the database's `alembic_version` is the one
  head in the code. The heads are read once per worker, without
  `alembic.ini`. If either side cannot be read, it is `null` and a warning is
  logged; the overview never fails because of it.
- `app_version`: the `APP_VERSION` setting, or `null` when it is `dev`. The
  frontend can then fall back to its own build version (`__APP_VERSION__`). The production image gets the
  release tag as a build argument ([`deployment.md`](deployment.md#app-version)).
- `sentry_enabled`: a Sentry DSN is set and the environment is not `local`,
  the condition `main.py` starts Sentry under.
- The switches in use: `REGISTRATION_MODE`, Turnstile, whether mail is
  configured, the sandbox settings, `SHARED_LISTS_ENABLED`, `STORAGE_BACKEND`.

## Not covered yet

- **Superadmin access inside other people's events is not audited**, apart
  from reporting. The role passes every check in `permissions.py`, so a
  superadmin can read member lists, availability and bookings of any event,
  and none of that writes a row. Auditing it means a hook in the permission
  gates; that is a later step.
- **A sandbox is not hidden from every event route.** `require_event_role`
  passes the superadmin on any event, a stranger's demo included, so the routes
  that check only the role and not `require_event_visible` (in `events.py` the
  roster, `update_event`, `shift-dates`, staffing, availability, invitations and
  join requests; in `teams.py`, `event_logos.py` and others too) let them read
  or change a sandbox by id, and `POST /events/{id}/clone` answers
  `403 sandbox.clone_disabled` rather than 404. The `/admin` routes and the
  owner's delete and hand-over do answer 404. The fix belongs in one place (the
  role gate refusing a stranger's sandbox) rather than route by route.
- There is no screen for list guests: `GET /list-guests`, the export and
  `POST /admin/list-guests/{id}/erase` are answered by hand (curl, see
  [`SHARED_LISTS.md`](SHARED_LISTS.md#data-subject-requests)). A screen is a
  feature of its own, with its own privacy decisions.
- The feed and the overview scan `users`, `bookings` and `auth_sessions`
  without an index on `created_at` or `last_used_at`. That is fine at today's
  size; add indexes if it gets slow.

## Error codes

| Code | Status | When |
|---|---|---|
| `admin.reauth_required` | 403 | a critical action without a password and without a recent confirmation; carries `grace_minutes` |
| `admin.password_incorrect` | 403 | a wrong password |
| `admin.owner_target_unapproved` | 422 | the new owner's registration is not approved |
| `admin.self_target` | 409 | suspending, demoting or deleting one's own account through `/admin/users/{id}`, before the password check |
| `event.admin_route_required` | 403 | `DELETE /events/{id}` or `POST /events/{id}/transfer-ownership` by a superadmin who does not own the event; `detail` names the `/admin` route. After the sandbox 404, before any write |
| `event.already_owner` | 422 | the new owner already is the only owner |
| `event.feature_requires_public` | 422 | featuring a private event |
| `event.sandbox_not_featurable` | 422 | featuring or unfeaturing a demo through `PATCH /events/{id}/featured` |
| `event.not_found` | 404 | a missing or sandbox event on any `/admin/events/{id}` route |
| `user.critical_field` | 422 | `PATCH /users/{id}` changing `is_active` or the admin role (an explicit `null` included) or an administrator's address, or `POST /users/` with `admin` in `roles` |
| `user.not_found` | 404 | a missing, sandbox or list-guest account on any `/admin/users/{id}` route, before the password check |
| `user.owns_content` | 409 | deleting an account that still owns events or tasks without `transfer_to_user_id`, before the password check |
| `guest_signup.not_found` | 404 | erasing something that is not a list guest, a demo's guest, or one merged away meanwhile; before the password check |
| `auth.no_password_set` | 400 | re-auth for an account without a password |
| `auth.rate_limited` | 429 | the sixth password attempt in 15 minutes |

Each has an entry in the frontend's `errorCodes` namespace, in both locales.

## Tests

- `tests/api/routes/test_admin_access.py`: every `/admin` route refuses
  anonymous, ordinary and suspended callers, and carries `require_superuser`.
- `test_admin_overview.py`, `test_admin_events.py`, `test_admin_activity.py`,
  `test_admin_reauth.py`, `test_admin_audit_hooks.py` in the same folder.
- `test_admin_users.py`: the six account and guest actions (404 before the
  gate, no password, wrong password, the audit rows, the grace, the
  notifications) and what the older `/users` routes still do.
- `test_admin_audit_hooks.py` also has the owner's event routes refusing a
  superadmin who does not own the event (as non-member, admin and member),
  with nothing written; `test_testing.py` the TESTING-only deletes and that
  no `/testing` route exists without `TESTING`.
- Frontend: `views/admin/__tests__/UsersView.spec.ts`,
  `components/admin/users/__tests__/DeleteUserDialog.spec.ts`,
  `views/admin/__tests__/AdminEventsView.spec.ts` and
  `components/events/__tests__/EventMembers.spec.ts` (owner and superadmin
  branches); E2E `e2e/tests/authenticated/destructive.spec.ts`,
  `admin-events.spec.ts` and `multi-user/event-members.spec.ts`. The platform
  area itself: `platform-area.spec.ts`, `admin-platform-*.spec.ts` and
  `mobile/admin-areas.spec.ts`.
- `tests/logic/test_admin_labels.py` and
  `tests/migrations/test_admin_audit_schema.py` (the triggers).
