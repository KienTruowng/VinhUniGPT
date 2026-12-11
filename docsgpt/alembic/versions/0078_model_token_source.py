"""Distinguish reported and estimated token usage for newly recorded calls."""

import sqlalchemy as sa
from alembic import op

revision = "0078_model_token_source"
down_revision = "0077_model_call_outcome"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add token provenance without assigning it to older records."""
    op.add_column("token_usage", sa.Column("provider_reported_tokens", sa.Boolean()))


def downgrade() -> None:
    """Remove the token provenance flag while retaining recorded totals."""
    op.drop_column("token_usage", "provider_reported_tokens")
