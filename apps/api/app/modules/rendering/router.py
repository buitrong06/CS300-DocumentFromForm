from __future__ import annotations

from pathlib import Path
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db import get_db
from app.core.models import FileArtifact
from app.modules.auth.dependencies import CurrentUserId
from app.modules.drafts.service import resolve_accessible_draft
from app.modules.rendering.previews import (
    PNG_MEDIA_TYPE,
    PreviewImage,
    PreviewRenderError,
    draft_preview,
    template_preview,
)
from app.modules.rendering.schemas import ExportRequest, PreviewRequest, RenderSnapshotView
from app.modules.rendering.service import (
    DOCX_MEDIA_TYPE,
    PDF_MEDIA_TYPE,
    FinalExportBlockedError,
    RenderConflictError,
    RenderError,
    export_draft,
    get_owned_snapshot,
    preview_draft,
    read_snapshot_content,
)
from app.modules.rendering.submission_service import (
    export_submission_file,
    get_visible_submission_snapshot,
    preview_submission,
)
from app.modules.submissions.schemas import (
    SubmissionExportRequest,
    SubmissionPreviewRequest,
    SubmissionPreviewResponse,
)
from app.modules.templates.lifecycle import owned_template
from app.shared.errors import raise_api_error
from app.shared.storage import get_object_store

router = APIRouter(prefix="/api", tags=["rendering"])


Database = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings)]


def _preview_response(image: PreviewImage, if_none_match: str | None = None) -> Response:
    headers = {
        "Cache-Control": "private, max-age=0, must-revalidate",
        "ETag": f'"{image.etag}"',
    }
    if if_none_match is not None and _etag_matches(if_none_match, image.etag):
        return Response(status_code=304, headers=headers)
    return Response(content=image.content, media_type=PNG_MEDIA_TYPE, headers=headers)


def _etag_matches(if_none_match: str, etag: str) -> bool:
    """True when the request's If-None-Match names this ETag (weak comparison)."""
    candidates = [part.strip() for part in if_none_match.split(",")]
    for candidate in candidates:
        if candidate.startswith("W/"):
            candidate = candidate[2:].strip()
        if candidate in ("*", f'"{etag}"', etag):
            return True
    return False


@router.get("/templates/{template_id}/preview")
def get_template_preview(
    request: Request,
    template_id: int,
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
    refresh: bool = False,
) -> Response:
    """First-page PNG of the owner's Template source (Library screen, UC-A05)."""
    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            raise_api_error(404, "TEMPLATE_NOT_FOUND", "Template not found.")
        template, artifact = row
        db.expunge(template)
        db.expunge(artifact)
    try:
        image = template_preview(
            get_object_store(settings), template, artifact, settings, refresh=refresh
        )
    except PreviewRenderError as exc:
        raise_api_error(422, "PREVIEW_FAILED", str(exc))
    return _preview_response(image, request.headers.get("If-None-Match"))


@router.get("/drafts/{draft_id}/preview")
def get_draft_preview(
    request: Request,
    draft_id: int,
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
    refresh: bool = Query(default=False),
) -> Response:
    """First-page PNG of a Draft filled with its saved values (Library screen)."""
    with db.begin():
        accessible = resolve_accessible_draft(db, owner_id, draft_id)
        if accessible is None:
            raise_api_error(404, "DRAFT_NOT_FOUND", "Draft not found.")
        draft = accessible.draft
        template = accessible.template
        artifact = db.get(FileArtifact, template.source_artifact_id)
        if artifact is None:
            raise_api_error(422, "PREVIEW_FAILED", "This Template has no source DOCX artifact.")
        db.expunge(draft)
        db.expunge(template)
        db.expunge(artifact)
    try:
        image = draft_preview(
            get_object_store(settings), draft, template, artifact, settings, refresh=refresh
        )
    except PreviewRenderError as exc:
        raise_api_error(422, "PREVIEW_FAILED", str(exc))
    return _preview_response(image, request.headers.get("If-None-Match"))


@router.post("/drafts/{draft_id}/renders/preview", response_model=RenderSnapshotView)
def render_preview(
    draft_id: int,
    request: PreviewRequest,
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
) -> RenderSnapshotView:
    try:
        snapshot = preview_draft(db, owner_id, draft_id, request, settings)
    except RenderConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except RenderError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if snapshot is None:
        raise HTTPException(status_code=404, detail="Draft not found")
    return snapshot


def export_download_name(stored_name: str, purpose: str) -> str:
    """Name a download after this export's purpose, not the reused Artifact's name.

    A PDF is shared between purposes (preview, final export), so its Artifact keeps one
    original filename. A final export must still download as ``<template>-final.pdf``.
    """
    suffix = {"draft_export": "-draft", "final_export": "-final"}[purpose]
    base = Path(stored_name)
    stem = base.stem
    for known in ("-preview", "-draft", "-final"):
        stem = stem.removesuffix(known)
    return f"{stem}{suffix}{base.suffix}"


@router.post("/drafts/{draft_id}/exports")
def export_document(
    draft_id: int,
    request: ExportRequest,
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
) -> Response:
    try:
        prefetched_buf: list[bytes] = []
        snapshot = export_draft(
            db, owner_id, draft_id, request, settings, prefetched=prefetched_buf
        )
        if snapshot is None:
            raise HTTPException(status_code=404, detail="Draft not found")
        if prefetched_buf:
            content = prefetched_buf[0]
            mime_type = DOCX_MEDIA_TYPE if request.format == "docx" else PDF_MEDIA_TYPE
            sha256 = snapshot.sha256
        else:
            with db.begin():
                row = get_owned_snapshot(db, owner_id, snapshot.id)
                if row is None:
                    raise HTTPException(status_code=404, detail="Rendered artifact not found")
                _, artifact = row
                storage_key = artifact.storage_key
                mime_type = artifact.mime_type
                sha256 = artifact.sha256
            content = read_snapshot_content(get_object_store(settings), storage_key)
    except RenderConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except FinalExportBlockedError as exc:
        raise HTTPException(status_code=422, detail=exc.validation.model_dump()) from exc
    except RenderError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    filename = quote(export_download_name(snapshot.filename, request.purpose), safe="")
    return Response(
        content=content,
        media_type=mime_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{filename}",
            "X-Render-Snapshot-Id": str(snapshot.id),
            "X-Artifact-SHA256": sha256,
        },
    )


@router.get("/render-snapshots/{snapshot_id}/content")
def get_render_snapshot_content(
    snapshot_id: int,
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
) -> Response:
    with db.begin():
        row = get_owned_snapshot(db, owner_id, snapshot_id)
        if row is None:
            row = get_visible_submission_snapshot(db, owner_id, snapshot_id)
        if row is None:
            raise_api_error(404, "RENDER_SNAPSHOT_NOT_FOUND", "Rendered artifact not found.")
        _, artifact = row
        storage_key = artifact.storage_key
        mime_type = artifact.mime_type
    try:
        content = read_snapshot_content(get_object_store(settings), storage_key)
    except RenderError as exc:
        raise_api_error(422, "RENDER_FAILED", str(exc))
    return Response(content=content, media_type=mime_type)


@router.post(
    "/submissions/{submission_id}/renders/preview",
    response_model=SubmissionPreviewResponse,
)
def render_submission_preview(
    submission_id: int,
    user_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
    _payload: Annotated[SubmissionPreviewRequest | None, Body()] = None,
) -> SubmissionPreviewResponse:
    return preview_submission(db, user_id, submission_id, settings)


@router.post("/submissions/{submission_id}/exports")
def export_submission_document(
    submission_id: int,
    payload: SubmissionExportRequest,
    user_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
) -> Response:
    rendered = export_submission_file(db, user_id, submission_id, payload.format, settings)
    encoded_filename = quote(rendered.filename, safe="")
    return Response(
        content=rendered.content,
        media_type=rendered.mime_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{encoded_filename}",
            "X-Render-Snapshot-Id": str(rendered.snapshot_id),
            "X-Artifact-SHA256": rendered.sha256,
        },
    )
