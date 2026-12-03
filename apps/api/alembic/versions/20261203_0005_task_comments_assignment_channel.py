"""Add nullable assignment_id channel column to task_comments per DEC-026."""

import sqlalchemy as sa

from alembic import op

revision = "20261203_0005"
down_revision = "20261125_0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_unique_constraint(
        "uq_task_assignments_id_task_id",
        "task_assignments",
        ["id", "task_id"],
    )
    op.add_column(
        "task_comments",
        sa.Column("assignment_id", sa.BigInteger(), nullable=True),
    )
    op.create_foreign_key(
        "fk_task_comments_assignment_task",
        "task_comments",
        "task_assignments",
        ["assignment_id", "task_id"],
        ["id", "task_id"],
        ondelete="RESTRICT",
    )
    op.create_index(
        "ix_task_comments_task_assignment_created_asc",
        "task_comments",
        ["task_id", "assignment_id", "created_at", "id"],
    )
    op.create_index(
        "ix_task_comments_assignment_id",
        "task_comments",
        ["assignment_id"],
        postgresql_where=sa.text("assignment_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_task_comments_assignment_id", table_name="task_comments")
    op.drop_index("ix_task_comments_task_assignment_created_asc", table_name="task_comments")
    op.drop_constraint("fk_task_comments_assignment_task", "task_comments", type_="foreignkey")
    op.drop_column("task_comments", "assignment_id")
    op.drop_constraint("uq_task_assignments_id_task_id", "task_assignments", type_="unique")
