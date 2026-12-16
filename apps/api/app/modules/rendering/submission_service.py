from __future__ import annotations

import subprocess
from dataclasses import dataclass
from typing import Literal

from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.models import (
    DocumentTemplate,
    FileArtifact,
    RenderSnapshot,
    Submission,
    Task,
)
from app.modules.rendering.service import (
    DOCX_MEDIA_TYPE,
    PDF_MEDIA_TYPE,
    RenderError,
    output_filename,
    read_snapshot_content,
    render_filled_document,
    resolve_cached_or_canonical_render,
    write_artifact,
)
from app.modules.submissions.queries import get_visible_submission
from app.modules.submissions.schemas import SubmissionPreviewResponse
from app.modules.templates.lifecycle import (
    TemplatePublishError,
    generation_from_template,
    load_source,
)
from app.modules.templates.schemas import CandidateStatus
from app.modules.templates.services.docx_filler import DocxFillError
from app.shared.errors import raise_api_error
from app.shared.storage import get_object_store, safe_delete_object


@dataclass(frozen=True)
class RenderedSubmissionDownload:
    snapshot_id: int
    filename: str
    mime_type: str
    sha256: str
    content: bytes


def get_visible_submission_snapshot(
    db: Session,
    user_id: int,
    snapshot_id: int,
) -> tuple[RenderSnapshot, FileArtifact] | None:
    """Return a Submission-backed RenderSnapshot + FileArtifact if readable by user_id."""
    row = db.execute(
        select(RenderSnapshot, FileArtifact)
        .join(FileArtifact, RenderSnapshot.artifact_id == FileArtifact.id)
        .where(
            RenderSnapshot.id == snapshot_id,
            RenderSnapshot.submission_id.is_not(None),
        )
    ).one_or_none()
    if row is None:
        return None
    snapshot, artifact = row
    if snapshot.submission_id is None:
        return None
    if get_visible_submission(db, user_id, snapshot.submission_id) is None:
        return None
    return snapshot, artifact


def _existing_submission_snapshot(
    db: Session,
    submission_id: int,
    format_name: str,
    purpose: str,
) -> tuple[RenderSnapshot, FileArtifact] | None:
    row = db.execute(
        select(RenderSnapshot, FileArtifact)
        .join(FileArtifact, RenderSnapshot.artifact_id == FileArtifact.id)
        .where(
            RenderSnapshot.submission_id == submission_id,
            RenderSnapshot.format == format_name,
            RenderSnapshot.purpose == purpose,
        )
        .order_by(RenderSnapshot.id.desc())
    ).first()
    if row is None:
        return None
    snapshot, artifact = row
    return snapshot, artifact


def _canonical_submission_pdf(
    db: Session,
    submission_id: int,
) -> tuple[RenderSnapshot, FileArtifact] | None:
    return db.execute(
        select(RenderSnapshot, FileArtifact)
        .join(FileArtifact, RenderSnapshot.artifact_id == FileArtifact.id)
        .where(
            RenderSnapshot.submission_id == submission_id,
            RenderSnapshot.format == "pdf",
            RenderSnapshot.purpose.in_(("preview", "final_export")),
        )
        .order_by(RenderSnapshot.id.desc())
    ).first()


def _reuse_canonical_submission_pdf(
    db: Session,
    submission_id: int,
    purpose: Literal["preview", "final_export"],
    *,
    ignore_artifact_ids: set[int] | None = None,
) -> tuple[RenderSnapshot, FileArtifact] | None:
    """Share immutable PDF bytes between Submission preview and final export."""
    canonical = _canonical_submission_pdf(db, submission_id)
    if canonical is None:
        return None
    snapshot, artifact = canonical
    if ignore_artifact_ids and artifact.id in ignore_artifact_ids:
        return None
    if snapshot.purpose == purpose:
        return snapshot, artifact
    reference = RenderSnapshot(
        draft_id=None,
        submission_id=submission_id,
        source_draft_version=None,
        format="pdf",
        purpose=purpose,
        artifact_id=artifact.id,
    )
    db.add(reference)
    db.flush()
    return reference, artifact


def _verify_submission_render_access(
    db: Session,
    user_id: int,
    submission_id: int,
    *,
    require_assigner: bool,
) -> tuple[Submission, Task]:
    submission = get_visible_submission(db, user_id, submission_id)
    if submission is None:
        raise_api_error(
            status.HTTP_404_NOT_FOUND,
            "SUBMISSION_NOT_FOUND",
            "Submission not found.",
        )
    task = db.get(Task, submission.task_id)
    if task is None:
        raise_api_error(
            status.HTTP_404_NOT_FOUND,
            "SUBMISSION_NOT_FOUND",
            "Submission not found.",
        )
    if require_assigner and task.assigner_id != user_id:
        raise_api_error(
            status.HTTP_403_FORBIDDEN,
            "FORBIDDEN",
            "Only the task assigner may export submissions.",
        )
    return submission, task


def _require_still_authorized(
    db: Session,
    user_id: int,
    submission_id: int,
    *,
    require_assigner: bool,
) -> None:
    with db.begin():
        _verify_submission_render_access(
            db, user_id, submission_id, require_assigner=require_assigner
        )


def _render_submission_artifact(
    db: Session,
    user_id: int,
    submission_id: int,
    *,
    format_name: Literal["docx", "pdf"],
    purpose: Literal["preview", "final_export"],
    require_assigner: bool,
    settings: Settings,
) -> tuple[int, str, FileArtifact, bytes | None]:
    """Execute 3-phase Submission rendering strictly outside DB transactions (AGENTS.md #10)."""
    store = get_object_store(settings)
    suffix = ".docx" if format_name == "docx" else ".pdf"

    # Phase 1a: Short read transaction (zero storage I/O)
    with db.begin():
        submission, _ = _verify_submission_render_access(
            db, user_id, submission_id, require_assigner=require_assigner
        )
        template = db.get(DocumentTemplate, submission.template_id)
        if template is None:
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "SUBMISSION_NOT_FOUND",
                "Template for submission not found.",
            )
        template_name = template.name
        cached = _existing_submission_snapshot(db, submission.id, format_name, purpose)
        canonical = _canonical_submission_pdf(db, submission.id) if format_name == "pdf" else None

        if template.source_artifact_id is None:
            raise_api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "RENDER_FAILED",
                "This template has no renderable DOCX source artifact.",
            )
        source_artifact = db.get(FileArtifact, template.source_artifact_id)
        if source_artifact is None:
            raise_api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "RENDER_FAILED",
                "This template has no renderable DOCX source artifact.",
            )
        generation = generation_from_template(template, source_artifact)
        if generation is None:
            raise_api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "RENDER_FAILED",
                "This template has no reviewed field bindings.",
            )
        source_storage_key = source_artifact.storage_key
        accepted_ids = {
            candidate.id
            for candidate in generation.candidates
            if candidate.status == CandidateStatus.ACCEPTED
        }
        values = {
            key: "" if val is None else str(val)
            for key, val in submission.field_values_snapshot.items()
            if key in accepted_ids
        }

    filename = output_filename(template_name, purpose, suffix)
    stale_artifact_ids: set[int] = set()

    def link_canonical(
        canon_art: FileArtifact, stale_ids: set[int]
    ) -> tuple[RenderSnapshot, FileArtifact] | None:
        with db.begin():
            _verify_submission_render_access(
                db, user_id, submission_id, require_assigner=require_assigner
            )
            db.scalar(
                select(Submission.id).where(Submission.id == submission_id).with_for_update()
            )
            already = _existing_submission_snapshot(db, submission_id, format_name, purpose)
            if already is not None and already[1].id not in stale_ids:
                return already
            reference = RenderSnapshot(
                draft_id=None,
                submission_id=submission_id,
                source_draft_version=None,
                format="pdf",
                purpose=purpose,
                artifact_id=canon_art.id,
            )
            db.add(reference)
            db.flush()
            return reference, canon_art

    cached_hit = resolve_cached_or_canonical_render(
        store,
        existing=cached,
        canonical=canonical,
        purpose=purpose,
        stale_artifact_ids=stale_artifact_ids,
        link_canonical=link_canonical,
    )
    if cached_hit is not None:
        hit_snap, hit_art, hit_bytes = cached_hit
        return hit_snap.id, filename, hit_art, hit_bytes

    try:
        source_bytes = load_source(store, source_storage_key)
    except TemplatePublishError as exc:
        raise_api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "RENDER_FAILED",
            str(exc),
        )

    # Phase 2: Heavy DOCX fill + optional LibreOffice/Gotenberg conversion OUTSIDE DB transaction
    try:
        content = render_filled_document(
            source_bytes,
            generation,
            values,
            format_name=format_name,
            allow_missing_required=True,
            settings=settings,
            still_wanted=lambda: _require_still_authorized(
                db, user_id, submission_id, require_assigner=require_assigner
            ),
        )
    except (DocxFillError, RenderError, OSError, subprocess.SubprocessError) as exc:
        raise_api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "RENDER_FAILED",
            str(exc),
        )

    artifact = write_artifact(
        store,
        content,
        filename=filename,
        mime_type=DOCX_MEDIA_TYPE if format_name == "docx" else PDF_MEDIA_TYPE,
        owner_id=user_id,
    )

    # Phase 3: Short write transaction with re-authorization & row lock (zero storage I/O)
    cleanup_uploaded = False
    try:
        with db.begin():
            _verify_submission_render_access(
                db, user_id, submission_id, require_assigner=require_assigner
            )
            locked_id = db.scalar(
                select(Submission.id).where(Submission.id == submission_id).with_for_update()
            )
            if locked_id is None:
                raise_api_error(
                    status.HTTP_404_NOT_FOUND,
                    "SUBMISSION_NOT_FOUND",
                    "Submission not found.",
                )

            cached_after_lock = _existing_submission_snapshot(
                db, submission_id, format_name, purpose
            )
            shared_after_lock = (
                _reuse_canonical_submission_pdf(
                    db, submission_id, purpose, ignore_artifact_ids=stale_artifact_ids
                )
                if cached_after_lock is None and format_name == "pdf"
                else None
            )
            reused = cached_after_lock if (
                cached_after_lock is not None and cached_after_lock[1].id not in stale_artifact_ids
            ) else shared_after_lock
            if reused is not None:
                snap, art = reused
                cleanup_uploaded = True
                result: tuple[int, str, FileArtifact, bytes | None] = (snap.id, filename, art, None)
            else:
                db.add(artifact)
                db.flush()
                snapshot = RenderSnapshot(
                    draft_id=None,
                    submission_id=submission_id,
                    source_draft_version=None,
                    format=format_name,
                    purpose=purpose,
                    artifact_id=artifact.id,
                )
                db.add(snapshot)
                db.flush()
                result = (snapshot.id, filename, artifact, content)
    except Exception:
        safe_delete_object(store, artifact.storage_key)
        raise
    if cleanup_uploaded:
        safe_delete_object(store, artifact.storage_key)
    return result


def render_submission(
    db: Session,
    user_id: int,
    submission_id: int,
    *,
    format_name: Literal["docx", "pdf"],
    purpose: Literal["preview", "final_export"],
    require_assigner: bool,
    settings: Settings,
) -> tuple[int, str, FileArtifact]:
    snapshot_id, filename, artifact, _ = _render_submission_artifact(
        db,
        user_id,
        submission_id,
        format_name=format_name,
        purpose=purpose,
        require_assigner=require_assigner,
        settings=settings,
    )
    return snapshot_id, filename, artifact


def preview_submission(
    db: Session,
    user_id: int,
    submission_id: int,
    settings: Settings,
) -> SubmissionPreviewResponse:
    snapshot_id, _, _ = render_submission(
        db,
        user_id,
        submission_id,
        format_name="pdf",
        purpose="preview",
        require_assigner=False,
        settings=settings,
    )
    return SubmissionPreviewResponse(
        id=snapshot_id,
        submission_id=submission_id,
        format="pdf",
        purpose="preview",
        content_url=f"/api/render-snapshots/{snapshot_id}/content",
    )


def export_submission_file(
    db: Session,
    user_id: int,
    submission_id: int,
    format_name: Literal["docx", "pdf"],
    settings: Settings,
) -> RenderedSubmissionDownload:
    snapshot_id, filename, artifact, prefetched = _render_submission_artifact(
        db,
        user_id,
        submission_id,
        format_name=format_name,
        purpose="final_export",
        require_assigner=True,
        settings=settings,
    )
    try:
        content = (
            prefetched
            if prefetched is not None
            else read_snapshot_content(get_object_store(settings), artifact.storage_key)
        )
    except RenderError as exc:
        raise_api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "RENDER_FAILED",
            str(exc),
        )
    return RenderedSubmissionDownload(
        snapshot_id=snapshot_id,
        filename=filename,
        mime_type=artifact.mime_type,
        sha256=artifact.sha256,
        content=content,
    )
