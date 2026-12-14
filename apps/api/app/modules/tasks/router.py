from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.contracts.workspace_workflow import (
    AssignmentStatus,
    AssignmentView,
    TaskDetail,
    TaskStatus,
    TaskSummary,
)
from app.core.db import get_db
from app.modules.auth.dependencies import CurrentUserId
from app.modules.demo.guard import require_mock_mode
from app.modules.demo.task_mock_data import (
    MockTaskSummary,
    MyAssignmentItemMock,
    TaskProgressMock,
    my_assignments_payload,
    task_detail_payload,
    task_progress_payload,
    workspace_tasks_payload,
)
from app.modules.tasks.service import (
    AssignerTaskSummary,
    CreateTaskRequest,
    CreateTaskResponse,
    MyAssignmentItem,
    ReassignRequest,
    ReassignResponse,
    TaskProgressResponse,
    cancel_assignment,
    cancel_task,
    create_root_task,
    get_task_detail,
    get_task_progress,
    list_my_assignments,
    list_workspace_tasks,
    reassign_assignment,
)
from app.shared.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, Page

# Demo feeds ship ~20 rows so the UI can exercise its "load more" path.
MOCK_PAGE_LIMIT = 8

# Owner: TV2 (UC-B01 create task, UC-B02 my assignments/detail, UC-B08 progress/cancel/reassign).
router = APIRouter(prefix="/api", tags=["tasks"])

Database = Annotated[Session, Depends(get_db)]
MockMode = Annotated[None, Depends(require_mock_mode)]


@router.post(
    "/workspaces/{workspace_id}/tasks",
    response_model=CreateTaskResponse,
    status_code=status.HTTP_201_CREATED,
)
def post_workspace_task(
    workspace_id: int,
    request: CreateTaskRequest,
    user_id: CurrentUserId,
    db: Database,
) -> CreateTaskResponse:
    """Create a Root Task and isolated per-recipient Assignments + Drafts."""
    return create_root_task(db, user_id, workspace_id, request)


@router.get("/me/assignments", response_model=Page[MyAssignmentItem])
def get_my_assignments(
    user_id: CurrentUserId,
    db: Database,
    workspace_id: int | None = None,
    status_filter: Annotated[AssignmentStatus | None, Query(alias="status")] = None,
    overdue: bool | None = None,
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_LIMIT)] = DEFAULT_PAGE_LIMIT,
) -> Page[MyAssignmentItem]:
    """List Assignments belonging to the current user."""
    return list_my_assignments(
        db,
        user_id,
        workspace_id=workspace_id,
        status=status_filter,
        overdue=overdue,
        cursor=cursor,
        limit=limit,
    )


@router.get("/tasks/{task_id}", response_model=TaskDetail)
def get_task(
    task_id: int,
    user_id: CurrentUserId,
    db: Database,
) -> TaskDetail:
    """Return Task detail and caller capabilities, or 404 when unreadable."""
    return get_task_detail(db, user_id, task_id)


@router.get("/workspaces/{workspace_id}/tasks", response_model=Page[AssignerTaskSummary])
def get_workspace_tasks(
    workspace_id: int,
    user_id: CurrentUserId,
    db: Database,
    status_filter: Annotated[TaskStatus | None, Query(alias="status")] = None,
    assignment_status: AssignmentStatus | None = None,
    overdue: bool | None = None,
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_LIMIT)] = DEFAULT_PAGE_LIMIT,
) -> Page[AssignerTaskSummary]:
    """List Tasks inside a Workspace ordered by nearest deadline first."""
    return list_workspace_tasks(
        db,
        user_id,
        workspace_id,
        status=status_filter,
        assignment_status=assignment_status,
        overdue=overdue,
        cursor=cursor,
        limit=limit,
    )


@router.get("/tasks/{task_id}/progress", response_model=TaskProgressResponse)
def get_progress(
    task_id: int,
    user_id: CurrentUserId,
    db: Database,
) -> TaskProgressResponse:
    """Return Assignment progress counts, overdue count, and visible Subtasks."""
    return get_task_progress(db, user_id, task_id)


@router.post("/tasks/{task_id}/cancel", response_model=TaskSummary)
def post_cancel_task(
    task_id: int,
    user_id: CurrentUserId,
    db: Database,
) -> TaskSummary:
    """Cancel a Task and cascade cancellation to active Child Subtasks."""
    return cancel_task(db, user_id, task_id)


@router.post("/assignments/{assignment_id}/cancel", response_model=AssignmentView)
def post_cancel_assignment(
    assignment_id: int,
    user_id: CurrentUserId,
    db: Database,
) -> AssignmentView:
    """Cancel a single Assignment and cascade cancellation to active Child Subtasks."""
    return cancel_assignment(db, user_id, assignment_id)


@router.post("/assignments/{assignment_id}/reassign", response_model=ReassignResponse)
def post_reassign_assignment(
    assignment_id: int,
    request: ReassignRequest,
    user_id: CurrentUserId,
    db: Database,
) -> ReassignResponse:
    """Cancel an active Assignment and create a fresh Assignment + Draft for another member."""
    return reassign_assignment(db, user_id, assignment_id, request.assignee_id)


# --- Dev-only demo twins: same shapes as the routes above, static data, no DB. ---


@router.get("/me/assignments/mock", response_model=Page[MyAssignmentItemMock])
def get_mock_my_assignments(_: MockMode) -> Page[MyAssignmentItemMock]:
    """Static My Assignments feed for local demos (404 outside development)."""
    return my_assignments_payload()


@router.get("/tasks/{task_id}/mock", response_model=TaskDetail)
def get_mock_task(task_id: int, _: MockMode) -> TaskDetail:
    """Static Task detail for local demos (404 outside development)."""
    return task_detail_payload(task_id)


@router.get("/tasks/{task_id}/progress/mock", response_model=TaskProgressMock)
def get_mock_task_progress(task_id: int, _: MockMode) -> TaskProgressMock:
    """Static Task progress for local demos (404 outside development)."""
    return task_progress_payload(task_id)


@router.get("/workspaces/{workspace_id}/tasks/mock", response_model=Page[MockTaskSummary])
def get_mock_workspace_tasks(
    workspace_id: int,
    _: MockMode,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_LIMIT)] = MOCK_PAGE_LIMIT,
    cursor: str | None = None,
) -> Page[MockTaskSummary]:
    """Paged Workspace Task list for local demos (404 outside development)."""
    return workspace_tasks_payload(workspace_id, cursor, limit)
