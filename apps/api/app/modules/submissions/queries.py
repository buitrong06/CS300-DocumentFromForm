from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy import ColumnElement, and_, or_, select
from sqlalchemy.orm import Session

from app.core.models import (
    Submission,
    SubmissionReview,
    Task,
    TaskAssignment,
    User,
    WorkspaceMember,
)


def get_visible_submission(
    db: Session,
    user_id: int,
    submission_id: int,
) -> Submission | None:
    """Return a Submission readable by user_id (Assigner or Assignee), else None (Owner: TV3)."""
    stmt = (
        select(Submission)
        .join(Task, Task.id == Submission.task_id)
        .join(TaskAssignment, TaskAssignment.id == Submission.assignment_id)
        .join(
            WorkspaceMember,
            and_(
                WorkspaceMember.workspace_id == Task.workspace_id,
                WorkspaceMember.user_id == user_id,
            ),
        )
        .join(
            User,
            and_(
                User.id == user_id,
                User.is_active.is_(True),
            ),
        )
        .where(
            Submission.id == submission_id,
            or_(
                Task.assigner_id == user_id,
                TaskAssignment.assignee_id == user_id,
            ),
        )
    )
    return db.scalar(stmt)


def list_approved_apply_sources(
    db: Session,
    user_id: int,
    task_id: int,
    source_task_ids: Sequence[int] | None = None,
) -> list[Submission]:
    """Return approved Submissions eligible as Apply sources for the caller (Owner: TV3)."""
    if source_task_ids is not None:
        requested_task_ids = set(source_task_ids)
        if not requested_task_ids:
            return []
    else:
        requested_task_ids = None

    caller_active = db.scalar(
        select(User.id).where(User.id == user_id, User.is_active.is_(True))
    )
    if caller_active is None:
        return []

    context_task = db.get(Task, task_id)
    if context_task is None:
        return []

    in_context_workspace = db.scalar(
        select(WorkspaceMember.id).where(
            WorkspaceMember.workspace_id == context_task.workspace_id,
            WorkspaceMember.user_id == user_id,
        )
    )
    if in_context_workspace is None:
        return []

    source_predicates: list[ColumnElement[bool]] = []

    my_assignment_id = db.scalar(
        select(TaskAssignment.id).where(
            TaskAssignment.task_id == context_task.id,
            TaskAssignment.assignee_id == user_id,
        )
    )
    # user is assignee on context_task
    if my_assignment_id is not None:
        source_predicates.append(
            and_( # query on same parent assignment and same template
                Task.parent_assignment_id == my_assignment_id,
                Task.template_id == context_task.template_id,
            )
        )

    # context_task is root task, no parent_assigment_id
    if context_task.parent_assignment_id is None and context_task.assigner_id == user_id:
        source_predicates.append(
            and_( # query on other root tasks assigned by same one and same template
                Task.parent_assignment_id.is_(None),
                Task.assigner_id == user_id,
                Task.template_id == context_task.template_id,
            )
        )

    if not source_predicates:
        return []

    stmt = (
        select(Submission)
        .join(Task, Task.id == Submission.task_id)
        .join(
            SubmissionReview,
            and_(
                SubmissionReview.submission_id == Submission.id,
                SubmissionReview.decision == "approved",
            ),
        )
        .join(
            WorkspaceMember,
            and_(
                WorkspaceMember.workspace_id == Task.workspace_id,
                WorkspaceMember.user_id == user_id,
            ),
        )
        .where(or_(*source_predicates))
        .order_by(Submission.id.asc())
    )

    if requested_task_ids is not None:
        stmt = stmt.where(Submission.task_id.in_(requested_task_ids))

    return list(db.scalars(stmt))
