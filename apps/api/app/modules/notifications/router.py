from typing import Annotated

from fastapi import APIRouter, Depends

from app.modules.demo.guard import require_mock_mode
from app.modules.demo.mock_data import MockNotifications, notifications_payload

# Owner: TV5 (GET /api/me/notifications in-app Inbox feed).
router = APIRouter(prefix="/api", tags=["notifications"])

MockMode = Annotated[None, Depends(require_mock_mode)]


@router.get("/me/notifications/mock", response_model=MockNotifications)
def get_mock_notifications(_: MockMode) -> MockNotifications:
    """Static Inbox feed for local demos (404 unless AUTH_DEV_BYPASS)."""
    return notifications_payload()
