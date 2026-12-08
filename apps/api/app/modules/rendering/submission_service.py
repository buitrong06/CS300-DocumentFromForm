from __future__ import annotations

import subprocess
from dataclasses import dataclass
from pathlib import Path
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
    convert_to_pdf,
    output_filename,
    read_snapshot_content,
    write_artifact,
)
from app.modules.submissions.queries import get_visible_submission
from app.modules.submissions.schemas import SubmissionPreviewResponse
from app.modules.templates.lifecycle import (
    TemplatePublishError,
    generation_from_template,
    load_source,
)
from app.modules.templates.schemas import CandidateStatus, FillRequest
from app.modules.templates.services.docx_filler import DocxFiller, DocxFillError
from app.shared.errors import raise_api_error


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


def _reuse_canonical_submission_pdf(
    db: Session,
    storage_dir: Path,
    submission_id: int,
    purpose: Literal["preview", "final_export"],
) -> tuple[RenderSnapshot, FileArtifact] | None:
    """Share immutable PDF bytes between Submission preview and final export."""
    canonical = db.execute(
        select(RenderSnapshot, FileArtifact)
        .join(FileArtifact, RenderSnapshot.artifact_id == FileArtifact.id)
        .where(
            RenderSnapshot.submission_id == submission_id,
            RenderSnapshot.format == "pdf",
            RenderSnapshot.purpose.in_(("preview", "final_export")),
        )
        .order_by(RenderSnapshot.id.desc())
    ).first()
    if canonical is None:
        return None
    snapshot, artifact = canonical
    if not (storage_dir / artifact.storage_key).is_file():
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
    """Execute 3-phase Submission rendering strictly outside DB transactions (AGENTS.md #10)."""
    storage_dir = Path(settings.storage_local_dir)
    suffix = ".docx" if format_name == "docx" else ".pdf"

    # Phase 1: Short read transaction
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
        if cached is not None:
            snapshot, artifact = cached
            if (storage_dir / artifact.storage_key).is_file():
                return snapshot.id, output_filename(template_name, purpose, suffix), artifact

        if format_name == "pdf":
            shared = _reuse_canonical_submission_pdf(db, storage_dir, submission.id, purpose)
            if shared is not None:
                snapshot, artifact = shared
                return snapshot.id, output_filename(template_name, purpose, suffix), artifact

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
        try:
            source_bytes = load_source(storage_dir, source_artifact)
        except TemplatePublishError as exc:
            raise_api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "RENDER_FAILED",
                str(exc),
            )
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

    # Phase 2: Heavy DOCX fill + optional LibreOffice/Gotenberg conversion OUTSIDE DB transaction
    try:
        docx_bytes = DocxFiller().fill(
            source_bytes,
            generation,
            FillRequest(values=values),
            allow_missing_required=True,
        )
        content = (
            docx_bytes
            if format_name == "docx"
            else convert_to_pdf(
                docx_bytes,
                settings,
                lambda: _require_still_authorized(
                    db, user_id, submission_id, require_assigner=require_assigner
                ),
            )
        )
    except (DocxFillError, RenderError, OSError, subprocess.SubprocessError) as exc:
        raise_api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "RENDER_FAILED",
            str(exc),
        )

    filename = output_filename(template_name, purpose, suffix)
    artifact, written_path = write_artifact(
        storage_dir,
        content,
        filename=filename,
        mime_type=DOCX_MEDIA_TYPE if format_name == "docx" else PDF_MEDIA_TYPE,
        owner_id=user_id,
    )

    # Phase 3: Short write transaction with re-authorization & row lock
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
            if cached_after_lock is not None:
                snap, art = cached_after_lock
                if (storage_dir / art.storage_key).is_file():
                    written_path.unlink(missing_ok=True)
                    return snap.id, filename, art

            if format_name == "pdf":
                shared_after_lock = _reuse_canonical_submission_pdf(
                    db, storage_dir, submission_id, purpose
                )
                if shared_after_lock is not None:
                    snap, art = shared_after_lock
                    written_path.unlink(missing_ok=True)
                    return snap.id, filename, art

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
            return snapshot.id, filename, artifact
    except Exception:
        written_path.unlink(missing_ok=True)
        raise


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
    snapshot_id, filename, artifact = render_submission(
        db,
        user_id,
        submission_id,
        format_name=format_name,
        purpose="final_export",
        require_assigner=True,
        settings=settings,
    )
    try:
        content = read_snapshot_content(Path(settings.storage_local_dir), artifact)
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
