"""Track staff requests to review a personal source for the university library."""

from alembic import op

revision = "0076_vinhgpt_proposals"
down_revision = "0075_vinhgpt_library"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Create the review queue without moving or publishing any source."""
    op.execute("ALTER TABLE vinhgpt_source_acl ADD COLUMN pre_library_level TEXT")
    op.execute("UPDATE vinhgpt_source_acl SET pre_library_level = access_level WHERE in_library")
    op.execute("""
        CREATE TABLE vinhgpt_library_proposals (
            source_id UUID PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
            author_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
            scope TEXT NOT NULL CHECK (scope IN ('public', 'staff_only')),
            status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn', 'unpublished')),
            author_note TEXT NOT NULL DEFAULT '',
            review_note TEXT NOT NULL DEFAULT '',
            reviewer_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
            submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            reviewed_at TIMESTAMPTZ
        )
    """)
    op.create_index("vinhgpt_proposals_queue_idx", "vinhgpt_library_proposals", ["status", "submitted_at"])
    op.create_index("vinhgpt_proposals_author_idx", "vinhgpt_library_proposals", ["author_id", "submitted_at"])


def downgrade() -> None:
    """Drop the review queue, leaving the underlying sources and ACL in place."""
    op.drop_table("vinhgpt_library_proposals")
    op.drop_column("vinhgpt_source_acl", "pre_library_level")
