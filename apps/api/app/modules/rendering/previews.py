"""First-page PNG previews for the Library screen.

A preview is the first page of a document rendered by the same pipeline as the
export PDF, so it is an honest picture of what the user will get. Each preview is
cached in object storage under a fingerprint of the inputs that shape it (reviewed
fields, source file, draft version); a changed document simply gets a new key.
"""

from __future__ import annotations

import logging
import subprocess
import tempfile
import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from app.core.config import Settings
from app.core.models import DocumentDraft, DocumentTemplate, FileArtifact
from app.modules.rendering.service import RenderError, convert_to_pdf
from app.modules.templates.lifecycle import generation_from_template, load_source
from app.modules.templates.schemas import FillRequest, FormGeneration
from app.modules.templates.services.docx_filler import DocxFiller, DocxFillError
from app.shared.storage import ObjectNotFoundError, ObjectStore, safe_delete_object

PNG_MEDIA_TYPE = "image/png"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
DEFAULT_PREVIEW_IMAGE_WIDTH = 640

logger = logging.getLogger(__name__)

_key_locks: dict[str, threading.Lock] = {}
_key_locks_guard = threading.Lock()


class PreviewRenderError(RuntimeError):
    """The preview could not be produced (the UI shows a placeholder page instead)."""


@dataclass(frozen=True)
class PreviewImage:
    content: bytes
    etag: str


def stored_preview(store: ObjectStore, key: str) -> bytes | None:
    """Return the cached PNG for ``key``, or None when it has not been rendered yet."""
    try:
        payload = store.get_bytes(key)
    except ObjectNotFoundError:
        return None
    if not payload.startswith(PNG_SIGNATURE):
        safe_delete_object(store, key)
        return None
    return payload


def _field_revision(template: DocumentTemplate) -> int:
    """The field-review revision moves on every saved review of the template's fields."""
    if isinstance(template.extraction_state, dict):
        raw_revision = template.extraction_state.get("revision")
        if isinstance(raw_revision, int):
            return raw_revision
    return 0


def template_preview_key(template: DocumentTemplate, artifact: FileArtifact) -> str:
    """Fingerprint of everything that can change a template's first page."""
    return (
        f"template-previews/{template.id}/"
        f"v{template.id}-r{_field_revision(template)}-{artifact.sha256[:16]}.png"
    )


def draft_preview_key(draft: DocumentDraft, template: DocumentTemplate) -> str:
    """The draft version is the CAS token, so every save produces a new key."""
    return (
        f"draft-previews/{draft.id}/"
        f"v{draft.id}-d{draft.version}-r{_field_revision(template)}.png"
    )


def template_preview(
    store: ObjectStore,
    template: DocumentTemplate,
    artifact: FileArtifact,
    settings: Settings,
    *,
    refresh: bool = False,
) -> PreviewImage:
    """Return the cached first-page PNG of a template's source DOCX, rendering it on miss."""
    key = template_preview_key(template, artifact)
    if not refresh:
        cached = stored_preview(store, key)
        if cached is not None:
            return PreviewImage(content=cached, etag=artifact.sha256[:16])

    def make() -> bytes:
        try:
            source = load_source(store, artifact.storage_key)
        except Exception as exc:  # ObjectNotFoundError or storage failure
            raise PreviewRenderError("The template source DOCX is no longer available") from exc
        return render_first_page_png(source, settings)

    content = cached_or_render(store, key, make, refresh=refresh)
    return PreviewImage(content=content, etag=artifact.sha256[:16])


def draft_preview(
    store: ObjectStore,
    draft: DocumentDraft,
    template: DocumentTemplate,
    artifact: FileArtifact,
    settings: Settings,
    *,
    refresh: bool = False,
) -> PreviewImage:
    """Return the cached first-page PNG of a draft filled with its current values."""
    key = draft_preview_key(draft, template)
    if not refresh:
        cached = stored_preview(store, key)
        if cached is not None:
            return PreviewImage(content=cached, etag=f"v{draft.version}")

    values = {
        str(field_key): str(value) for field_key, value in dict(draft.field_values).items()
    }

    def make() -> bytes:
        try:
            source = load_source(store, artifact.storage_key)
        except Exception as exc:
            raise PreviewRenderError("The template source DOCX is no longer available") from exc
        generation = generation_from_template(template, artifact)
        if generation is not None:
            try:
                source = fill_for_preview(source, generation, values)
            except DocxFillError:
                # No reviewed bindings yet: the blank template is still a useful preview.
                logger.info("Falling back to the blank template preview for Draft %s", draft.id)
        return render_first_page_png(source, settings)

    content = cached_or_render(store, key, make, refresh=refresh)
    return PreviewImage(content=content, etag=f"v{draft.version}")


def fill_for_preview(
    source: bytes, generation: FormGeneration, values: dict[str, str]
) -> bytes:
    """Fill a template copy for a preview: missing required fields are allowed."""
    return DocxFiller().fill(
        source,
        generation,
        FillRequest(values=values),
        allow_missing_required=True,
    )


def cached_or_render(
    store: ObjectStore,
    key: str,
    make: Callable[[], bytes],
    *,
    refresh: bool = False,
) -> bytes:
    """Return the cached object for ``key``, or call ``make()`` once and store the result.

    The lock is held across ``make()`` (a DOCX fill, a LibreOffice conversion and a
    rasterise), so a concurrent request for the same key waits for the in-flight
    render and then re-checks the cache: one fill produces one PNG. A request for
    a *different* key still proceeds.
    """
    cached = None if refresh else stored_preview(store, key)
    if cached is not None:
        return cached
    with _key_lock(key):
        if not refresh:
            cached = stored_preview(store, key)
            if cached is not None:
                return cached
        content = make()
        store.put_bytes(key, content, content_type=PNG_MEDIA_TYPE)
        return content


def _key_lock(key: str) -> threading.Lock:
    """One in-process lock per cache key so concurrent first requests share one render."""
    with _key_locks_guard:
        return _key_locks.setdefault(key, threading.Lock())


def render_first_page_png(docx: bytes, settings: Settings) -> bytes:
    """Convert DOCX -> PDF with the DEC-003/DEC-022 pipeline, then rasterise page 1."""
    try:
        pdf = convert_to_pdf(docx, settings)
    except RenderError as exc:
        raise PreviewRenderError(str(exc)) from exc
    return pdf_first_page_png(pdf, settings)


def pdf_first_page_png(pdf: bytes, settings: Settings) -> bytes:
    """Rasterise the first page of ``pdf`` to PNG via ``pdftoppm`` (poppler-utils)."""
    binary = settings.preview_pdftoppm_binary or "pdftoppm"
    width = settings.preview_image_width or DEFAULT_PREVIEW_IMAGE_WIDTH
    work_root = Path(settings.render_work_dir)
    try:
        work_root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="docfill-preview-", dir=work_root) as temporary:
            root = Path(temporary)
            source = root / "document.pdf"
            source.write_bytes(pdf)
            destination = root / "page"
            completed = subprocess.run(
                [
                    binary,
                    "-f",
                    "1",
                    "-l",
                    "1",
                    "-scale-to",
                    str(width),
                    "-png",
                    "-singlefile",
                    str(source),
                    str(destination),
                ],
                check=False,
                capture_output=True,
                text=True,
                timeout=settings.render_timeout_seconds,
            )
            png = destination.with_suffix(".png")
            if completed.returncode != 0 or not png.is_file():
                detail = (completed.stderr or completed.stdout).strip()[-500:]
                raise PreviewRenderError(
                    f"Could not rasterise the document preview: {detail or 'no output artifact'}"
                )
            content = png.read_bytes()
    except (OSError, subprocess.SubprocessError) as exc:
        raise PreviewRenderError(f"Could not rasterise the document preview: {exc}") from exc
    if not content.startswith(PNG_SIGNATURE):
        raise PreviewRenderError("The preview rasteriser did not produce a valid PNG")
    return content

