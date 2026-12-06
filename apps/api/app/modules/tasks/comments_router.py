from typing import Annotated

from fastapi import APIRouter, Depends

from app.modules.demo.guard import require_mock_mode
from app.modules.demo.mock_data import MockComments, comments_payload

# Owner: TV1 (UC-B07 two-channel task comments & mention-options per DEC-026).
router = APIRouter(prefix="/api", tags=["task-comments"])

MockMode = Annotated[None, Depends(require_mock_mode)]


@router.get("/tasks/{task_id}/comments/mock", response_model=MockComments)
def get_mock_task_comments(task_id: int, _: MockMode) -> MockComments:
    """Static shared/private discussion feed for local demos (404 unless AUTH_DEV_BYPASS)."""
    del task_id  # The demo payload is shared across tasks.
    return comments_payload()
