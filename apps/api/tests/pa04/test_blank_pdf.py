"""Blank PDFs from the renderer are rejected and never reused (issue #27)."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

import httpx
import pytest

from app.core.config import Settings
from app.core.models import FileArtifact
from app.modules.rendering import service as rendering_service
from app.modules.rendering import submission_service
from app.modules.rendering.pdf_check import pdf_is_blank
from app.modules.rendering.schemas import ExportRequest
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


def test_cached_pdf_draft_export_reads_storage_and_db_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from fastapi.testclient import TestClient

    from app.contracts.validation import GateDecision, ValidationResult
    from app.core.config import get_settings
    from app.core.db import get_db
    from app.main import app
    from app.modules.auth.dependencies import get_current_user_id

    store = LocalObjectStore(tmp_path)
    store.put_bytes("render-snapshots/cached.pdf", TEXT_PDF, content_type=PDF_MEDIA_TYPE)
    read_calls = 0
    original_get_bytes = store.get_bytes

    def counting_get_bytes(key: str) -> bytes:
        nonlocal read_calls
        read_calls += 1
        return original_get_bytes(key)

    monkeypatch.setattr(store, "get_bytes", counting_get_bytes)

    snap = SimpleNamespace(
        id=10,
        draft_id=5,
        source_draft_version=2,
        format="pdf",
        purpose="final_export",
        rendered_at=datetime.now(UTC),
    )
    art = SimpleNamespace(
        id=20,
        storage_key="render-snapshots/cached.pdf",
        original_filename="Mau-final.pdf",
        mime_type=PDF_MEDIA_TYPE,
        sha256="b" * 64,
    )
    accessible = SimpleNamespace(
        draft=SimpleNamespace(id=5, version=2, field_values={}),
        template=SimpleNamespace(
            id=3, name="Mau", source_artifact_id=1, slug="mau", created_at=datetime.now(UTC)
        ),
        scope=None,
    )
    validation = ValidationResult(
        draft_id=5,
        draft_version=2,
        checked_field_keys=[],
        findings=[],
        gate=GateDecision(
            final_export_allowed=True, submit_allowed=True, blocking_codes=[], warning_codes=[]
        ),
    )

    class CountingDb:
        begin_calls = 0

        @contextmanager
        def begin(self) -> Any:
            self.begin_calls += 1
            yield

        def get(self, *_a: Any, **_k: Any) -> Any:
            return SimpleNamespace(
                id=1, storage_key="src.docx", original_filename="Mau.docx", sha256="a" * 64
            )

    db = CountingDb()
    monkeypatch.setattr(rendering_service, "get_object_store", lambda _s: store)
    monkeypatch.setattr(rendering_service, "resolve_accessible_draft", lambda *_a, **_k: accessible)
    monkeypatch.setattr(rendering_service, "fields_for_template", lambda *_a, **_k: [])
    monkeypatch.setattr(rendering_service, "validate_draft", lambda *_a, **_k: validation)
    monkeypatch.setattr(rendering_service, "existing_snapshot", lambda *_a, **_k: (snap, art))
    monkeypatch.setattr(rendering_service, "canonical_pdf_snapshot", lambda *_a, **_k: None)
    monkeypatch.setattr(rendering_service, "generation_from_template", lambda *_a, **_k: object())

    overrides: dict[Any, Any] = app.dependency_overrides
    monkeypatch.setitem(overrides, get_db, lambda: db)
    monkeypatch.setitem(overrides, get_current_user_id, lambda: 1)
    monkeypatch.setitem(overrides, get_settings, lambda: Settings(storage_local_dir=str(tmp_path)))
    try:
        with TestClient(app) as http:
            resp = http.post(
                "/api/drafts/5/exports",
                json={"expected_version": 2, "format": "pdf", "purpose": "final_export"},
            )
        assert resp.status_code == 200
        assert resp.content == TEXT_PDF
        assert read_calls == 1
        assert db.begin_calls == 1
    finally:
        app.dependency_overrides.clear()

    # Keep direct ExportRequest import exercised while confirming export_draft keeps prefetched.
    buf: list[bytes] = []
    view = rendering_service.export_draft(
        cast(Any, db),
        owner_id=1,
        draft_id=5,
        request=ExportRequest(expected_version=2, format="pdf", purpose="final_export"),
        settings=Settings(storage_local_dir=str(tmp_path)),
        prefetched=buf,
    )
    assert view is not None
    assert buf == [TEXT_PDF]


def test_cached_pdf_submission_export_reads_storage_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = LocalObjectStore(tmp_path)
    store.put_bytes("render-snapshots/sub.pdf", TEXT_PDF, content_type=PDF_MEDIA_TYPE)
    read_calls = 0
    original_get_bytes = store.get_bytes

    def counting_get_bytes(key: str) -> bytes:
        nonlocal read_calls
        read_calls += 1
        return original_get_bytes(key)

    monkeypatch.setattr(store, "get_bytes", counting_get_bytes)

    snap = SimpleNamespace(id=31, format="pdf", purpose="final_export")
    art = SimpleNamespace(
        id=41,
        storage_key="render-snapshots/sub.pdf",
        original_filename="Sub-final.pdf",
        mime_type=PDF_MEDIA_TYPE,
        sha256="c" * 64,
    )

    class FakeDb:
        @contextmanager
        def begin(self) -> Any:
            yield

        def get(self, model: Any, *_a: Any, **_k: Any) -> Any:
            name = getattr(model, "__name__", "")
            if name == "DocumentTemplate":
                return SimpleNamespace(id=3, name="Sub", source_artifact_id=1)
            return SimpleNamespace(
                id=1, storage_key="src.docx", original_filename="Sub.docx", sha256="a" * 64
            )

    gen = SimpleNamespace(candidates=[])
    monkeypatch.setattr(submission_service, "get_object_store", lambda _s: store)
    monkeypatch.setattr(
        submission_service,
        "_verify_submission_render_access",
        lambda *_a, **_k: (SimpleNamespace(id=9, template_id=3, field_values_snapshot={}), None),
    )
    monkeypatch.setattr(
        submission_service, "_existing_submission_snapshot", lambda *_a, **_k: (snap, art)
    )
    monkeypatch.setattr(submission_service, "_canonical_submission_pdf", lambda *_a, **_k: None)
    monkeypatch.setattr(submission_service, "generation_from_template", lambda *_a, **_k: gen)

    downloaded = submission_service.export_submission_file(
        cast(Any, FakeDb()),
        user_id=1,
        submission_id=9,
        format_name="pdf",
        settings=Settings(storage_local_dir=str(tmp_path)),
    )
    assert downloaded.content == TEXT_PDF
    assert read_calls == 1
