from __future__ import annotations

from typing import Annotated

from app.contracts.submissions import ApplyRequest
from app.core.db import get_db
from app.modules.auth.dependencies import CurrentUserId
from app.modules.submissions.apply_schemas import ApplyOptions, ApplyResult
from app.modules.submissions.apply_service import apply_to_draft, get_apply_options
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

# Owner: TV5 (UC-B06 apply-options and manual Apply into Parent / Root Assigner Draft).
router = APIRouter(prefix="/api", tags=["apply"])

Database = Annotated[Session, Depends(get_db)]


@router.get("/tasks/{task_id}/apply-options", response_model=ApplyOptions)
def read_apply_options(
    task_id: int,
    user_id: CurrentUserId,
    db: Database,
    target_draft_id: Annotated[int | None, Query(ge=1)] = None,
    source_task_ids: Annotated[list[int] | None, Query()] = None,
) -> ApplyOptions:
    """Approved contributions grouped by target field, plus the Draft(s) they can go into."""
    return get_apply_options(
        db,
        user_id,
        task_id,
        target_draft_id=target_draft_id,
        source_task_ids=source_task_ids,
    )


@router.post("/apply", response_model=ApplyResult)
def apply_field(
    payload: ApplyRequest, user_id: CurrentUserId, db: Database
) -> ApplyResult:
    """Manually apply one field into the target Draft (never automatic, DEC-010)."""
    return apply_to_draft(db, user_id, payload)
