"""Add is_one_off flag to document_templates for UC-C01 personal DOCX imports."""

import sqlalchemy as sa

from alembic import op

revision = "20261211_0006"
down_revision = "20261203_0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "document_templates",
        sa.Column(
            "is_one_off",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )


def downgrade() -> None:
    op.drop_column("document_templates", "is_one_off")
