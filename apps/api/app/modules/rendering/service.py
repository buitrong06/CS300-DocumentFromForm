from __future__ import annotations

import hashlib
import os
import re
import subprocess
import tempfile
import threading
import zlib
from collections.abc import Callable
from io import BytesIO
from pathlib import Path
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile

import httpx
from lxml import etree
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.validation import ValidationResult
from app.core.config import Settings
from app.core.models import FileArtifact, RenderSnapshot, TemplateField
from app.modules.drafts.service import resolve_accessible_draft
from app.modules.rendering.schemas import ExportRequest, PreviewRequest, RenderSnapshotView
from app.modules.templates.lifecycle import (
    TemplatePublishError,
    generation_from_template,
    load_source,
)
from app.modules.templates.schemas import FillRequest
from app.modules.templates.services.docx_filler import DocxFiller, DocxFillError
from app.modules.validation.service import validate_draft
from app.shared.storage import (
    ObjectStore,
    coerce_object_store,
    get_object_store,
    safe_delete_object,
)

DOCX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
PDF_MEDIA_TYPE = "application/pdf"
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
NS = {"w": W}
SAFE_XML_PARSER = etree.XMLParser(resolve_entities=False, no_network=True)
MAX_CONCURRENT_CONVERSIONS = 2
_conversion_slots = threading.BoundedSemaphore(MAX_CONCURRENT_CONVERSIONS)


class RenderError(RuntimeError):
    pass


class RenderConflictError(RuntimeError):
    pass


class FinalExportBlockedError(RenderError):
    def __init__(self, validation: ValidationResult) -> None:
        super().__init__("Final export is blocked by deterministic validation failures")
        self.validation = validation


def fields_for_template(db: Session, template_id: int) -> list[TemplateField]:
    return list(
        db.scalars(
            select(TemplateField)
            .where(TemplateField.template_id == template_id)
            .order_by(TemplateField.display_order, TemplateField.id)
        )
    )


def snapshot_view(
    snapshot: RenderSnapshot, artifact: FileArtifact, *, filename: str | None = None
) -> RenderSnapshotView:
    return RenderSnapshotView(
        id=snapshot.id,
        draft_id=snapshot.draft_id or 0,
        source_draft_version=snapshot.source_draft_version or 0,
        format=snapshot.format,
        purpose=snapshot.purpose,
        artifact_id=artifact.id,
        sha256=artifact.sha256,
        filename=filename or artifact.original_filename,
        rendered_at=snapshot.rendered_at,
        content_url=f"/api/render-snapshots/{snapshot.id}/content",
    )


def get_owned_snapshot(
    db: Session, owner_id: int, snapshot_id: int
) -> tuple[RenderSnapshot, FileArtifact] | None:
    row = db.execute(
        select(RenderSnapshot, FileArtifact)
        .join(FileArtifact, RenderSnapshot.artifact_id == FileArtifact.id)
        .where(RenderSnapshot.id == snapshot_id)
    ).one_or_none()
    if row is None:
        return None
    snapshot, artifact = row
    if snapshot.draft_id is not None:
        if resolve_accessible_draft(db, owner_id, snapshot.draft_id) is None:
            return None
        return snapshot, artifact
    return None


def read_snapshot_content(storage: Path | ObjectStore, artifact: FileArtifact | str) -> bytes:
    storage_key = artifact if isinstance(artifact, str) else artifact.storage_key
    try:
        return coerce_object_store(storage).get_bytes(storage_key)
    except FileNotFoundError as exc:
        raise RenderError("Rendered artifact is no longer available") from exc


def export_filename(template_name: str, purpose: str, format_name: str) -> str:
    suffix = ".docx" if format_name == "docx" else ".pdf"
    return output_filename(template_name, purpose, suffix)


def preview_draft(
    db: Session,
    owner_id: int,
    draft_id: int,
    request: PreviewRequest,
    settings: Settings,
) -> RenderSnapshotView | None:
    return render_draft(
        db,
        owner_id,
        draft_id,
        expected_version=request.expected_version,
        format_name="pdf",
        purpose="preview",
        settings=settings,
    )


def export_draft(
    db: Session,
    owner_id: int,
    draft_id: int,
    request: ExportRequest,
    settings: Settings,
) -> RenderSnapshotView | None:
    return render_draft(
        db,
        owner_id,
        draft_id,
        expected_version=request.expected_version,
        format_name=request.format,
        purpose=request.purpose,
        settings=settings,
    )


def render_draft(
    db: Session,
    owner_id: int,
    draft_id: int,
    *,
    expected_version: int,
    format_name: str,
    purpose: str,
    settings: Settings,
) -> RenderSnapshotView | None:
    store = get_object_store(settings)
    required_field_keys: frozenset[str] | None = None
    with db.begin():
        accessible = resolve_accessible_draft(db, owner_id, draft_id)
        if accessible is None:
            return None
        draft = accessible.draft
        template = accessible.template
        scope = accessible.scope
        if draft.version != expected_version:
            raise RenderConflictError("This Draft changed elsewhere. Reload before rendering.")
        fields = fields_for_template(db, template.id)
        if scope is not None and scope.is_scoped:
            editable_fields = [
                field for field in fields if field.id in scope.editable_field_ids
            ]
            validation = validate_draft(draft, editable_fields)
            required_field_keys = scope.editable_field_keys
            values = {
                key: str(value)
                for key, value in draft.field_values.items()
                if key in scope.visible_field_keys
            }
        else:
            validation = validate_draft(draft, fields)
            values = {key: str(value) for key, value in draft.field_values.items()}
        if purpose == "final_export" and not validation.gate.final_export_allowed:
            raise FinalExportBlockedError(validation)
        existing = existing_snapshot(db, draft.id, draft.version, format_name, purpose)
        canonical = (
            canonical_pdf_snapshot(db, draft.id, draft.version)
            if format_name == "pdf" and purpose != "draft_export"
            else None
        )
        source_artifact = db.get(FileArtifact, template.source_artifact_id)
        if source_artifact is None:
            raise RenderError("This Template has no renderable DOCX source artifact")
        generation = generation_from_template(template, source_artifact)
        if generation is None:
            raise RenderError("This Template has no reviewed field bindings")
        source_storage_key = source_artifact.storage_key
        template_name = template.name
        draft_version = draft.version

    requested_filename = export_filename(template_name, purpose, format_name)
    stale_artifact_ids: set[int] = set()
    if existing is not None:
        existing_snap, existing_art = existing
        if is_usable_cached_artifact(store, existing_art, format_name):
            return snapshot_view(existing_snap, existing_art, filename=requested_filename)
        stale_artifact_ids.add(existing_art.id)

    if canonical is not None:
        canon_snap, canon_art = canonical
        if canon_art.id not in stale_artifact_ids and is_usable_cached_artifact(
            store, canon_art, format_name
        ):
            if canon_snap.purpose == purpose:
                return snapshot_view(canon_snap, canon_art, filename=requested_filename)
            with db.begin():
                locked_check = resolve_accessible_draft(db, owner_id, draft_id, for_update=True)
                if locked_check is None:
                    return None
                if locked_check.draft.version != draft_version:
                    raise RenderConflictError(
                        "This Draft changed elsewhere. Reload before rendering."
                    )
                already = existing_snapshot(db, draft_id, draft_version, format_name, purpose)
                if already is not None and already[1].id not in stale_artifact_ids:
                    return snapshot_view(*already, filename=requested_filename)
                reference = RenderSnapshot(
                    draft_id=draft_id,
                    source_draft_version=draft_version,
                    format="pdf",
                    purpose=purpose,
                    artifact_id=canon_art.id,
                )
                db.add(reference)
                db.flush()
                return snapshot_view(reference, canon_art, filename=requested_filename)
        stale_artifact_ids.add(canon_art.id)

    try:
        source = load_source(store, source_storage_key)
    except TemplatePublishError as exc:
        raise RenderError(str(exc)) from exc

    try:
        docx = DocxFiller().fill(
            source,
            generation,
            FillRequest(values=values),
            allow_missing_required=purpose in {"draft_export", "preview"},
            required_field_keys=required_field_keys,
        )
        if purpose == "draft_export":
            docx = mark_as_draft(docx)
        content = (
            docx
            if format_name == "docx"
            else convert_to_pdf(
                docx, settings, lambda: require_draft_version(db, owner_id, draft_id, draft_version)
            )
        )
    except (DocxFillError, OSError, subprocess.SubprocessError) as exc:
        raise RenderError(str(exc)) from exc

    suffix = ".docx" if format_name == "docx" else ".pdf"
    filename = output_filename(template_name, purpose, suffix)
    artifact = write_artifact(
        store,
        content,
        filename=filename,
        mime_type=DOCX_MEDIA_TYPE if format_name == "docx" else PDF_MEDIA_TYPE,
        owner_id=owner_id,
    )
    cleanup_uploaded = False
    result: RenderSnapshotView | None = None
    try:
        with db.begin():
            # The row lock serializes concurrent persists so one version keeps one PDF.
            locked_accessible = resolve_accessible_draft(db, owner_id, draft_id, for_update=True)
            if locked_accessible is None:
                cleanup_uploaded = True
            elif locked_accessible.draft.version != draft_version:
                raise RenderConflictError(
                    "This Draft changed during rendering. Reload before rendering."
                )
            else:
                shared = (
                    reuse_canonical_pdf(
                        db,
                        draft_id,
                        draft_version,
                        purpose,
                        ignore_artifact_ids=stale_artifact_ids,
                        filename=requested_filename,
                    )
                    if format_name == "pdf" and purpose != "draft_export"
                    else None
                )
                if shared is not None:
                    cleanup_uploaded = True
                    result = shared
                else:
                    db.add(artifact)
                    db.flush()
                    snapshot = RenderSnapshot(
                        draft_id=draft_id,
                        source_draft_version=draft_version,
                        format=format_name,
                        purpose=purpose,
                        artifact_id=artifact.id,
                    )
                    db.add(snapshot)
                    db.flush()
                    result = snapshot_view(snapshot, artifact)
    except Exception:
        safe_delete_object(store, artifact.storage_key)
        raise
    if cleanup_uploaded:
        safe_delete_object(store, artifact.storage_key)
    return result


def require_draft_version(db: Session, owner_id: int, draft_id: int, version: int) -> None:
    """Raise unless the Draft is still at ``version``; uses its own short transaction."""
    with db.begin():
        accessible = resolve_accessible_draft(db, owner_id, draft_id)
        current = accessible.draft.version if accessible is not None else None
    if current != version:
        raise RenderConflictError("This Draft changed before rendering. Reload before rendering.")


def reuse_canonical_pdf(
    db: Session,
    draft_id: int,
    version: int,
    purpose: str,
    *,
    ignore_artifact_ids: set[int] | None = None,
    filename: str | None = None,
) -> RenderSnapshotView | None:
    """Point this purpose at a freshly committed preview/final PDF row, if any."""
    canonical = canonical_pdf_snapshot(db, draft_id, version)
    if canonical is None:
        return None
    snapshot, artifact = canonical
    if ignore_artifact_ids and artifact.id in ignore_artifact_ids:
        return None
    if snapshot.purpose == purpose:
        return snapshot_view(snapshot, artifact, filename=filename)
    reference = RenderSnapshot(
        draft_id=draft_id,
        source_draft_version=version,
        format="pdf",
        purpose=purpose,
        artifact_id=artifact.id,
    )
    db.add(reference)
    db.flush()
    return snapshot_view(reference, artifact, filename=filename)


def existing_snapshot(
    db: Session, draft_id: int, version: int, format_name: str, purpose: str
) -> tuple[RenderSnapshot, FileArtifact] | None:
    return db.execute(
        select(RenderSnapshot, FileArtifact)
        .join(FileArtifact, RenderSnapshot.artifact_id == FileArtifact.id)
        .where(
            RenderSnapshot.draft_id == draft_id,
            RenderSnapshot.source_draft_version == version,
            RenderSnapshot.format == format_name,
            RenderSnapshot.purpose == purpose,
        )
        .order_by(RenderSnapshot.id.desc())
    ).first()


def canonical_pdf_snapshot(
    db: Session, draft_id: int, version: int
) -> tuple[RenderSnapshot, FileArtifact] | None:
    """Return a non-draft PDF for preview/final-export byte parity."""
    return db.execute(
        select(RenderSnapshot, FileArtifact)
        .join(FileArtifact, RenderSnapshot.artifact_id == FileArtifact.id)
        .where(
            RenderSnapshot.draft_id == draft_id,
            RenderSnapshot.source_draft_version == version,
            RenderSnapshot.format == "pdf",
            RenderSnapshot.purpose.in_(("preview", "final_export")),
        )
        .order_by(RenderSnapshot.id.desc())
    ).first()


def write_artifact(
    storage: Path | ObjectStore,
    content: bytes,
    *,
    filename: str,
    mime_type: str,
    owner_id: int,
) -> FileArtifact:
    extension = Path(filename).suffix
    storage_key = f"render-snapshots/{uuid4()}{extension}"
    coerce_object_store(storage).put_bytes(storage_key, content, content_type=mime_type)
    return FileArtifact(
        storage_key=storage_key,
        original_filename=filename,
        mime_type=mime_type,
        byte_size=len(content),
        sha256=hashlib.sha256(content).hexdigest(),
        uploaded_by=owner_id,
    )


def output_filename(template_name: str, purpose: str, suffix: str) -> str:
    stem = Path(template_name).stem.strip() or "document"
    marker = {
        "draft_export": "-draft",
        "final_export": "-final",
        "preview": "-preview",
    }[purpose]
    return f"{stem}{marker}{suffix}"


def convert_to_pdf(
    docx: bytes, settings: Settings, still_wanted: Callable[[], None] | None = None
) -> bytes:
    """Convert under the DEC-003 concurrency cap and timeout.

    A configured render service is authoritative: there is no fallback to the host's
    LibreOffice, whose fonts and version could produce a different layout.
    """
    if not _conversion_slots.acquire(timeout=settings.render_timeout_seconds):
        raise RenderError("The PDF renderer is busy. Please try again.")
    try:
        if still_wanted is not None:
            still_wanted()  # the queue wait may have outlived the requested version
        render = _run_render_service if settings.render_service_url else _run_libreoffice
        pdf = render(docx, settings)
        if _is_blank_pdf(pdf):
            raise RenderError("The PDF renderer produced a blank document. Please try again.")
        return pdf
    finally:
        _conversion_slots.release()


_PDF_STREAM_RE = re.compile(rb"stream\r?\n(.*?)\r?\nendstream", re.S)
_PDF_VISIBLE_OP_RE = re.compile(
    rb"(?:^|[\s\])>])(?:Tj|TJ|Do|BI|f\*|B\*|b\*|[SsfFBb])(?:\s|$)|(?:^|\s)[\'\"](?:\s|$)"
)


def is_usable_cached_artifact(
    store: ObjectStore, artifact: FileArtifact, format_name: str
) -> bool:
    """Reject missing files and legacy blank PDFs saved before _is_blank_pdf existed."""
    if not store.exists(artifact.storage_key):
        return False
    if format_name != "pdf":
        return True
    try:
        return not _is_blank_pdf(store.get_bytes(artifact.storage_key))
    except FileNotFoundError:
        return False


def _is_blank_pdf(pdf: bytes) -> bool:
    if b"/Page" not in pdf or b"endobj" not in pdf:
        return False
    for raw in _PDF_STREAM_RE.findall(pdf):
        try:
            decoded = zlib.decompress(raw)
        except zlib.error:
            decoded = raw
        if decoded.lstrip().startswith((b"<?xpacket", b"<x:xmpmeta")):
            continue
        if _PDF_VISIBLE_OP_RE.search(decoded):
            return False
    return True


def _run_render_service(docx: bytes, settings: Settings) -> bytes:
    url = f"{settings.render_service_url.rstrip('/')}/forms/libreoffice/convert"
    try:
        # trust_env=False keeps document bytes away from any ambient HTTP proxy.
        with httpx.Client(timeout=settings.render_timeout_seconds, trust_env=False) as client:
            response = client.post(url, files={"files": ("document.docx", docx, DOCX_MEDIA_TYPE)})
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        raise RenderError("The PDF render service is unavailable. Please try again.") from exc
    if response.status_code != 200:
        raise RenderError(f"The PDF render service failed with status {response.status_code}")
    if not response.content.startswith(b"%PDF"):
        raise RenderError("The PDF render service did not produce a valid PDF artifact")
    return response.content


def _run_libreoffice(docx: bytes, settings: Settings) -> bytes:
    work_root = Path(settings.render_work_dir)
    work_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="docfill-render-", dir=work_root) as temporary:
        root = Path(temporary)
        source = root / "document.docx"
        output = root / "output"
        profile = root / "profile"
        home = root / "home"
        cache = root / "cache"
        config = root / "config"
        output.mkdir()
        home.mkdir()
        cache.mkdir()
        config.mkdir()
        source.write_bytes(docx)
        environment = {
            **os.environ,
            "HOME": str(home),
            "XDG_CACHE_HOME": str(cache),
            "XDG_CONFIG_HOME": str(config),
        }
        command = [
            settings.libreoffice_binary,
            f"-env:UserInstallation={profile.as_uri()}",
            "--headless",
            "--convert-to",
            "pdf:writer_pdf_Export",
            "--outdir",
            str(output),
            str(source),
        ]
        completed = subprocess.run(
            command,
            check=False,
            capture_output=True,
            text=True,
            timeout=settings.render_timeout_seconds,
            env=environment,
        )
        pdf = output / "document.pdf"
        if completed.returncode != 0 or not pdf.is_file():
            detail = (completed.stderr or completed.stdout).strip()[-1000:]
            raise RenderError(f"LibreOffice PDF rendering failed: {detail or 'no output artifact'}")
        content = pdf.read_bytes()
        if not content.startswith(b"%PDF"):
            raise RenderError("LibreOffice did not produce a valid PDF artifact")
        return content


def mark_as_draft(docx: bytes) -> bytes:
    try:
        with ZipFile(BytesIO(docx)) as archive:
            parts = {name: archive.read(name) for name in archive.namelist()}
        root = etree.fromstring(parts["word/document.xml"], SAFE_XML_PARSER)
        body = root.find("w:body", NS)
        if body is None:
            raise RenderError("DOCX has no document body")
        paragraph = etree.Element(f"{{{W}}}p")
        run = etree.SubElement(paragraph, f"{{{W}}}r")
        properties = etree.SubElement(run, f"{{{W}}}rPr")
        etree.SubElement(properties, f"{{{W}}}b")
        color = etree.SubElement(properties, f"{{{W}}}color")
        color.set(f"{{{W}}}val", "C00000")
        text = etree.SubElement(run, f"{{{W}}}t")
        text.text = "BẢN NHÁP"
        body.insert(0, paragraph)
        parts["word/document.xml"] = etree.tostring(
            root, xml_declaration=True, encoding="UTF-8", standalone=True
        )
        result = BytesIO()
        with ZipFile(result, "w", ZIP_DEFLATED) as archive:
            for name, payload in parts.items():
                archive.writestr(name, payload)
        return result.getvalue()
    except KeyError as exc:
        raise RenderError("DOCX is missing its document XML") from exc
