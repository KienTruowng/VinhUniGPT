"""Track the origin of VinhUniGPT university role assignments.

Revision ID: 0073_vinhgpt_role_sources
Revises: 0072_vinhgpt_acl
"""

from alembic import op

revision = "0073_vinhgpt_role_sources"
down_revision = "0072_vinhgpt_acl"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing assignments are retained and treated as manual grants. This is
    # important for installations that already bootstrapped roles by hand.
    op.execute("""
        ALTER TABLE vinhgpt_user_roles
        ADD COLUMN grant_source TEXT NOT NULL DEFAULT 'manual'
    """)
    op.execute("""
        ALTER TABLE vinhgpt_user_roles
        ADD CONSTRAINT vinhgpt_user_roles_grant_source_check
        CHECK (grant_source IN ('manual', 'oidc_group', 'oidc_default'))
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE vinhgpt_user_roles
        DROP CONSTRAINT vinhgpt_user_roles_grant_source_check
    """)
    op.execute("""
        ALTER TABLE vinhgpt_user_roles
        DROP COLUMN grant_source
    """)
