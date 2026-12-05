"""Add local VinhUniGPT credentials and revocable sessions.

Revision ID: 0074_vinhgpt_local_auth
Revises: 0073_vinhgpt_role_sources
"""

from alembic import op

revision = "0074_vinhgpt_local_auth"
down_revision = "0073_vinhgpt_role_sources"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add credential and session tables without changing existing identities."""
    op.execute("""
        CREATE TABLE vinhgpt_local_accounts (
            user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
            username TEXT UNIQUE NOT NULL CHECK (username ~ '^[a-z0-9][a-z0-9_.-]{2,63}$'),
            password_hash TEXT NOT NULL,
            is_demo BOOLEAN NOT NULL DEFAULT false
        )
    """)
    op.execute("""
        CREATE TABLE vinhgpt_local_sessions (
            id UUID PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES vinhgpt_local_accounts(user_id) ON DELETE CASCADE,
            expires_at TIMESTAMPTZ NOT NULL
        )
    """)
    op.execute("CREATE INDEX vinhgpt_local_sessions_user_idx ON vinhgpt_local_sessions (user_id)")


def downgrade() -> None:
    """Drop only the internal credential and session tables."""
    op.drop_table("vinhgpt_local_sessions")
    op.drop_table("vinhgpt_local_accounts")
