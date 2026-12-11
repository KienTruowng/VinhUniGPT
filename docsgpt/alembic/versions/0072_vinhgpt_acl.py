"""Add university access control tables for VinhGPT.

Revision ID: 0072_vinhgpt_acl
Revises: 0071_cost_limit_precision
"""

from alembic import op

revision = "0072_vinhgpt_acl"
down_revision = "0071_cost_limit_precision"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE vinhgpt_user_roles (
            user_id TEXT PRIMARY KEY
                REFERENCES users(user_id) ON DELETE CASCADE,
            role TEXT NOT NULL
                CHECK (role IN ('student', 'staff', 'admin')),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)

    op.execute("""
        CREATE TABLE vinhgpt_source_acl (
            source_id UUID PRIMARY KEY
                REFERENCES sources(id) ON DELETE CASCADE,
            access_level TEXT NOT NULL
                CHECK (access_level IN (
                    'public', 'staff_only', 'admin_only'
                )),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)

    op.execute("""
        CREATE INDEX vinhgpt_user_roles_role_idx
        ON vinhgpt_user_roles(role)
    """)

    op.execute("""
        CREATE INDEX vinhgpt_source_acl_level_idx
        ON vinhgpt_source_acl(access_level)
    """)


def downgrade() -> None:
    op.execute("DROP TABLE vinhgpt_source_acl")
    op.execute("DROP TABLE vinhgpt_user_roles")
