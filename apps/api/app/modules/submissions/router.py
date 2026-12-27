from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.contracts.submissions import SubmissionCreateRequest
from app.contracts.workspace_workflow import SubmissionDetail
from app.core.db import get_db
from app.modules.auth.dependencies import CurrentUserId
from app.modules.demo.guard import require_mock_mode
from app.modules.demo.mock_data import (
    MockSubmissionDetail,
    MockSubmissionList,
    submission_detail_payload,
    submissions_payload,
)
from app.modules.submissions.schemas import (
    ReviewCreateRequest,
    ReviewCreateResponse,
    SubmissionCreateResponse,
    SubmissionHistoryItem,
)
from app.modules.submissions.service import (
    create_submission,
    get_submission_detail,
    get_submission_field_labels,
    list_assignment_submissions,
    review_submission,
)
from app.shared.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, Page

# Owner: TV3 (UC-B04 submit, UC-B05 review & history).
router = APIRouter(prefix="/api", tags=["submissions"])

Database = Annotated[Session, Depends(get_db)]
MockMode = Annotated[None, Depends(require_mock_mode)]


@router.get("/tasks/{task_id}/submissions/mock", response_model=MockSubmissionList)
def get_mock_task_submissions(task_id: int, _: MockMode) -> MockSubmissionList:
    """Static submission history for local demos (404 outside development)."""
    return submissions_payload(task_id)


@router.get("/submissions/{submission_id}/mock", response_model=MockSubmissionDetail)
def get_mock_submission(submission_id: int, _: MockMode) -> MockSubmissionDetail:
    """Static submission snapshot for local demos (404 outside development)."""
    return submission_detail_payload(submission_id)


@router.post(
    "/submissions",
    response_model=SubmissionCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
def submit_assignment(
    payload: SubmissionCreateRequest,
    user_id: CurrentUserId,
    db: Database,
) -> SubmissionCreateResponse:
    return create_submission(db, user_id, payload)


@router.get(
    "/assignments/{assignment_id}/submissions",
    response_model=Page[SubmissionHistoryItem],
)
def get_assignment_submissions(
    assignment_id: int,
    user_id: CurrentUserId,
    db: Database,
    cursor: str | None = None,  # for pagination, optional
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_LIMIT)] = DEFAULT_PAGE_LIMIT,
) -> Page[SubmissionHistoryItem]:
    return list_assignment_submissions(
        db,
        user_id,
        assignment_id,
        cursor=cursor,
        limit=limit,
    )


@router.get(
    "/submissions/{submission_id}",
    response_model=SubmissionDetail,
)
def read_submission_detail(
    submission_id: int,
    user_id: CurrentUserId,
    db: Database,
) -> SubmissionDetail:
    return get_submission_detail(db, user_id, submission_id)


@router.get("/submissions/{submission_id}/field-labels")
def read_submission_field_labels(
    submission_id: int,
    user_id: CurrentUserId,
    db: Database,
) -> dict[str, str]:
    return get_submission_field_labels(db, user_id, submission_id)


@router.post(
    "/submissions/{submission_id}/review",
    response_model=ReviewCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_submission_review(
    submission_id: int,
    payload: ReviewCreateRequest,
    user_id: CurrentUserId,
    db: Database,
) -> ReviewCreateResponse:
    return review_submission(db, user_id, submission_id, payload)
