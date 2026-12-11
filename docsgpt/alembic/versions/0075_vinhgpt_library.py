"""Add explicit VinhUniGPT library publication and bibliographic metadata."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0075_vinhgpt_library"
down_revision = "0074_vinhgpt_local_auth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Keep every existing source unpublished when installing the library."""
    op.add_column("vinhgpt_source_acl", sa.Column("in_library", sa.Boolean(), nullable=False, server_default="false"))
    op.add_column("vinhgpt_source_acl", sa.Column("library_metadata", JSONB(), nullable=False, server_default="{}"))
    op.create_index("vinhgpt_library_scope_idx", "vinhgpt_source_acl", ["access_level", "source_id"],
                    postgresql_where=sa.text("in_library"))


def downgrade() -> None:
    """Remove library publication state while retaining sources and their ACL."""
    op.drop_index("vinhgpt_library_scope_idx", table_name="vinhgpt_source_acl")
    op.drop_column("vinhgpt_source_acl", "library_metadata")
    op.drop_column("vinhgpt_source_acl", "in_library")
