from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.contracts.workspace_workflow import NotificationView
from app.core.db import get_db
from app.modules.auth.dependencies import CurrentUserId
from app.modules.notifications.service import list_notifications
from app.shared.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, Page

# Owner: TV5 (GET /api/me/notifications in-app Inbox feed).
router = APIRouter(prefix="/api", tags=["notifications"])

Database = Annotated[Session, Depends(get_db)]


@router.get("/me/notifications", response_model=Page[NotificationView])
def get_my_notifications(
    user_id: CurrentUserId,
    db: Database,
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_LIMIT)] = DEFAULT_PAGE_LIMIT,
) -> Page[NotificationView]:
    """Newest-first Inbox, filtered to events addressed to the caller at read time."""
    return list_notifications(db, user_id, cursor=cursor, limit=limit)
