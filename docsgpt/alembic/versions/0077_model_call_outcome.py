"""Record model call outcomes while preserving unknown outcomes for existing usage."""

import sqlalchemy as sa
from alembic import op

revision = "0077_model_call_outcome"
down_revision = "0076_vinhgpt_proposals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add an optional outcome to the existing usage ledger."""
    op.add_column("token_usage", sa.Column("outcome", sa.Text()))


def downgrade() -> None:
    """Remove the outcome field while retaining the usage ledger."""
    op.drop_column("token_usage", "outcome")
