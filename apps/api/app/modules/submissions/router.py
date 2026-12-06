from typing import Annotated

from fastapi import APIRouter, Depends

from app.modules.demo.guard import require_mock_mode
from app.modules.demo.mock_data import (
    MockSubmissionDetail,
    MockSubmissionList,
    submission_detail_payload,
    submissions_payload,
)

# Owner: TV3 (UC-B04 submit, UC-B05 review & history, UC-A09 A4 submission preview/export).
router = APIRouter(prefix="/api", tags=["submissions"])

MockMode = Annotated[None, Depends(require_mock_mode)]


@router.get("/tasks/{task_id}/submissions/mock", response_model=MockSubmissionList)
def get_mock_task_submissions(task_id: int, _: MockMode) -> MockSubmissionList:
    """Static submission history for local demos (404 unless AUTH_DEV_BYPASS)."""
    return submissions_payload(task_id)


@router.get("/submissions/{submission_id}/mock", response_model=MockSubmissionDetail)
def get_mock_submission(submission_id: int, _: MockMode) -> MockSubmissionDetail:
    """Static submission snapshot for local demos (404 unless AUTH_DEV_BYPASS)."""
    return submission_detail_payload(submission_id)
