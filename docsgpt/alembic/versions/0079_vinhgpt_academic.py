"""Store private, self-reported academic records for campus accounts."""

import sqlalchemy as sa
from alembic import op

revision = "0079_vinhgpt_academic"
down_revision = "0078_model_token_source"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add an owner-scoped academic record without touching existing tables."""
    op.execute("""
        CREATE TABLE vinhgpt_academic_records (
            user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
            revision INTEGER NOT NULL CHECK (revision > 0),
            record JSONB NOT NULL CHECK (jsonb_typeof(record) = 'object'),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    """)


def downgrade() -> None:
    """Remove an empty feature table while protecting records already saved by students."""
    connection = op.get_bind()
    connection.execute(sa.text("LOCK TABLE vinhgpt_academic_records IN ACCESS EXCLUSIVE MODE"))
    if connection.execute(sa.text("SELECT EXISTS (SELECT 1 FROM vinhgpt_academic_records)")).scalar_one():
        raise RuntimeError("Export academic records before restoring the previous schema.")
    op.drop_table("vinhgpt_academic_records")
