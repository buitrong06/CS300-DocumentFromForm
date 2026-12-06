from typing import Annotated

from fastapi import APIRouter, Depends

from app.modules.demo.guard import require_mock_mode
from app.modules.demo.mock_data import (
    MockMembers,
    MockWorkspaces,
    members_payload,
    workspaces_payload,
)

# Owner: TV1 (UC-B01 workspace & membership CRUD).
router = APIRouter(prefix="/api", tags=["workspaces"])

MockMode = Annotated[None, Depends(require_mock_mode)]


@router.get("/workspaces/mock", response_model=MockWorkspaces)
def get_mock_workspaces(_: MockMode) -> MockWorkspaces:
    """Static workspace cards for local demos (404 unless AUTH_DEV_BYPASS)."""
    return workspaces_payload()


@router.get("/workspaces/{workspace_id}/members/mock", response_model=MockMembers)
def get_mock_workspace_members(workspace_id: int, _: MockMode) -> MockMembers:
    """Static member table for local demos (404 unless AUTH_DEV_BYPASS)."""
    del workspace_id  # The demo payload is shared across workspaces.
    return members_payload()
