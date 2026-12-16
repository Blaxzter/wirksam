"""The overview's system block: version, migrations, and the switches in use.

No external calls. Whether the database is at the migration head is the one
thing read from the database, and any failure there is logged and shown as
"unknown" rather than breaking the overview.
"""

import functools
import logging
from pathlib import Path

from alembic.script import ScriptDirectory
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

import app
from app.core.config import settings
from app.schemas.admin import AdminSystem

logger = logging.getLogger(__name__)

_ALEMBIC_DIR = Path(app.__file__).resolve().parent / "alembic"


@functools.cache
def code_heads() -> tuple[str, ...]:
    """The migration heads in the code; parsed once per worker, no alembic.ini needed."""
    return tuple(ScriptDirectory(str(_ALEMBIC_DIR)).get_heads())


def _heads_or_empty() -> list[str]:
    try:
        return list(code_heads())
    except Exception:
        logger.warning("Could not read the migration heads", exc_info=True)
        return []


async def _db_revision(db: AsyncSession) -> str | None:
    try:
        # A savepoint, so a failure (no alembic_version table) does not leave
        # the request's transaction aborted for the queries after it.
        async with db.begin_nested():
            revision = await db.scalar(text("SELECT version_num FROM alembic_version"))
    except Exception:
        logger.warning("Could not read the database revision", exc_info=True)
        return None
    return str(revision) if revision is not None else None


def app_version() -> str | None:
    """The release tag baked into the image, or ``None`` in development."""
    return None if settings.APP_VERSION == "dev" else settings.APP_VERSION


async def system_status(db: AsyncSession) -> AdminSystem:
    """The system block. One query (the database revision)."""
    heads = _heads_or_empty()
    revision = await _db_revision(db)
    migrations_current = (
        (revision in heads and len(heads) == 1)
        if heads and revision is not None
        else None
    )
    return AdminSystem(
        # The same condition ``main.py`` initialises Sentry under.
        sentry_enabled=bool(settings.SENTRY_DSN) and settings.ENVIRONMENT != "local",
        app_version=app_version(),
        migrations_current=migrations_current,
        db_revision=revision,
        code_heads=heads,
        registration_mode=settings.REGISTRATION_MODE,
        turnstile_enabled=settings.turnstile_enabled,
        emails_configured=settings.emails_configured,
        sandbox_enabled=settings.SANDBOX_ENABLED,
        sandbox_ttl_minutes=settings.SANDBOX_TTL_MINUTES,
        sandbox_max_active=settings.SANDBOX_MAX_ACTIVE,
        shared_lists_enabled=settings.SHARED_LISTS_ENABLED,
        storage_backend=settings.STORAGE_BACKEND,
    )
