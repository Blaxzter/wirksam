import json
import warnings
from pathlib import Path
from typing import Annotated, Any, Literal, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import (
    AfterValidator,
    AnyUrl,
    BeforeValidator,
    EmailStr,
    HttpUrl,
    computed_field,
    model_validator,
)
from pydantic_core import MultiHostUrl
from pydantic_settings import BaseSettings, SettingsConfigDict
from typing_extensions import Self

PROJECT_DIR = Path(__file__).parent.parent.parent.parent
# The Garage secret .env.example ships with, so local development has a
# working bucket. A deployment must not keep it (``_require_s3_settings``).
EXAMPLE_S3_SECRET_ACCESS_KEY = (
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
)


def parse_cors(v: Any) -> list[str] | str:
    if isinstance(v, str) and not v.startswith("["):
        return [i.strip() for i in v.split(",")]
    elif isinstance(v, list):
        return v  # type: ignore[no-any-return]
    elif isinstance(v, str):
        return v
    raise ValueError(v)


def parse_domains(v: Any) -> list[str]:
    """Normalise an email-domain list: "@Example.org, b.org" -> ["example.org", "b.org"]."""
    items: list[Any]
    if isinstance(v, str):
        items = json.loads(v) if v.startswith("[") else v.split(",")
    elif isinstance(v, list):
        items = cast(list[Any], v)
    else:
        raise ValueError(v)
    cleaned = (str(item).strip().lstrip("@").lower() for item in items)
    return [domain for domain in cleaned if domain]


def parse_timezone(v: str) -> str:
    """Refuse a zone name the zone database does not know.

    For ``EVENT_TIMEZONE`` that stops the boot and for ``events.timezone`` it is a
    422, rather than a 500 on whichever request first asked whether a shift had
    ended. ``OSError``: a name that is a directory in the database ("Europe") or
    too long for a file name raises that instead of ``ZoneInfoNotFoundError``.
    """
    try:
        ZoneInfo(v)
    except (ZoneInfoNotFoundError, ValueError, OSError) as exc:
        raise ValueError(f"{v!r} is not a known time zone") from exc
    return v


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        # Use top level .env file (one level above ./backend/)
        env_file=PROJECT_DIR / ".env",
        env_ignore_empty=True,
        extra="ignore",
    )
    API_V1_STR: str = "/api/v1"
    FRONTEND_HOST: str = "http://localhost:5555"
    ENVIRONMENT: Literal["local", "staging", "production"] = "local"
    TESTING: bool | None = None
    # The release tag, baked into the backend image by the ``APP_VERSION``
    # build arg (``backend/Dockerfile``, ``deploy-production.yml``). "dev"
    # means unknown: the admin system block then reports no version.
    APP_VERSION: str = "dev"

    BACKEND_CORS_ORIGINS: Annotated[
        list[AnyUrl] | str, BeforeValidator(parse_cors)
    ] = []

    @computed_field  # type: ignore[prop-decorator]
    @property
    def all_cors_origins(self) -> list[str]:
        return [str(origin).rstrip("/") for origin in self.BACKEND_CORS_ORIGINS] + [
            self.FRONTEND_HOST
        ]

    PROJECT_NAME: str
    SENTRY_DSN: HttpUrl | None = None
    POSTGRES_SERVER: str
    POSTGRES_PORT: int = 8432
    POSTGRES_USER: str
    POSTGRES_PASSWORD: str = ""
    POSTGRES_DB: str = ""

    @computed_field  # type: ignore[prop-decorator]
    @property
    def SQLALCHEMY_DATABASE_URI(self) -> MultiHostUrl:
        return MultiHostUrl.build(
            scheme="postgresql+asyncpg",
            username=self.POSTGRES_USER,
            password=self.POSTGRES_PASSWORD,
            host=self.POSTGRES_SERVER,
            port=self.POSTGRES_PORT,
            path=self.POSTGRES_DB,
        )

    SMTP_TLS: bool = True
    SMTP_SSL: bool = False
    SMTP_PORT: int = 587
    SMTP_HOST: str | None = None
    SMTP_USER: str | None = None
    SMTP_PASSWORD: str | None = None
    EMAILS_FROM_EMAIL: EmailStr | None = None
    EMAILS_FROM_NAME: str | None = None  # type: ignore[assignment]

    @model_validator(mode="after")
    def _set_default_emails_from(self) -> Self:
        if not self.EMAILS_FROM_NAME:
            self.EMAILS_FROM_NAME = self.PROJECT_NAME  # type: ignore[assignment]
        return self

    @model_validator(mode="after")
    def _resolve_testing_flag(self) -> Self:
        if self.TESTING is None:
            self.TESTING = self.ENVIRONMENT == "local"  # type: ignore[reportConstantRedefinition]
        if self.TESTING and self.ENVIRONMENT == "production":
            raise ValueError("TESTING=true is not allowed in production")
        return self

    # Authentication
    #
    # Access tokens are short-lived HS256 JWTs the client holds in memory;
    # refresh tokens are opaque, rotated on every use, and stored only as a
    # SHA-256 hash in `auth_sessions`. SECRET_KEY signs the access tokens.
    #
    # SECRET_KEY deliberately defaults to the sentinel "changethis" rather than
    # to a freshly minted `secrets.token_urlsafe(32)`. The image runs
    # `fastapi run --workers 4` (backend/Dockerfile), so a per-process random
    # default would hand four workers four different signing keys and roughly
    # three requests in four would fail verification — intermittently, and only
    # in production. It also has to have *some* default: four CI workflows do
    # `cp .env.example .env` before booting the backend, and a required field
    # with no default kills all four with a validation error before a single
    # test runs. The sentinel is caught instead by _enforce_non_default_secrets
    # at the bottom of this class, which warns locally and refuses to boot
    # anywhere else.
    SECRET_KEY: str = "changethis"
    # An access token cannot be revoked, so the only lever against a stolen one
    # is how long it stays useful. Fifteen minutes; the refresh token below
    # carries the long-lived, revocable half of the session.
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    PASSWORD_MIN_LENGTH: int = 8

    # Refresh-token cookie
    #
    # The cookie is host-only (no Domain attribute) and scoped to
    # f"{API_V1_STR}/auth". Do not add a Domain setting to "fix" a cross-site
    # deployment: the apex that hosts the API also hosts unrelated
    # applications, and a Domain cookie is sent to every one of them.
    REFRESH_COOKIE_NAME: str = "wirksam_refresh"
    REFRESH_COOKIE_SAMESITE: Literal["lax", "strict", "none"] = "lax"
    # None means "derive from ENVIRONMENT" (see _resolve_cookie_secure). Local
    # development is plain HTTP, where a Secure cookie is dropped without a
    # word; every deployed environment sits behind TLS at Traefik. An explicit
    # True or False in the env file still wins.
    REFRESH_COOKIE_SECURE: bool | None = None

    @model_validator(mode="after")
    def _resolve_cookie_secure(self) -> Self:
        if self.REFRESH_COOKIE_SECURE is None:
            self.REFRESH_COOKIE_SECURE = self.ENVIRONMENT != "local"  # type: ignore[reportConstantRedefinition]
        # Browsers reject SameSite=None without Secure outright. Left
        # unchecked, the combination yields a refresh cookie that is never
        # stored and a session that silently ends at the first refresh — a
        # failure that looks like a backend bug from every angle except this
        # one. Fail at startup instead.
        if self.REFRESH_COOKIE_SAMESITE == "none" and not self.REFRESH_COOKIE_SECURE:
            raise ValueError(
                "REFRESH_COOKIE_SAMESITE=none requires REFRESH_COOKIE_SECURE=True"
            )
        return self

    # Email-borne auth tokens
    #
    # A reset link is a password sitting in an inbox, so it expires within the
    # hour. A verification link grants nothing on its own (login is not
    # blocked on an unverified address; only a SUPERADMIN_EMAILS address gains
    # anything from it) and is often opened a day later on another device, so
    # it gets the generous window.
    EMAIL_RESET_TOKEN_EXPIRE_HOURS: int = 1
    EMAIL_VERIFY_TOKEN_EXPIRE_HOURS: int = 48

    @computed_field  # type: ignore[prop-decorator]
    @property
    def emails_enabled(self) -> bool:
        return self.ENVIRONMENT != "local"

    @computed_field  # type: ignore[prop-decorator]
    @property
    def emails_configured(self) -> bool:
        return bool(self.SMTP_HOST and self.EMAILS_FROM_EMAIL)

    EMAIL_TEST_USER: EmailStr = "test@example.com"

    SUPERADMIN_EMAILS: list[EmailStr] = []

    # Cloudflare Turnstile — the bot check in front of the open registration
    # form. The site key is public and lives on the frontend
    # (`window.__APP_CONFIG__`, from frontend/docker-entrypoint.sh); only the
    # secret belongs here. Leaving it unset disables enforcement outright, which
    # is what keeps local development and the test suite from needing a
    # Cloudflare account — see app/core/turnstile.py for why that gate is the
    # secret rather than ENVIRONMENT.
    TURNSTILE_SECRET_KEY: str | None = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def turnstile_enabled(self) -> bool:
        return bool(self.TURNSTILE_SECRET_KEY)

    # Who may create an account. The hosted instance runs open signup, but a
    # church or a club hosting its own copy usually wants a door on it. Three
    # settings, which combine:
    #
    # * REGISTRATION_MODE
    #   - "open": anyone may sign up and the account works immediately.
    #   - "approval": anyone may sign up, but the account waits in a queue until
    #     a superadmin approves or rejects it.
    #   - "invite": nobody may sign up without an event invitation, either the
    #     link they arrived through or an open invitation sent to their address.
    # * REGISTRATION_ALLOWED_DOMAINS limits self-signup to these email domains
    #   (an exact match on the part after the "@"). Empty means any domain.
    # * REGISTRATION_INVITE_BYPASS lets a valid invitation through both of the
    #   other restrictions: an invited address skips the approval queue and the
    #   domain list. An event admin who invites someone by name has already made
    #   the decision the queue exists for. In "invite" mode an invitation is
    #   required anyway, so there it only decides whether the domain list
    #   still applies to invited addresses.
    #
    # SUPERADMIN_EMAILS are never turned away, whatever the mode. Without that,
    # an "invite" or "approval" deployment would have no way to create the very
    # first administrator, who is the only one who could approve anyone. Where
    # the rules would refuse or queue such a signup it starts "pending", and its
    # own verification link approves it, together with a new password
    # (app/logic/auth/registration.py, service.verify_email).
    REGISTRATION_MODE: Literal["open", "approval", "invite"] = "open"
    # Typed ``list | str`` for the same reason as BACKEND_CORS_ORIGINS: a plain
    # ``list`` makes pydantic-settings JSON-decode the variable, and the
    # comma-separated form an operator actually writes is not JSON.
    REGISTRATION_ALLOWED_DOMAINS: Annotated[
        list[str] | str, BeforeValidator(parse_domains)
    ] = []
    REGISTRATION_INVITE_BYPASS: bool = True

    @property
    def registration_domains(self) -> list[str]:
        """The parsed domain list; ``parse_domains`` never leaves it a string."""
        domains = self.REGISTRATION_ALLOWED_DOMAINS
        return domains if isinstance(domains, list) else parse_domains(domains)

    # Sandbox demo — the "check out a test event" button.
    #
    # A sandbox is a throwaway guest account plus one seeded event, both hard-
    # deleted once SANDBOX_TTL_MINUTES have passed. Three knobs, because the
    # feature writes to the database on behalf of anonymous callers and each
    # one closes a different hole:
    #
    # * SANDBOX_ENABLED switches the endpoint off entirely (404). The frontend
    #   reads the same value through window.__APP_CONFIG__ so the landing page
    #   does not render a button that cannot work.
    # * SANDBOX_TTL_MINUTES is how long a demo lives. It is also the only thing
    #   standing between the feature and an ever-growing table, since the sweep
    #   is what actually reclaims the rows.
    # * SANDBOX_MAX_ACTIVE is a hard ceiling counted in the database. The rate
    #   limiter cannot serve as that ceiling: its counters are per worker
    #   process and it returns immediately when TESTING is set, so under four
    #   workers it permits four times the intended rate and under pytest it
    #   permits everything.
    SANDBOX_ENABLED: bool = True
    SANDBOX_TTL_MINUTES: int = 60
    SANDBOX_MAX_ACTIVE: int = 25

    # Shared lists — public links through which people without an account sign
    # up for shifts (app/logic/shared_lists/). REGISTRATION_MODE does not gate
    # them: nobody who signs up through a list gets an account.
    #
    # * SHARED_LISTS_ENABLED switches every shared-list endpoint off (404) but
    #   the guests' own pages and the operator's /list-guests, since guests
    #   signed up already still get mail about their shifts. The frontend reads
    #   the same value through window.__APP_CONFIG__.
    # * GUEST_DATA_RETENTION_DAYS: a guest is anonymised this many days after
    #   their own last shift. The privacy policy promises the same number.
    # * The daily ceilings are counted in the database over the last 24 hours
    #   (guest_activity_log), so neither erasing a guest nor deleting an event
    #   resets them; the per-worker rate limiters are no fence here. An address
    #   is whatever someone typed into a list's form, and the organiser is the
    #   account that created the event, which also chose what the mails name.
    #   Skipped under TESTING, like the invitation limits.
    # * SHARED_LISTS_PER_EVENT bounds the lists of one event, which the
    #   management views compute over in full.
    SHARED_LISTS_ENABLED: bool = True
    GUEST_DATA_RETENTION_DAYS: int = 30
    GUEST_SIGNUPS_PER_ADDRESS_PER_DAY: int = 20
    GUEST_SIGNUP_EVENTS_PER_ADDRESS_PER_DAY: int = 3
    GUEST_MAILS_PER_ADDRESS_PER_DAY: int = 10
    GUEST_MAILS_PER_EVENT_PER_DAY: int = 1000
    GUEST_MAILS_PER_ORGANISER_PER_DAY: int = 2000
    SHARED_LIST_SIGNUPS_PER_LIST_PER_DAY: int = 500
    SHARED_LISTS_PER_EVENT: int = 200

    # The zone the events' wall clock runs in (an IANA name). Shift dates and
    # times are stored without a zone; app/logic/clock.py::wall_clock_now reads
    # "now" in this zone so that "has this shift started / ended" agrees with
    # the clock on the wall at the venue. Stored timestamps stay naive UTC. One
    # zone for the whole installation; a zone per event is not supported.
    EVENT_TIMEZONE: Annotated[str, AfterValidator(parse_timezone)] = "Europe/Berlin"

    # Where uploaded files (avatars, venue plan pictures, team documents) live.
    #
    # * "postgres" keeps the bytes in the ``stored_objects`` table, inside the
    #   request's transaction. The default here, so an existing install whose
    #   .env predates this setting changes nothing by upgrading.
    # * "s3" puts them in a bucket of any S3-compatible store: the Garage
    #   container of docker-compose.yml (what .env.example sets up), Cloudflare
    #   R2, MinIO. The bucket stays private; files are handed out by the API,
    #   after its access check, as signed links or streamed. Files not yet
    #   copied over by ``python -m app.scripts.move_files_to_s3`` keep being
    #   read from Postgres, so the switch can happen before the copy.
    #
    # Deleting a row never deletes its object directly: a trigger queues the
    # key in ``storage_deletions`` and ``app/logic/storage_gc.py`` works the
    # queue. See docs/STORAGE.md.
    STORAGE_BACKEND: Literal["postgres", "s3"] = "postgres"
    # Unset: the bundled Garage, as a process on the host reaches it. Inside
    # the stack docker-compose.yml fills in http://garage:3900 instead. AWS
    # itself needs its regional endpoint spelled out.
    S3_ENDPOINT_URL: str = "http://localhost:3900"
    S3_REGION: str = "auto"
    S3_BUCKET: str | None = None
    S3_ACCESS_KEY_ID: str | None = None
    S3_SECRET_ACCESS_KEY: str | None = None
    # The endpoint as a browser reaches it, when that differs from the one the
    # backend uses (http://garage:3900 inside the stack, where
    # docker-compose.yml defaults this to https://files.${DOMAIN}). Images are
    # handed out as links signed for this host; empty means S3_ENDPOINT_URL.
    S3_PUBLIC_ENDPOINT_URL: str | None = None
    # Seconds between two runs of the deletion queue. A request that deletes
    # a file also wakes it right after its commit; this is the backstop.
    STORAGE_GC_INTERVAL_SECONDS: int = 60

    # Proxies whose X-Forwarded-For the API believes. The client is the
    # rightmost address in that header that is not one of these, so a value
    # the caller sends itself never counts (ProxyHeadersMiddleware in
    # app/main.py). Comma-separated addresses and networks; the default is
    # loopback and the private ranges Docker hands out, i.e. Traefik in the
    # stack. Behind Cloudflare add its ranges, here and as Traefik's
    # forwardedHeaders.trustedIPs (docs/deployment.md). uvicorn reads the same
    # variable for its own --proxy-headers.
    FORWARDED_ALLOW_IPS: str = (
        "127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7"
    )

    # Web Push (VAPID) configuration
    VAPID_PRIVATE_KEY: str | None = None
    VAPID_PUBLIC_KEY: str | None = None
    VAPID_CLAIMS_EMAIL: str | None = None

    # Telegram Bot configuration
    TELEGRAM_BOT_TOKEN: str | None = None
    TELEGRAM_BOT_USERNAME: str | None = None

    def _check_default_secret(self, var_name: str, value: str | None) -> None:
        if value == "changethis":
            message = (
                f'The value of {var_name} is "changethis", '
                "for security, please change it, at least for deployments."
            )
            if self.ENVIRONMENT == "local":
                warnings.warn(message, stacklevel=1)
            else:
                raise ValueError(message)

    @model_validator(mode="after")
    def _enforce_non_default_secrets(self) -> Self:
        # `SECRET_KEY=changethis` is what four CI workflows get from
        # .env.example, so locally it may only be noisy. A deployment signing
        # its access tokens with a value published in this repository would let
        # anyone mint a token for any user, so outside local this refuses to
        # boot rather than warns.
        self._check_default_secret("SECRET_KEY", self.SECRET_KEY)

        # RFC 7518 §3.2: an HMAC key for HS256 must be at least as long as the
        # hash output, 32 bytes. PyJWT only warns, and a warning in a worker
        # process is a warning nobody reads — so a deployment whose key is
        # merely short (rather than literally "changethis") would sign tokens
        # that are cheaper to brute-force than the algorithm implies. Local
        # keeps the warning so .env.example still boots.
        if len(self.SECRET_KEY.encode("utf-8")) < 32:
            message = (
                "SECRET_KEY must be at least 32 bytes for HS256 (RFC 7518 3.2). "
                'Generate one with: python -c "import secrets; '
                'print(secrets.token_urlsafe(32))"'
            )
            if self.ENVIRONMENT == "local":
                warnings.warn(message, stacklevel=1)
            else:
                raise ValueError(message)
        return self

    @model_validator(mode="after")
    def _require_s3_settings(self) -> Self:
        # Fail at boot, not on the first upload: a half-configured bucket would
        # otherwise only show up as a 500 when somebody changes their avatar.
        if self.STORAGE_BACKEND == "s3" and not self.S3_BUCKET:
            raise ValueError("STORAGE_BACKEND=s3 needs S3_BUCKET")
        # Garage creates its key from .env, and files.${DOMAIN} puts its S3
        # API on the internet: with the key published in .env.example anyone
        # could read, overwrite and delete every file. Same rule as SECRET_KEY.
        if (
            self.STORAGE_BACKEND == "s3"
            and self.S3_SECRET_ACCESS_KEY == EXAMPLE_S3_SECRET_ACCESS_KEY
        ):
            message = (
                "S3_SECRET_ACCESS_KEY is the example value from .env.example. "
                "Generate a key pair as docs/STORAGE.md describes."
            )
            if self.ENVIRONMENT == "local":
                warnings.warn(message, stacklevel=1)
            else:
                raise ValueError(message)
        return self

    @model_validator(mode="after")
    def _recommend_turnstile_for_shared_lists(self) -> Self:
        # A warning, not a refusal: a self-hosted deployment without Cloudflare
        # keeps the lists, and the daily ceilings above do not depend on the
        # bot check. Without it, though, scripted sign-ups meet only those.
        if (
            self.ENVIRONMENT != "local"
            and self.SHARED_LISTS_ENABLED
            and not self.turnstile_enabled
        ):
            warnings.warn(
                "SHARED_LISTS_ENABLED without TURNSTILE_SECRET_KEY: anyone can "
                "script sign-ups on a shared list. Set up Turnstile "
                "(docs/deployment.md) or switch the lists off.",
                stacklevel=1,
            )
        return self


settings = Settings()  # type: ignore[call-arg]
