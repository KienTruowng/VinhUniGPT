"""Persist regulation graph edges and reviews for exact indexed versions."""

import sqlalchemy as sa
from alembic import op

revision = "0080_vinhgpt_regulation_graph"
down_revision = "0079_vinhgpt_academic"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Store references with current source keys and additive schema only."""
    op.execute("""
        CREATE TABLE vinhgpt_regulation_edges (
            id TEXT PRIMARY KEY CHECK (id ~ '^[0-9a-f]{64}$'),
            origin_id UUID NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
            target_id UUID NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
            origin_version TEXT NOT NULL CHECK (origin_version ~ '^[0-9a-f]{64}$'),
            target_version TEXT NOT NULL CHECK (target_version ~ '^[0-9a-f]{64}$'),
            chunk_key TEXT NOT NULL CHECK (chunk_key ~ '^[0-9a-f]{32}$'),
            relation TEXT NOT NULL CHECK (relation IN ('cites', 'replaces', 'amends', 'supplements', 'repeals')),
            status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'verified', 'rejected')),
            review_revision INTEGER NOT NULL DEFAULT 0 CHECK (review_revision >= 0),
            reviewer_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
            reviewed_at TIMESTAMPTZ,
            CHECK (origin_id <> target_id)
        )
    """)
    op.create_index("vinhgpt_regulation_edges_origin", "vinhgpt_regulation_edges", ["origin_id", "origin_version"])
    op.create_index("vinhgpt_regulation_edges_target", "vinhgpt_regulation_edges", ["target_id", "target_version"])


def downgrade() -> None:
    """Preserve reviewer decisions when rolling back the application binary."""
    connection = op.get_bind()
    connection.execute(sa.text("LOCK TABLE vinhgpt_regulation_edges IN ACCESS EXCLUSIVE MODE"))
    if connection.execute(sa.text("SELECT EXISTS (SELECT 1 FROM vinhgpt_regulation_edges WHERE review_revision > 0)")).scalar_one():
        raise RuntimeError("Export regulation edge reviews before restoring the previous schema.")
    op.drop_table("vinhgpt_regulation_edges")
