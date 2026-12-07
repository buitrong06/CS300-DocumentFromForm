from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.contracts.workspace_workflow import TaskStatus, TaskSummary
from app.core.db import get_db
from app.modules.auth.dependencies import CurrentUserId
from app.modules.tasks.subtasks_service import (
    CreateSubtaskRequest,
    CreateSubtaskResponse,
    SubtaskOptionsResponse,
    create_subtask,
    get_subtask_options,
    list_subtasks,
)
from app.shared.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, Page

# Owner: TV4 (UC-B03 subtask-options, create & list subtasks).
router = APIRouter(prefix="/api", tags=["subtasks"])

Database = Annotated[Session, Depends(get_db)]


@router.get(
    "/assignments/{parent_assignment_id}/subtasks",
    response_model=Page[TaskSummary],
)
def get_assignment_subtasks(
    parent_assignment_id: int,
    user_id: CurrentUserId,
    db: Database,
    status_filter: Annotated[TaskStatus | None, Query(alias="status")] = None,
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_LIMIT)] = DEFAULT_PAGE_LIMIT,
) -> Page[TaskSummary]:
    """List Subtasks delegated from parent_assignment_id visible to the caller."""
    return list_subtasks(
        db,
        user_id,
        parent_assignment_id,
        status=status_filter,
        cursor=cursor,
        limit=limit,
    )


@router.get(
    "/assignments/{parent_assignment_id}/subtask-options",
    response_model=SubtaskOptionsResponse,
)
def get_assignment_subtask_options(
    parent_assignment_id: int,
    user_id: CurrentUserId,
    db: Database,
) -> SubtaskOptionsResponse:
    """Return delegable field options, assignable workspaces, and active sibling Subtasks."""
    return get_subtask_options(db, user_id, parent_assignment_id)


@router.post(
    "/assignments/{parent_assignment_id}/subtasks",
    response_model=CreateSubtaskResponse,
    status_code=status.HTTP_201_CREATED,
)
def post_assignment_subtask(
    parent_assignment_id: int,
    request: CreateSubtaskRequest,
    user_id: CurrentUserId,
    db: Database,
) -> CreateSubtaskResponse:
    """Create a cross-workspace Subtask with monotonic scope narrowing."""
    return create_subtask(db, user_id, parent_assignment_id, request)
