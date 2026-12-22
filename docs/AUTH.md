# Authentication

WirkSam authenticates people itself, against its own database. There is no
identity provider, no JWKS endpoint and no third party that can lock everybody
out by having an outage.

This document covers the token model, the refresh cookie, rotation and reuse
detection, the two email-borne flows, and the settings that tune all of it. For
*authorisation* — who may do what inside an event — see the Auth Pattern section
of `CLAUDE.md`; nothing here touches it. Authentication decides *who is calling*,
`app/logic/permissions.py` decides *what they may do*, and those two questions
have stayed independent on purpose.

## The two tokens

Sessions are split across two credentials with deliberately opposite properties.

| | Access token | Refresh token |
|---|---|---|
| Format | HS256 JWT | opaque, `secrets.token_urlsafe(32)` |
| Lifetime | 15 minutes | 30 days, sliding |
| Where the client keeps it | memory only | httpOnly cookie |
| Where the server keeps it | nowhere | `auth_sessions.refresh_token_hash` (sha256) |
| Revocable | no | yes |
| Sent with | `Authorization: Bearer …` on every API call | the cookie, on `/api/v1/auth/*` only |

The access token is stateless, so every request validates locally with no
database round-trip beyond the user row it names. Fifteen minutes is the
entire mitigation for a stolen one, with one exception: when a mailed link takes
an account over (a password reset, or the verification link of a
`SUPERADMIN_EMAILS` address), `users.sessions_revoked_at` is stamped and `deps`
refuses every access token issued at or before it (`401 auth.session_revoked`).
It is a column on the row every request loads anyway, so it costs nothing. Everything long-lived is the refresh
token, which is a row: revoking a session is an `UPDATE`, and a signed-out
device stops working immediately rather than when its JWT happens to lapse.

Claims are minimal (`app/core/security.py`):

- `sub` — the `users.id` UUID. It is the primary key, so resolving a request to
  a `User` is one lookup with no second identity path to keep in sync.
- `jti` — the `auth_sessions.id` the token was minted for, which is what ties a
  stateless token back to a revocable session.
- `typ` — always `"access"`. A JWT with any other type is refused.
- `iat` / `exp`.

There is deliberately **no `aud` claim**: setting one obliges every `jwt.decode`
call in the codebase to pass a matching `audience=` argument or raise, for no
benefit in a system with one issuer and one audience. Nothing role-shaped is
embedded either, so a permission change takes effect on the next request rather
than whenever the token expires.

## The refresh cookie

Set by `/auth/register`, `/auth/login` and `/auth/refresh`; cleared by
`/auth/logout`. Attributes come from settings and are listed in
`app/api/routes/auth.py::_set_refresh_cookie`:

- `httponly=True` — JavaScript can never read it, which is what makes it safe to
  keep across a page reload when the access token cannot be.
- `path=/api/v1/auth` — it is attached to the auth endpoints and nothing else. A
  request that cannot spend the refresh token should not be carrying it.
- `secure` from `REFRESH_COOKIE_SECURE`, `samesite` from
  `REFRESH_COOKIE_SAMESITE`.
- **No `Domain` attribute**, ever. Omitting it yields a host-only cookie. The
  apex this API is deployed under hosts unrelated applications, and a `Domain`
  cookie would be sent to every one of them.

Two failure modes here are invisible from the server and worth naming:

- `SameSite=None` without `Secure` is rejected outright by browsers. `config.py`
  refuses to start on that combination rather than let it become "the session
  silently ends at the first refresh".
- A `Set-Cookie` that clears the cookie must match every attribute used to set
  it — path included, absence of a domain included. A mismatch creates a
  *second*, empty cookie and leaves the original alive, which reads as "logout
  does nothing".

## Rotation and reuse detection

Every successful `/auth/refresh` **revokes the presented session and creates a
new row**, rather than swapping the hash in place. That costs one row per
refresh and buys the property the whole design exists for: after rotation the
old digest still matches something, and what it matches is a dead session.

`app/logic/auth/tokens.py::rotate_refresh_session` has four outcomes:

1. **No such token** → 401 `auth.invalid_token`. The value never existed here,
   or its row was cascaded away with a deleted account.
2. **Already revoked** → treated as theft. Either the token was rotated away (so
   someone kept a copy of a secret they should have discarded) or the session
   was ended deliberately and someone kept the cookie. Both mean the account may
   be in two pairs of hands, so **every** session that account owns is revoked
   and everyone signs in again. 401 `auth.session_revoked`, logged at WARNING
   with the user id and no token material.
3. **Expired** → 401 `auth.token_expired`, and the row is closed on the way out
   so a later replay lands in the theft branch rather than the expiry branch.
4. **Live** → revoke, mint, hand back. The successor inherits the original
   `created_at` so the Security settings list keeps showing when the device
   actually signed in, and `reauthenticated_at`, so a superadmin's password
   confirmation outlives the refresh (see [Re-authentication](#re-authentication)),
   and `family_id`, which names the device across all its rows.

The expiry window slides: each rotation gets the full 30 days again, so a weekly
user stays signed in indefinitely while an abandoned session dies thirty days
after it was last touched.

The known false positive is two tabs refreshing in the same instant, where the
second still holds the token the first just spent — that signs the account out
everywhere. The frontend dedupes concurrent refreshes behind a single promise
precisely so this stays theoretical. Do not "fix" it with a grace window in
which a spent token still works; that is exactly the hole rotation closes.

Rotation must be durable before the client is told its new token works, and it
is: `deps.get_db` commits *before* the response is sent, so a client that
immediately reuses its new cookie cannot outrun its own rotation.

## Email-borne tokens

Verification and password-reset links carry opaque tokens stored in
`user_tokens` — hashed, single-use, and purpose-bound, so a verification link
that escapes an inbox cannot be replayed as a password reset.

| Purpose | Lifetime | Setting |
|---|---|---|
| `verify_email` | 48 hours | `EMAIL_VERIFY_TOKEN_EXPIRE_HOURS` |
| `reset_password` | 1 hour | `EMAIL_RESET_TOKEN_EXPIRE_HOURS` |

The lifetimes differ by more than an order of magnitude on purpose. A reset link
is a live password sitting in an inbox. A verification link grants nothing on
its own — **sign-in is not blocked on an unverified address**; verification is a
soft nudge in the UI — and is routinely opened the next day on a phone. The one
exception is an address listed in `SUPERADMIN_EMAILS`, for which verification is
what makes the account the platform admin (see
[Bootstrapping](#bootstrapping-the-first-administrator)).

A verified address stays verified only while it is the address on the account.
When a superadmin changes someone's address (`PATCH /users/{id}`), the account
is unverified again and every verification and reset link still waiting in the
old inbox is spent (`service.forget_verification_if_moved`): a token is bound to
the user, not to the address it was mailed to. Nobody can change their own
address. Redeeming a reset link confirms the address too, since it proves the
mailbox just as well.

Flow notes:

- `POST /auth/forgot-password` answers **202 in every case** and says nothing
  about whether the address exists. The mail is scheduled as a background task
  so the response latency cannot leak the answer either. For a
  volunteer-scheduling app, "does this person have an account here?" is a real
  disclosure.
- `POST /auth/reset-password` revokes **all** of that account's sessions, and
  cuts off the access tokens already handed out (`users.sessions_revoked_at`).
  Someone reaching for a reset is usually telling us they think the account is
  in somebody else's hands; leaving that somebody's cookie alive would make the
  reset decorative.
- `POST /auth/verify-email` only confirms the address, except for a
  `SUPERADMIN_EMAILS` address that is not an active admin yet or whose address
  was never confirmed (`service.mailbox_takeover_due`). There it answers
  `409 auth.password_required` (leaving the link unspent) until a `password`
  comes with it, and then takes the account over exactly like a reset: new
  password, every session and access token gone, the Telegram, push and
  calendar-feed channels dropped, then the admin role. See
  [Bootstrapping](#bootstrapping-the-first-administrator).
- Sign-in, refresh and a takeover by a mailed link all lock the `users` row
  (`crud_user.lock`) before they touch sessions. Without that, a sign-in that
  checked the old password, or a refresh that read its session as live, could
  add a session after the takeover had listed the ones to revoke. A refresh
  also refuses a session minted at or before `users.sessions_revoked_at`.
- `POST /auth/change-password` revokes every session **except the caller's own**
  — being signed out of the tab you just used reads as a bug. Its password
  check is rate-limited per account (`password_confirm`), so a stolen access
  token is no password oracle.
- `POST /auth/verify-email` is unauthenticated on purpose: the link is routinely
  opened in a different browser from the one that registered.

### Mail delivery

`app/logic/auth/emails.py` talks to SMTP directly and **bypasses
`NotificationService` entirely**. That service needs a seeded `NotificationType`
row, writes an in-app notification alongside the mail, applies the recipient's
per-channel preferences — so someone who turned email notifications off would
never receive a password reset — and BCC-batches recipients from the first one's
body. All three are wrong for a message carrying a one-time token.

Delivery is gated on `settings.emails_configured` alone, **not** on
`emails_enabled` (which is `ENVIRONMENT != "local"`): local development and the
e2e stack both run `ENVIRONMENT=local` against the mailcatcher container on port
1025, and honouring `emails_enabled` would mean nobody could ever finish a
registration outside production. When SMTP is not configured at all, the link is
written to the log at WARNING so a local flow can still be completed, and the
function returns `False`. It never raises — a mail failure must not surface as
an HTTP error.

## Endpoints

All under `/api/v1/auth` (`app/api/routes/auth.py`). Function names are API:
`custom_generate_unique_id` turns `{tag}-{function_name}` into the operation id,
which becomes the generated client's method name — `login` under `tags=["auth"]`
is `authLogin()`. Renaming a function here renames a method in the frontend.

| Method | Path | Auth | Result |
|---|---|---|---|
| POST | `/auth/register` | — | 201 `TokenResponse`, sets cookie, schedules verify mail |
| POST | `/auth/login` | — | 200 `TokenResponse`, sets cookie |
| POST | `/auth/refresh` | cookie | 200 `RefreshResponse`, rotates cookie |
| POST | `/auth/logout` | cookie | 204, revokes session, clears cookie |
| POST | `/auth/forgot-password` | — | 202 always |
| POST | `/auth/reset-password` | — | 204, revokes **all** sessions |
| POST | `/auth/verify-email` | — | 204; 409 `auth.password_required` for a listed address without `password` |
| POST | `/auth/resend-verification` | `AnyUser` | 202 always |
| POST | `/auth/change-password` | `CurrentUser` | 204, revokes all *other* sessions |
| POST | `/auth/sandbox` | — | 201 `SandboxSessionResponse`, sets cookie, seeds a demo |
| DELETE | `/auth/sandbox` | `CurrentUser` | 204, purges the demo, clears cookie |
| GET | `/auth/sessions` | `CurrentUser` | `list[AuthSessionRead]` |
| DELETE | `/auth/sessions/{id}` | `CurrentUser` | 204 |

The router keeps its own `/auth` prefix rather than living under `/users`,
because `GET /users/{user_id}` is a catch-all: a literal `/users/login`
registered after it would be shadowed silently.

Failures are RFC 7807 problems (`raise_problem`) carrying an `auth.*` code the
frontend translates through its `errorCodes` i18n namespace: `auth.invalid_credentials`,
`auth.email_taken`, `auth.invalid_token`, `auth.token_expired`, `auth.rate_limited`,
`auth.weak_password`, `auth.no_password_set`, `auth.session_revoked`,
`auth.session_not_found` — plus, from the superadmin's password check
([Re-authentication](#re-authentication)), `admin.reauth_required` and
`admin.password_incorrect`, and, from the two demo endpoints,
`sandbox.disabled`, `sandbox.capacity_reached`, `sandbox.forbidden` and
`sandbox.not_available`. A code with
no i18n entry renders as the raw string on screen, and a bare `HTTPException`
carries no code at all.

## Data model

- **`users.subject`** — this application's own opaque identity string. It was
  renamed in place from the identity-provider column it replaced; the
  `20260823_0001` migration has the details. The prefixes are behavioural, not
  cosmetic: `demo|` accounts are
  the ones every notification channel refuses to send mail to, `sandbox|`
  accounts are the throwaway guests behind the "try a test event" button and are
  refused the same way (see [`SANDBOX.md`](SANDBOX.md)), `test|` accounts
  are the ones `POST /testing/reset` is allowed to delete, `listguest|` rows
  are the people who signed up through a shared list without an account (see
  below), and password accounts get `local|<uuid4hex>`.
- **`users.password_hash`** — bcrypt, nullable. Null means the account has no
  password (demo, test, list guest, or provisioned before local auth existed).
- **`users.email`** — unique case-insensitively via a partial index on
  `lower(email) WHERE email IS NOT NULL`. The column stays nullable because
  legacy rows have no address; registration requires one.
- **`auth_sessions`** — one row per signed-in device. `refresh_token_hash`
  (sha256 hex, unique), `expires_at`, `revoked_at`, `last_used_at`, plus
  `user_agent` / `ip_address` as display labels for the Security settings card.
  Those two are self-reported and are **never** an authentication signal.
  `reauthenticated_at` (naive UTC, nullable) is when a superadmin last
  confirmed their password on this device, and `family_id` (indexed) is the
  device: drawn at sign-in and copied by every rotation, so at most one row of
  a family is live; see [Re-authentication](#re-authentication).
- **`user_tokens`** — one row per outstanding verification or reset link:
  `purpose`, `token_hash`, `expires_at`, `consumed_at`.

Both new tables use `ondelete="CASCADE"` on their user FK — `SET NULL` on a user
FK is forbidden in this schema (see `backend/app/models/CLAUDE.md`), and cascade
also means deleting an account destroys every credential that could reach it in
the same statement.

All stored datetimes are **naive UTC**: `datetime.now(timezone.utc).replace(tzinfo=None)`.
Comparing a naive `expires_at` against an aware `now()` raises `TypeError` — and
it would do so in the refresh path, on a live session, rather than anywhere a
test would notice.

### Guests of shared lists

Someone who signs up through a shared list becomes a `users` row with
`is_list_guest = true`, `email` NULL and `password_hash` NULL; their address
lives in `shared_list_guests`, never in `users.email`
([`SHARED_LISTS.md`](SHARED_LISTS.md#a-guest-is-a-users-row)). So `authenticate`
can never succeed for one, no `auth_sessions` row is ever created, and login,
password reset, `auth.email_taken` and `sync_superadmin_role` never see one.

`app/api/deps.py::_refuse_list_guest` is the second wall: every dependency that
loads a user (`CurrentUser`, `CurrentSuperuser`, `AnyUser`, `QueryTokenUser`
and the `X-Test-User-Email` path) answers **403 `auth.guest_account`** for a
guest, unconditionally, unlike `_refuse_unusable`, which `AnyUser` skips.
`AccessClaimsDep` loads no row and cannot check, which is acceptable because no
token for a guest can exist.

A guest manages their sign-ups through a manage link instead, an HMAC over the
guest's id and a nonce, never stored and never a session. It is described in
[`SHARED_LISTS.md`](SHARED_LISTS.md#guest-tokens).

## Rate limiting

`app/core/rate_limit.py` is a small in-process fixed-window counter — there is
no Redis in this stack. **Limits are therefore per worker process**, and the
image runs `fastapi run --workers 4`, so the effective ceiling is roughly four
times each number below. That is an accepted approximation: these limits exist
to make online guessing and inbox flooding pointless, not to be exact.

| Bucket | Limit | Key |
|---|---|---|
| `login` | 10 / 5 min | `<ip>\|<email>` |
| `register` | 5 / hour | `<ip>` |
| `forgot_password` | 5 / hour | `<ip>\|<email>` |
| `reset_password` | 10 / hour | `<ip>` |
| `resend_verification` | 3 / hour | `<user id>` |
| `password_confirm` | 5 / 15 min | `<user id>` |

Login is keyed on IP *and* address together on purpose: keying on the IP alone
would let one household's shared connection lock out everybody behind it, and
keying on the address alone would let anyone lock a known user out of their own
account by failing ten logins on their behalf.

Shared lists add five buckets for callers who never sign in:
`shared_list_view_limiter`, `shared_list_miss_limiter`,
`shared_list_signup_limiter` (keyed `<ip>|<code>`),
`shared_list_signup_ip_limiter` and `guest_manage_limiter`. Their numbers and
keys are in [`SHARED_LISTS.md`](SHARED_LISTS.md#rate-limits). Because these
counters are per worker, the real fence there is the daily ceilings counted in
the database.

The whole limiter is a **no-op under `settings.TESTING`**. Six parallel
Playwright workers would otherwise trip any sane per-IP limit, and it would read
as flakiness rather than as a limit doing its job.

The IP is the address the last trusted proxy saw. Behind Traefik the socket's
peer is the proxy for every caller, so uvicorn's `ProxyHeadersMiddleware`
(`app/main.py`) replaces it with the rightmost `X-Forwarded-For` entry that is
not a trusted proxy (`FORWARDED_ALLOW_IPS`; loopback and the private ranges by
default). Each proxy appends to that header, so whatever a caller sends itself
ends up to the left and is never picked. Behind Cloudflare both Traefik and the
API have to trust Cloudflare's ranges, or every caller becomes a Cloudflare edge
server: see [deployment.md](deployment.md#behind-cloudflare).

## Bot protection on registration

Rate limiting caps how *fast* accounts can be created; it cannot tell a person
from a script. A bot that registers five accounts an hour and then waits is
inside every ceiling above. So `POST /auth/register` and the shared-list
sign-up, `POST /public/shared-lists/{code}/signups` — the two endpoints that
turn an anonymous caller into a row in `users` and a message to an arbitrary
address — sit behind a [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/)
challenge as well.

The browser solves the challenge, the form posts the resulting token as
`turnstile_token`, and `app/core/turnstile.py` asks Cloudflare's `siteverify`
whether that token is one it issued. A refusal is **403 `auth.captcha_failed`**,
raised before anything is written — no user row, no verification mail.

Four properties are deliberate:

- **Enforcement is opt-in, gated on `TURNSTILE_SECRET_KEY` alone.** Unset means
  no check at all, which is what local development, the test suite and the E2E
  stack run with — no Cloudflare account required to work on this repository.
  It is *not* gated on `ENVIRONMENT`, so a staging deployment that configures
  the key exercises the real path.
- **It fails closed.** A missing token, a rejected token, a malformed reply and
  an unreachable `siteverify` all count as "not human". Treating an outage as
  "must be human" would turn a Cloudflare incident into an open door, and would
  let an attacker who can *cause* that outage choose when it opens.
- **`remoteip` is not sent.** Cloudflare requires it to match the address that
  solved the challenge, and a dual-stack client routinely solves over IPv6 and
  posts over IPv4 — which would reject a real person. The token is already
  bound to the client that solved it.
- **The token is single-use.** Cloudflare answers `timeout-or-duplicate` the
  second time it sees one, so `RegisterView.vue` resets its widget after *any*
  failed submission. Without that, the retry after a "this address is taken"
  error would be refused for a reason unrelated to what the person just fixed.

**The action.** `verify_turnstile(token, *, expected_action=None)` also checks
the `action` Cloudflare reports when a caller names one. The shared-list sign-up
passes `expected_action="shared-list-signup"`, so its widget must be rendered
with that action (`TurnstileWidget`'s `action` prop), and a token solved on the
registration form does not pass it. Registration passes none and accepts any
action. Without Cloudflare the lists still work: outside `ENVIRONMENT=local`
the backend only warns at boot (`_recommend_turnstile_for_shared_lists`) when
they are on and `TURNSTILE_SECRET_KEY` is not.

The site key is public and reaches the browser as runtime config
(`window.__APP_CONFIG__.TURNSTILE_SITE_KEY`, written by
`frontend/docker-entrypoint.sh` from `TURNSTILE_SITE_KEY`); an empty value means
the widget never renders. Both halves come from one widget in the Cloudflare
dashboard — it is free, and needs no DNS change, so the domain does not have to
be on Cloudflare.

To exercise the real path locally, use Cloudflare's
[test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/).
They must be set as a pair — a dummy secret rejects real tokens and a real
secret rejects dummy ones:

| Behaviour | Site key | Secret key |
|---|---|---|
| always passes | `1x00000000000000000000AA` | `1x0000000000000000000000000000000AA` |
| always fails | `2x00000000000000000000AB` | `2x0000000000000000000000000000000AA` |

## Settings

All in `backend/app/core/config.py`; every one has a default, so `.env.example`
is enough to boot.

| Setting | Default | Notes |
|---|---|---|
| `SECRET_KEY` | `"changethis"` | Signs the access tokens. **Must** be changed outside local — `_enforce_non_default_secrets` warns locally and refuses to boot anywhere else. Give it at least 32 bytes; below that PyJWT warns on every encode. |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `15` | |
| `REFRESH_TOKEN_EXPIRE_DAYS` | `30` | Sliding, reset on each rotation. |
| `PASSWORD_MIN_LENGTH` | `8` | Upper bound is bcrypt's 72 **bytes** — not characters; a German umlaut costs two. |
| `REFRESH_COOKIE_NAME` | `wirksam_refresh` | |
| `REFRESH_COOKIE_SAMESITE` | `lax` | |
| `REFRESH_COOKIE_SECURE` | `None` | `None` derives from `ENVIRONMENT != "local"`; an explicit value in the env file wins. |
| `EMAIL_RESET_TOKEN_EXPIRE_HOURS` | `1` | |
| `EMAIL_VERIFY_TOKEN_EXPIRE_HOURS` | `48` | |
| `SUPERADMIN_EMAILS` | `[]` | See below. |
| `TURNSTILE_SECRET_KEY` | `None` | Unset disables the registration bot check entirely. See above. |
| `REGISTRATION_MODE` | `"open"` | `open`, `approval` or `invite`. See "Who may register" below. |
| `REGISTRATION_ALLOWED_DOMAINS` | `[]` | Email domains signup is limited to, comma-separated. Empty means any. |
| `REGISTRATION_INVITE_BYPASS` | `True` | A valid invitation skips the approval queue and the domain list. |

`SECRET_KEY` deliberately does **not** default to a freshly minted random value.
The image runs four workers, so a per-process random default would hand them
four different signing keys and roughly three requests in four would fail
verification — intermittently, in production only.

Rotating `SECRET_KEY` invalidates every outstanding access token (at most 15
minutes of disruption); refresh cookies survive it, because they are opaque and
validated against the database rather than a signature. It also invalidates
every shared-list guest's manage link, and changes the keyed hash that stands
for a guest's address, so the "never mail me again" list and the day's mail
counts stop matching any address (see
[`SHARED_LISTS.md`](SHARED_LISTS.md#guest-tokens)).

## Who may register

Open signup is the default, and it is what the hosted instance runs: an account
grants nothing until an event admits it, so there is nothing to approve. A
self-hosted deployment can put a door on it with three settings. Every rule
lives in `app/logic/auth/registration.py`, which `register_user` calls before
it writes a row.

| Mode | Who can sign up | What the new account is |
|---|---|---|
| `open` | anyone | approved |
| `approval` | anyone | `pending` until a superadmin approves it |
| `invite` | only someone holding a usable invitation | approved |

"Holding an invitation" means either the link the visitor arrived through
(`invitation_token` on `POST /auth/register`; the invite page hands it to the
form) or an open invitation addressed to their email. A revoked, used or
expired invitation does not count, nor does one for a different address, nor
one to a demo event, since anyone can start a demo. An invitation to be in
charge of a task (an organiser typed the address into a task's people in
charge) is an ordinary targeted invitation with the tasks linked
(`event_invitation_tasks`), so it counts the same way.

**How the invitation arrives.** An address with an account gets the
`event.invitation` notification, so its preferences apply. An address without
one gets the invitation mail directly (`app/logic/invitation_emails.py`,
through the same SMTP path as the verification mail), in the inviter's
language, with one button to `/invite/{token}`; before this, such an
invitation reached nobody. Because anyone can create an event and so mail
strangers, targeted invitations have daily limits, counted in the database
under an advisory lock per organiser and per address, so requests sent in
parallel cannot all pass the same count (`app/logic/invitations.py`,
`lock_invitation_quota`): 200 per organiser (`429
invitation.rate_limited`), 3 per address across the installation (`429
invitation.address_limited`), and one mail per invitation every ten minutes
(`last_sent_at`, `429 invitation.resend_too_soon`). The superadmin is exempt,
and the limits are off under `TESTING`, like the rate limiter.

`REGISTRATION_ALLOWED_DOMAINS` applies on top of any mode and refuses addresses
outside the list with `auth.email_domain_not_allowed`. With
`REGISTRATION_INVITE_BYPASS` on (the default), an invited address skips both
the domain list and the approval queue: an event admin who invited someone by
name has already made the decision the queue exists for.

Two exemptions keep a deployment from locking itself out. A valid invitation
lets its holder past the queue and the domain list (above). And an address in
`SUPERADMIN_EMAILS` is **never turned away**, in any mode, so the first
administrator can always be created. It is not let *in* on that basis, though,
because at signup nobody has shown they own the address: where the rules would
refuse it (no invitation, a domain outside the list) or queue it, the account
starts `pending` instead. Its own verification link then approves it and makes
it admin, once the person who opened it has chosen the account's password (see
[Bootstrapping](#bootstrapping-the-first-administrator)). Where the rules would
let anyone in (open mode, an allowed domain, a valid invitation), it is approved
like anyone, with no role until it is verified.

So on a restricted deployment, a stranger who registers a listed address without
access to its mailbox gets an account that can only read and delete itself, and
any existing superadmin is told (`user.registered`) that it is waiting. On an
open one they get what anybody gets, an account with no role. Either way the
role only ever comes with a link from the mailbox and a password chosen on the
page it opens (the confirmation link, or "forgot password"), which takes the
account away from them. Neither registering nor signing in grants it, so a
stranger also gains nothing if the owner confirmed the address before it was
listed. A blocked account (pending, rejected or suspended) can ask for
a new verification mail (`POST /auth/resend-verification` is `AnyUser`, and the
blocked screen offers it whenever the address is unconfirmed), and the router
guard lets `verify-email` and `reset-password` through for a blocked account,
so the link works in the tab that registered. A stranger can use that to send
the owner more confirmation mails (3 an hour), but opening one only hands the
owner the account.

On an "invite" or domain-restricted deployment this tells whoever tries which
addresses are listed: a listed address gets a pending account where any other
gets `403`. That was already so before addresses had to be confirmed, and it is
the price of never locking the first administrator out.

**The queue.** Approval is tracked in `users.approval_status` (`approved`,
`pending`, `rejected`), separate from `is_active`, which stays the moderation
switch. A pending or rejected account can sign in and read or delete its own
profile (`AnyUser`); every `CurrentUser` route refuses it with
`auth.account_pending` or `auth.account_rejected`, and the router guard shows
the waiting screen. Superadmins are notified of each new signup
(`user.registered`) and decide with `POST /users/{id}/approve` or
`POST /users/{id}/reject`, which notify the person (`user.approved`,
`user.rejected`). Those three notification types are only listed in the
preference screens while the mode is `approval`.

`GET /auth/registration-policy` is public and returns the three settings, so
the registration form can say "by invitation only" or "an administrator
approves new accounts" before anyone types.

## Bootstrapping the first administrator

`app/logic/auth/service.py::sync_superadmin_role` is the only *automatic*
mechanism that grants the platform `admin` role, and it grants it only to an
account whose address is **verified** (`users.email_verified`). The other way is
by hand: an existing superadmin can give or take the role through
`PUT /admin/users/{id}/platform-admin`, a critical action that asks for a
reason and their password, and each grant or removal is written to the audit
log (`user.admin_granted`, `user.admin_revoked`; see
[`ADMIN.md`](ADMIN.md#re-authentication)). `POST /users/` and
`PATCH /users/{id}` refuse the role (`422 user.critical_field`). For the first administrator, this
function is the only way. The list names a mailbox, and
typing an address into the registration form proves nothing about owning it:
without the check, whoever registered a listed address first would be the
administrator. It runs where the account proves the mailbox, or has proved it:

- `verify_email`, when the verification link is redeemed. This is the ordinary
  path: set `SUPERADMIN_EMAILS`, register with that address, open the link,
  choose the password on the page it opens. The account is made admin, approved
  and reactivated in that moment, in every registration mode. Without SMTP the
  mail is not sent and the link is written to the backend log instead
  (`logic/auth/emails.py`); locally, the mailcatcher inbox at
  `http://localhost:1080` has it.

  The password step is the point. Opening the link proves the mailbox, not who
  chose the account's password: somebody without the mailbox may have
  registered the address first and still be signed in. So a link that would
  promote the account also takes it over, like a reset: it sets the password
  typed on that page, revokes every session and cuts off every access token
  already handed out (`users.sessions_revoked_at`), and only then grants the
  role. Whoever opened the mail ends up holding the account; the squatter is
  signed out of an account they can no longer enter, and the Telegram chat,
  push subscriptions and calendar feed link they may have set up are dropped,
  or they would keep reading the administrator's notifications. The operator
  is signed out too and signs in again with the password they just chose.
- `reset_password`, which confirms the address as well (see below).

Neither registration nor sign-in grants it. A new account is unverified, and a
confirmed address proves nothing about who holds the password: the owner may
have opened the confirmation mail of an account somebody else registered,
before the address was listed. So an operator who adds their address to
`SUPERADMIN_EMAILS` *after* their account exists (the usual bootstrapping
order: they find no admin screens, then edit the env file) uses "forgot
password" and redeems that link.

**If the address is already taken.** If registering a listed address answers
`auth.email_taken` and you did not create that account, someone else did. Use
"forgot password", or open the confirmation mail they caused if you have not
yet: either asks you for a new password, signs everybody else out, confirms the
address and promotes the account, so it becomes yours. Register the listed address before you open signup
to anyone else and the question never comes up.

Admins created before this check existed keep their role (removal is not
mirrored, below). After upgrading, list the administrators whose address was
never verified and demote any you do not recognise:
`SELECT email FROM users WHERE roles ? 'admin' AND NOT email_verified;`

Matching is case-insensitive. Activation rides along, so a listed address is
reactivated if it was suspended — locking the only administrator out of their own
installation has no recovery path through the UI. That happens where the role is
granted: by a password reset, or by the verification link of a listed account
whose address is unconfirmed, which the suspended and rejected screens offer to
send again. Removal is deliberately not
mirrored: taking an address off the list does not strip the role, because roles
are also granted by hand in the admin screens and a startup reconciliation would
silently undo those.

Delete this function and a fresh deployment has no way to reach the admin screens
at all.

## Re-authentication

A superadmin confirms their password again before a critical action on
`/api/v1/admin` (assigning an event's owner, deleting an event). The gate is
`app/logic/admin/reauth.py::require_recent_reauth`; the whole flow is in
[`ADMIN.md`](ADMIN.md#re-authentication). The parts that touch authentication:

- The confirmation is stamped on `auth_sessions.reauthenticated_at` of the
  session the access token names (`jti`, read by `deps.current_session_id`).
  It holds for 10 minutes, on that device only, and ends with the session. An
  access token of another session gets no grace.
- `rotate_refresh_session` copies it to the successor row, or the grace would
  end at the next refresh. The grace is read from the device's live row, the
  unrevoked one sharing `family_id` with the row the token names. Logout,
  ending a session, a password change or reset and reuse detection revoke it,
  so they end the grace even for an access token that is still good.
- A wrong password is `403 admin.password_incorrect`, not
  `auth.invalid_credentials`, which is worded for sign-in. The failed attempt
  is written to the audit log and committed before the error is raised.
  No confirmation yet is `403 admin.reauth_required`. Neither is a 401, so the
  client does not try to refresh its token.
- Every attempt counts against `password_confirm` in the table above, shared
  with `POST /auth/change-password`.
- Under the E2E bypass there is no session, so nothing is stamped and every
  critical call has to carry the password.

## The E2E bypass

`X-Test-User-Email` (`app/api/deps.py`) resolves a request to a user by email,
with no token at all. It is reachable **only** while `settings.TESTING` is true,
and `config.py` refuses to construct settings with `TESTING` on in production.

It survived the move to local auth because in CI the Playwright browser origin
and `VITE_API_URL=http://backend:8787` are genuinely cross-site: a `SameSite=Lax`
refresh cookie is silently dropped, and `SameSite=None` requires `Secure`
requires HTTPS. Real-login E2E would pass locally and fail in CI. Replacing the
bypass with real logins is a separate change, not a leftover to tidy away.

A second header, `X-Test-Registration-Policy`, carries a JSON registration
policy (`{"mode": "approval", "allowed_domains": [], "invite_bypass": true}`)
that replaces the configured one for that request
(`app/logic/auth/registration.py::policy_for_request`). It exists because the
E2E backend runs four worker processes: a test cannot switch
`REGISTRATION_MODE` at runtime, since only the process that served the call
would see it. The header keeps the override per request, so specs for different
modes run in parallel. Like the user bypass, it is ignored unless `TESTING` is
on; a malformed one is a 400 so a spec cannot pass against the wrong mode.
