from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.contracts._base import ContractModel, EntityId
from app.contracts.workspace_workflow import WorkspaceMemberView, WorkspaceView
from app.core.db import get_db
from app.modules.auth.dependencies import CurrentUserId
from app.modules.demo.guard import require_mock_mode
from app.modules.demo.mock_data import (
    MockMembers,
    MockWorkspaceDetail,
    MockWorkspaces,
    members_payload,
    workspace_detail_payload,
    workspaces_payload,
)
from app.modules.workspaces import service
from app.shared.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, Page

# Owner: TV1 (UC-B01 workspace & membership CRUD).
router = APIRouter(prefix="/api", tags=["workspaces"])

Database = Annotated[Session, Depends(get_db)]
PageLimit = Annotated[int, Query(ge=1, le=MAX_PAGE_LIMIT)]
# Demo feeds ship ~20 rows so the UI can exercise its "load more" path.
MOCK_PAGE_LIMIT = 8
MockMode = Annotated[None, Depends(require_mock_mode)]


class WorkspaceCreate(ContractModel):
    name: str


class WorkspaceMemberAdd(ContractModel):
    email: str
    can_assign: bool = False


class WorkspaceMemberUpdate(ContractModel):
    can_assign: bool


@router.get("/workspaces/mock", response_model=MockWorkspaces)
def get_mock_workspaces(
    _: MockMode,
    limit: PageLimit = MOCK_PAGE_LIMIT,
    cursor: str | None = None,
) -> MockWorkspaces:
    """Paged workspace cards for local demos (404 outside development)."""
    return workspaces_payload(cursor, limit)


@router.get("/workspaces/{workspace_id}/mock", response_model=MockWorkspaceDetail)
def get_mock_workspace(workspace_id: int, _: MockMode) -> MockWorkspaceDetail:
    """Static Workspace detail for local demos (404 outside development or unknown id)."""
    payload = workspace_detail_payload(workspace_id)
    if payload is None:
        raise HTTPException(status_code=404, detail="Workspace minh hoạ không tồn tại.")
    return payload


@router.get("/workspaces/{workspace_id}/members/mock", response_model=MockMembers)
def get_mock_workspace_members(
    workspace_id: int,
    _: MockMode,
    limit: PageLimit = MOCK_PAGE_LIMIT,
    cursor: str | None = None,
) -> MockMembers:
    """Paged member table for local demos (404 outside development)."""
    return members_payload(workspace_id, cursor, limit)


@router.get("/workspaces")
def list_workspaces(
    db: Database,
    user_id: CurrentUserId,
    limit: PageLimit = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> Page[WorkspaceView]:
    return service.list_workspaces(db, user_id, limit, cursor)


@router.post("/workspaces", status_code=201)
def create_workspace(
    db: Database, user_id: CurrentUserId, body: WorkspaceCreate
) -> WorkspaceView:
    return service.create_workspace(db, user_id, body.name)


@router.get("/workspaces/{workspace_id}")
def get_workspace(
    db: Database, user_id: CurrentUserId, workspace_id: EntityId
) -> WorkspaceView:
    return service.get_workspace(db, user_id, workspace_id)


@router.get("/workspaces/{workspace_id}/members")
def list_members(
    db: Database,
    user_id: CurrentUserId,
    workspace_id: EntityId,
    active: bool | None = None,
    limit: PageLimit = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> Page[WorkspaceMemberView]:
    return service.list_members(db, user_id, workspace_id, active, limit, cursor)


@router.post("/workspaces/{workspace_id}/members", status_code=201)
def add_member(
    db: Database,
    user_id: CurrentUserId,
    workspace_id: EntityId,
    body: WorkspaceMemberAdd,
) -> WorkspaceMemberView:
    return service.add_member(db, user_id, workspace_id, body.email, body.can_assign)


@router.patch("/workspaces/{workspace_id}/members/{user_id}")
def update_member(
    db: Database,
    workspace_id: EntityId,
    actor_id: CurrentUserId,
    user_id: EntityId,
    body: WorkspaceMemberUpdate,
) -> WorkspaceMemberView:
    return service.update_member(db, actor_id, workspace_id, user_id, body.can_assign)


@router.delete("/workspaces/{workspace_id}/members/{user_id}", status_code=204)
def remove_member(
    db: Database,
    workspace_id: EntityId,
    actor_id: CurrentUserId,
    user_id: EntityId,
) -> Response:
    service.remove_member(db, actor_id, workspace_id, user_id)
    return Response(status_code=204)
