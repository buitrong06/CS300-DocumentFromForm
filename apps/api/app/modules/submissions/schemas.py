from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import Field

from app.contracts._base import ContractModel, EntityId, Version
from app.contracts.submissions import SubmissionSnapshot
from app.contracts.workspace_workflow import AssignmentView, ReviewDecision, ReviewView


class SubmissionCreateResponse(ContractModel):
    submission: SubmissionSnapshot
    assignment: AssignmentView


class SubmissionHistoryItem(ContractModel):
    id: EntityId
    public_code: str = Field(min_length=1, max_length=255)
    assignment_id: EntityId
    source_draft_version: Version
    created_at: datetime
    is_latest: bool
    review: ReviewView | None = None


class ReviewCreateRequest(ContractModel):
    decision: ReviewDecision
    feedback: str | None = Field(default=None, max_length=10_000)


class ReviewCreateResponse(ContractModel):
    review: ReviewView
    assignment: AssignmentView


class SubmissionPreviewRequest(ContractModel):
    """Empty JSON body accepted by POST /api/submissions/{submission_id}/renders/preview."""


class SubmissionPreviewResponse(ContractModel):
    id: EntityId
    submission_id: EntityId
    format: Literal["pdf"] = "pdf"
    purpose: Literal["preview"] = "preview"
    content_url: str # url that points to where the preview content can be download


class SubmissionExportRequest(ContractModel):
    format: Literal["docx", "pdf"]
