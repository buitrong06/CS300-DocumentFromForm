from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.modules.auth.dependencies import CurrentUserId
from app.modules.drafts.schemas import (
    CorrectionSuggestionsRequest,
    CorrectionSuggestionsView,
    CreateDraftRequest,
    DraftEditorView,
    DraftSavePayload,
    DraftSummary,
    RenameDraftRequest,
    SemanticCheckRequest,
    SemanticCheckView,
)
from app.modules.drafts.service import (
    DraftConflictError,
    DraftValidationError,
    create_personal_draft,
    get_editor_view,
    list_personal_drafts,
    rename_personal_draft,
    run_draft_correction_suggestions,
    run_draft_semantic_check,
    save_draft,
    soft_delete_personal_draft,
)
from app.modules.llm.dependencies import ProofreadingServiceDep, SemanticServiceDep

router = APIRouter(prefix="/api", tags=["drafts"])


Database = Annotated[Session, Depends(get_db)]


@router.post(
    "/templates/{template_id}/drafts",
    response_model=DraftEditorView,
    status_code=status.HTTP_201_CREATED,
)
def create_draft(
    template_id: int,
    request: CreateDraftRequest,
    owner_id: CurrentUserId,
    db: Database,
) -> DraftEditorView:
    draft = create_personal_draft(db, owner_id, template_id, request.title)
    if draft is None:
        raise HTTPException(status_code=404, detail="Published Template not found")
    view = get_editor_view(db, owner_id, draft.id)
    if view is None:
        raise RuntimeError("Created Draft could not be loaded")
    return view


@router.get("/drafts", response_model=list[DraftSummary])
def list_drafts(owner_id: CurrentUserId, db: Database) -> list[DraftSummary]:
    return list_personal_drafts(db, owner_id)


@router.get("/drafts/{draft_id}", response_model=DraftEditorView)
def get_draft(draft_id: int, owner_id: CurrentUserId, db: Database) -> DraftEditorView:
    view = get_editor_view(db, owner_id, draft_id)
    if view is None:
        raise HTTPException(status_code=404, detail="Draft not found")
    return view


@router.put("/drafts/{draft_id}", response_model=DraftEditorView)
def save_document_draft(
    draft_id: int,
    payload: DraftSavePayload,
    owner_id: CurrentUserId,
    db: Database,
) -> DraftEditorView:
    try:
        view = save_draft(db, owner_id, draft_id, payload)
    except DraftConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This Draft changed elsewhere. Reload before saving.",
        ) from exc
    except DraftValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    if view is None:
        raise HTTPException(status_code=404, detail="Draft not found")
    return view


@router.patch("/drafts/{draft_id}", response_model=DraftSummary)
def rename_document_draft(
    draft_id: int,
    payload: RenameDraftRequest,
    owner_id: CurrentUserId,
    db: Database,
) -> DraftSummary:
    try:
        summary = rename_personal_draft(db, owner_id, draft_id, payload)
    except DraftConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This Draft changed elsewhere. Reload before renaming.",
        ) from exc
    if summary is None:
        raise HTTPException(status_code=404, detail="Draft not found")
    return summary


@router.delete("/drafts/{draft_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document_draft(
    draft_id: int,
    owner_id: CurrentUserId,
    db: Database,
) -> None:
    deleted = soft_delete_personal_draft(db, owner_id, draft_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Draft not found")


@router.post("/drafts/{draft_id}/semantic-check", response_model=SemanticCheckView)
def run_semantic_check(
    draft_id: int,
    owner_id: CurrentUserId,
    db: Database,
    semantic_service: SemanticServiceDep,
    payload: SemanticCheckRequest | None = None,
) -> SemanticCheckView:
    result = run_draft_semantic_check(
        db,
        owner_id,
        draft_id,
        payload or SemanticCheckRequest(),
        semantic_service,
    )
    if result is None:
        raise HTTPException(status_code=404, detail="Draft not found")
    return result


@router.post(
    "/drafts/{draft_id}/correction-suggestions",
    response_model=CorrectionSuggestionsView,
)
def run_correction_suggestions(
    draft_id: int,
    owner_id: CurrentUserId,
    db: Database,
    proofreading_service: ProofreadingServiceDep,
    payload: CorrectionSuggestionsRequest | None = None,
) -> CorrectionSuggestionsView:
    result = run_draft_correction_suggestions(
        db,
        owner_id,
        draft_id,
        payload or CorrectionSuggestionsRequest(),
        proofreading_service,
    )
    if result is None:
        raise HTTPException(status_code=404, detail="Draft not found")
    return result
