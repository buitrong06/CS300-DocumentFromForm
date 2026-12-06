from typing import Annotated

from fastapi import APIRouter, Depends

from app.modules.demo.guard import require_mock_mode
from app.modules.demo.mock_data import MockApplyOptions, apply_options_payload

# Owner: TV5 (UC-B06 apply-options and manual Apply into Parent / Root Assigner Draft).
router = APIRouter(prefix="/api", tags=["apply"])

MockMode = Annotated[None, Depends(require_mock_mode)]


@router.get("/tasks/{task_id}/apply-options/mock", response_model=MockApplyOptions)
def get_mock_apply_options(task_id: int, _: MockMode) -> MockApplyOptions:
    """Static approved sources and target fields for local demos (404 unless AUTH_DEV_BYPASS)."""
    del task_id  # The demo payload is shared across tasks.
    return apply_options_payload()
