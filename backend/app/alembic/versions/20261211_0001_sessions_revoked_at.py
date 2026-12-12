"""Cut off live access tokens when a mailed link takes an account over.

``users.sessions_revoked_at`` (naive UTC): access tokens issued at or before it
are refused. Set by a password reset and by the verification link that makes a
``SUPERADMIN_EMAILS`` address the administrator, so whoever held the account
before (possibly somebody who registered an address they do not own) loses it
at once rather than when their 15-minute token runs out. Nothing to backfill.

Revision ID: 20261211_0001
Revises: 20261130_0001
Create Date: 2026-12-11 00:00:00.000000

"""

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = "20261211_0001"
down_revision = "20261130_0001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "users", sa.Column("sessions_revoked_at", sa.DateTime(), nullable=True)
    )


def downgrade():
    op.drop_column("users", "sessions_revoked_at")
