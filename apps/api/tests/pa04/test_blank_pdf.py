"""Blank PDFs from the renderer are rejected and never reused (issue #27)."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest

from app.core.config import Settings
from app.core.models import FileArtifact
from app.modules.rendering import service as rendering_service
from app.modules.rendering.pdf_check import pdf_is_blank
from app.modules.rendering.service import PDF_MEDIA_TYPE, RenderError, artifact_is_usable
from app.shared.storage import LocalObjectStore

BLANK_PDF = (
    b"%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"
    b"3 0 obj\n<< /Length 42 >>\nstream\n0.1 w\nq 0 0.028 611.972 791.972 re\nW* n\nQ \n"
    b"endstream\nendobj\n%%EOF\n"
)
TEXT_PDF = BLANK_PDF.replace(b"W* n\nQ ", b"W* n\nBT /F1 11 Tf (x) Tj ET\nQ ")


def test_detects_blank_and_painted_pdfs() -> None:
    assert pdf_is_blank(BLANK_PDF)
    assert not pdf_is_blank(TEXT_PDF)
    assert not pdf_is_blank(b"%PDF-from-service")  # truncated or stub: not judged
    assert not pdf_is_blank(b"<html>")


def test_render_service_blank_pdf_is_a_render_error(monkeypatch: pytest.MonkeyPatch) -> None:
    class Response:
        status_code = 200
        content = BLANK_PDF

    class Client:
        def __init__(self, **_: object) -> None: ...
        def __enter__(self) -> Client:
            return self

        def __exit__(self, *_: object) -> None: ...
        def post(self, *_: object, **__: object) -> Response:
            return Response()

    monkeypatch.setattr(httpx, "Client", Client)
    with pytest.raises(RenderError, match="blank"):
        rendering_service._run_render_service(b"PK", Settings(render_service_url="http://r:3000"))


def test_cached_blank_artifact_is_not_reusable(tmp_path: Path) -> None:
    store = LocalObjectStore(tmp_path)
    store.put_bytes("a.pdf", BLANK_PDF, content_type=PDF_MEDIA_TYPE)
    store.put_bytes("b.pdf", TEXT_PDF, content_type=PDF_MEDIA_TYPE)

    def artifact(key: str) -> FileArtifact:
        return FileArtifact(storage_key=key, mime_type=PDF_MEDIA_TYPE)

    assert not artifact_is_usable(store, artifact("a.pdf"))
    assert artifact_is_usable(store, artifact("b.pdf"))
    assert not artifact_is_usable(store, artifact("missing.pdf"))
