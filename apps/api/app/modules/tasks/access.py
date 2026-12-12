from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.workspace_workflow import TaskCapabilities
from app.core.models import Task, TaskAssignment, User, WorkspaceMember


@dataclass(frozen=True)
class TaskAccess:
    task: Task
    membership: WorkspaceMember
    is_assigner: bool
    is_workspace_admin: bool
    my_assignment: TaskAssignment | None
    capabilities: TaskCapabilities


@dataclass(frozen=True)
class AssignmentAccess:
    task: Task
    assignment: TaskAssignment
    membership: WorkspaceMember
    is_assigner: bool
    is_assignee: bool
    is_workspace_admin: bool


def get_task_access(
    db: Session,
    user_id: int,
    task_id: int,
) -> TaskAccess | None:
    """Resolve user access & capabilities for a Task, else None (Owner: TV2)."""
    task = db.scalar(select(Task).where(Task.id == task_id))
    if task is None:
        return None

    membership = db.scalar(
        select(WorkspaceMember)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(
            WorkspaceMember.workspace_id == task.workspace_id,
            WorkspaceMember.user_id == user_id,
            User.is_active.is_(True),
        )
    )
    if membership is None:
        return None

    is_assigner = task.assigner_id == user_id
    is_workspace_admin = membership.role == "admin"
    my_assignment = db.scalar(
        select(TaskAssignment)
        .where(
            TaskAssignment.task_id == task.id,
            TaskAssignment.assignee_id == user_id,
        )
        .order_by(TaskAssignment.id.desc())
    )

    if not (is_assigner or my_assignment is not None or is_workspace_admin):
        return None

    is_active_task = task.status == "active"
    is_non_participating_admin = (
        is_workspace_admin and not is_assigner and my_assignment is None
    )

    if is_non_participating_admin:
        capabilities = TaskCapabilities(
            can_cancel=is_active_task,
            can_view_progress=True,
            can_view_submissions=False,
            can_create_subtask=False,
            can_apply=False,
            can_view_discussion=False,
            can_comment=False,
        )
    else:
        has_active_assignment = (
            my_assignment is not None and my_assignment.status != "cancelled"
        )
        capabilities = TaskCapabilities(
            can_cancel=(is_assigner or is_workspace_admin) and is_active_task,
            can_view_progress=is_assigner or is_workspace_admin,
            can_view_submissions=is_assigner or my_assignment is not None,
            can_create_subtask=has_active_assignment and is_active_task,
            can_apply=(is_assigner and task.parent_assignment_id is None)
            or has_active_assignment,
            can_view_discussion=is_assigner or my_assignment is not None,
            can_comment=(is_assigner or (my_assignment is not None)) and is_active_task,
        )

    return TaskAccess(
        task=task,
        membership=membership,
        is_assigner=is_assigner,
        is_workspace_admin=is_workspace_admin,
        my_assignment=my_assignment,
        capabilities=capabilities,
    )


def get_assignment_access(
    db: Session,
    user_id: int,
    assignment_id: int,
) -> AssignmentAccess | None:
    """Resolve user access for a TaskAssignment, or None if unreadable (Owner: TV2)."""
    assignment = db.scalar(
        select(TaskAssignment).where(TaskAssignment.id == assignment_id)
    )
    if assignment is None:
        return None

    task = db.scalar(select(Task).where(Task.id == assignment.task_id))
    if task is None:
        return None

    membership = db.scalar(
        select(WorkspaceMember)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(
            WorkspaceMember.workspace_id == task.workspace_id,
            WorkspaceMember.user_id == user_id,
            User.is_active.is_(True),
        )
    )
    if membership is None:
        return None

    is_assigner = task.assigner_id == user_id
    is_assignee = assignment.assignee_id == user_id
    is_workspace_admin = membership.role == "admin"

    if not (is_assigner or is_assignee or is_workspace_admin):
        return None

    return AssignmentAccess(
        task=task,
        assignment=assignment,
        membership=membership,
        is_assigner=is_assigner,
        is_assignee=is_assignee,
        is_workspace_admin=is_workspace_admin,
    )
