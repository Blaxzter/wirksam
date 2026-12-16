"""The superadmin audit log, and re-authentication per session.

``admin_audit``: one row per superadmin change and per (deduped) look at
personal data, written only through ``app/logic/admin/audit.py``. It has no
foreign keys on purpose, so deleting a user or an event, the sandbox purge and
``/testing/reset`` never touch it. A trigger refuses every UPDATE, DELETE and
TRUNCATE. That guards against application bugs, not against a database
superuser: the application's role owns the table and could disable it.

``auth_sessions.reauthenticated_at`` (naive UTC): when a superadmin last
confirmed their password on that device. Critical admin actions accept it for
ten minutes instead of asking again. ``auth_sessions.family_id``: the device,
shared by every row a refresh rotates it into, so an access token naming a
spent row still finds the device's live one, and the grace ends with the
session. Each existing row becomes its own device (backfilled from ``id``):
nobody has confirmed a password yet, so no grace is lost.

Revision ID: 20261212_0001
Revises: 20261211_0001
Create Date: 2026-12-12 00:00:00.000000

"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "20261212_0001"
down_revision = "20261211_0001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "auth_sessions",
        sa.Column("reauthenticated_at", sa.DateTime(), nullable=True),
    )
    op.add_column("auth_sessions", sa.Column("family_id", sa.Uuid(), nullable=True))
    op.execute("UPDATE auth_sessions SET family_id = id")
    op.alter_column("auth_sessions", "family_id", nullable=False)
    op.create_index("ix_auth_sessions_family_id", "auth_sessions", ["family_id"])

    op.create_table(
        "admin_audit",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(),
            nullable=False,
            server_default=sa.text("timezone('utc', now())"),
        ),
        sa.Column("actor_id", sa.Uuid(), nullable=False),
        sa.Column("actor_label", sa.String(64), nullable=False),
        sa.Column("action", sa.String(48), nullable=False),
        sa.Column("target_type", sa.String(32), nullable=True),
        sa.Column("target_id", sa.Uuid(), nullable=True),
        sa.Column("target_label", sa.String(200), nullable=True),
        sa.Column("reason", sa.String(500), nullable=True),
        sa.Column(
            "confirmed_by_password",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "details",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default="{}",
        ),
    )
    op.create_index("ix_admin_audit_created_at", "admin_audit", ["created_at"])
    op.create_index(
        "ix_admin_audit_actor_created", "admin_audit", ["actor_id", "created_at"]
    )
    op.create_index(
        "ix_admin_audit_target_created",
        "admin_audit",
        ["target_type", "target_id", "created_at"],
    )
    op.create_index(
        "ix_admin_audit_action_created", "admin_audit", ["action", "created_at"]
    )

    op.execute(
        """
        CREATE FUNCTION admin_audit_append_only() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'admin_audit is append-only'
                USING ERRCODE = 'insufficient_privilege';
        END
        $$
        """
    )
    op.execute(
        "CREATE TRIGGER admin_audit_no_update_delete "
        "BEFORE UPDATE OR DELETE ON admin_audit "
        "FOR EACH ROW EXECUTE FUNCTION admin_audit_append_only()"
    )
    op.execute(
        "CREATE TRIGGER admin_audit_no_truncate "
        "BEFORE TRUNCATE ON admin_audit "
        "FOR EACH STATEMENT EXECUTE FUNCTION admin_audit_append_only()"
    )


def downgrade():
    op.execute("DROP TRIGGER admin_audit_no_truncate ON admin_audit")
    op.execute("DROP TRIGGER admin_audit_no_update_delete ON admin_audit")
    op.execute("DROP FUNCTION admin_audit_append_only()")
    op.drop_index("ix_admin_audit_action_created", table_name="admin_audit")
    op.drop_index("ix_admin_audit_target_created", table_name="admin_audit")
    op.drop_index("ix_admin_audit_actor_created", table_name="admin_audit")
    op.drop_index("ix_admin_audit_created_at", table_name="admin_audit")
    op.drop_table("admin_audit")
    op.drop_index("ix_auth_sessions_family_id", table_name="auth_sessions")
    op.drop_column("auth_sessions", "family_id")
    op.drop_column("auth_sessions", "reauthenticated_at")
