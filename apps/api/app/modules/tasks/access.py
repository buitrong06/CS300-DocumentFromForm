from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.contracts.workspace_workflow import TaskCapabilities
from app.core.models import Task, TaskAssignment, WorkspaceMember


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
    """Resolve user access & capabilities for a Task per DEC-026, else None (Owner: TV2)."""
    raise NotImplementedError("Implemented by TV2 in feat/b-tasks-progress-draft")


def get_assignment_access(
    db: Session,
    user_id: int,
    assignment_id: int,
) -> AssignmentAccess | None:
    """Resolve user access for a TaskAssignment per DEC-026, or None if unreadable (Owner: TV2)."""
    raise NotImplementedError("Implemented by TV2 in feat/b-tasks-progress-draft")
