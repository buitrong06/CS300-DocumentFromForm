from __future__ import annotations

from typing import Any, cast

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.modules.rendering import service as rendering_service
from app.modules.templates.schemas import CandidateStatus
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.store import DOCX_MEDIA_TYPE


def test_export_document_returns_422_when_snapshot_artifact_is_missing(
    tmp_path: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import nullcontext
    from datetime import UTC, datetime
    from types import SimpleNamespace

    from app.core.db import get_db
    from app.main import app
    from app.modules.auth.dependencies import get_current_user_id
    from app.modules.rendering import router as rendering_router
    from app.modules.rendering.schemas import RenderSnapshotView

    class FakeDb:
        def begin(self) -> Any:
            return nullcontext()

    view = RenderSnapshotView(
        id=99,
        draft_id=1,
        source_draft_version=1,
        format="pdf",
        purpose="final_export",
        artifact_id=10,
        sha256="0" * 64,
        filename="out.pdf",
        rendered_at=datetime.now(UTC),
        content_url="/api/render-snapshots/99/content",
    )
    artifact = SimpleNamespace(
        storage_key="render-snapshots/missing.pdf",
        mime_type="application/pdf",
        sha256="0" * 64,
    )

    monkeypatch.setattr(rendering_router, "export_draft", lambda *_args, **_kwargs: view)
    monkeypatch.setattr(
        rendering_router,
        "get_owned_snapshot",
        lambda *_args, **_kwargs: (SimpleNamespace(), artifact),
    )
    overrides: dict[Any, Any] = app.dependency_overrides
    monkeypatch.setitem(overrides, get_db, lambda: FakeDb())
    monkeypatch.setitem(overrides, get_current_user_id, lambda: 1)
    monkeypatch.setitem(
        overrides,
        get_settings,
        lambda: Settings(storage_local_dir=str(tmp_path)),
    )

    with TestClient(app) as http:
        resp = http.post(
            "/api/drafts/1/exports",
            json={"expected_version": 1, "format": "pdf", "purpose": "final_export"},
        )
    assert resp.status_code == 422



def test_export_draft_avoids_redundant_transaction_when_returning_snapshot(
    tmp_path: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import contextmanager
    from datetime import UTC, datetime
    from types import SimpleNamespace

    from app.contracts.validation import GateDecision, ValidationResult
    from app.modules.rendering.schemas import ExportRequest
    from app.modules.rendering.service import export_draft
    from app.shared.storage import LocalObjectStore

    class CountingDb:
        def __init__(self) -> None:
            self.begin_calls = 0

        @contextmanager
        def begin(self) -> Any:
            self.begin_calls += 1
            yield

        def get(self, *_args: Any, **_kwargs: Any) -> Any:
            return SimpleNamespace(
                id=1,
                storage_key="template-sources/src.docx",
                original_filename="Mau.docx",
                sha256="a" * 64,
            )

    store = LocalObjectStore(tmp_path)
    store.put_bytes(
        "render-snapshots/canon.pdf", b"%PDF-cached", content_type="application/pdf"
    )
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
        storage_key="render-snapshots/canon.pdf",
        original_filename="Mau-preview.pdf",
        mime_type="application/pdf",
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

    monkeypatch.setattr(rendering_service, "get_object_store", lambda _s: store)
    monkeypatch.setattr(rendering_service, "resolve_accessible_draft", lambda *_a, **_k: accessible)
    monkeypatch.setattr(rendering_service, "fields_for_template", lambda *_a, **_k: [])
    monkeypatch.setattr(rendering_service, "validate_draft", lambda *_a, **_k: validation)
    monkeypatch.setattr(rendering_service, "existing_snapshot", lambda *_a, **_k: (snap, art))
    monkeypatch.setattr(rendering_service, "canonical_pdf_snapshot", lambda *_a, **_k: None)
    monkeypatch.setattr(rendering_service, "generation_from_template", lambda *_a, **_k: object())

    db = CountingDb()
    view = export_draft(
        cast(Any, db),
        owner_id=1,
        draft_id=5,
        request=ExportRequest(expected_version=2, format="pdf", purpose="final_export"),
        settings=Settings(storage_local_dir=str(tmp_path)),
    )

    assert view is not None
    assert view.filename == "Mau-final.pdf"
    assert db.begin_calls == 1



def test_render_draft_ignores_cached_blank_pdf_and_rerenders(
    tmp_path: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    import zlib
    from contextlib import contextmanager
    from datetime import UTC, datetime
    from types import SimpleNamespace

    from app.contracts.validation import GateDecision, ValidationResult
    from app.modules.rendering.schemas import PreviewRequest
    from app.modules.rendering.service import PDF_MEDIA_TYPE, RenderError, preview_draft
    from app.shared.storage import LocalObjectStore
    from tests.fixtures.docx import docx_with_body

    source_docx = docx_with_body("<w:p><w:r><w:t>{{f}}</w:t></w:r></w:p>")
    gen = DocxAnalyzer().analyze(source_docx, "Mau.docx")
    gen.candidates[0] = gen.candidates[0].model_copy(update={"status": CandidateStatus.ACCEPTED})
    field_key = gen.candidates[0].id

    compressed = zlib.compress(b"0.1 w\nq 0 0.028 595.276 841.861 re\nW* n\nQ ")
    blank_pdf = (
        b"%PDF-1.4\n1 0 obj\n<</Type/Page/Contents 2 0 R>>\nendobj\n"
        b"2 0 obj\n<</Length "
        + str(len(compressed)).encode()
        + b"/Filter/FlateDecode>>\nstream\n"
        + compressed
        + b"\nendstream\nendobj\n%%EOF"
    )
    store = LocalObjectStore(tmp_path)
    store.put_bytes("render-snapshots/old-blank.pdf", blank_pdf, content_type=PDF_MEDIA_TYPE)
    store.put_bytes(
        "template-sources/src.docx",
        docx_with_body("<w:p><w:r><w:t>{{f}}</w:t></w:r></w:p>"),
        content_type=DOCX_MEDIA_TYPE,
    )

    old_snap = SimpleNamespace(
        id=10,
        draft_id=5,
        source_draft_version=2,
        format="pdf",
        purpose="preview",
        rendered_at=datetime.now(UTC),
    )
    old_art = SimpleNamespace(
        id=20,
        storage_key="render-snapshots/old-blank.pdf",
        original_filename="Mau-preview.pdf",
        mime_type="application/pdf",
        sha256="b" * 64,
    )
    accessible = SimpleNamespace(
        draft=SimpleNamespace(id=5, version=2, field_values={field_key: "abc"}),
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

    class FakeDb:
        @contextmanager
        def begin(self) -> Any:
            yield

        def get(self, *_args: Any, **_kwargs: Any) -> Any:
            return SimpleNamespace(
                id=1,
                storage_key="template-sources/src.docx",
                original_filename="Mau.docx",
                sha256="a" * 64,
            )

    monkeypatch.setattr(rendering_service, "get_object_store", lambda _s: store)
    monkeypatch.setattr(rendering_service, "resolve_accessible_draft", lambda *_a, **_k: accessible)
    monkeypatch.setattr(rendering_service, "fields_for_template", lambda *_a, **_k: [])
    monkeypatch.setattr(rendering_service, "validate_draft", lambda *_a, **_k: validation)
    monkeypatch.setattr(
        rendering_service, "existing_snapshot", lambda *_a, **_k: (old_snap, old_art)
    )
    monkeypatch.setattr(rendering_service, "canonical_pdf_snapshot", lambda *_a, **_k: None)
    monkeypatch.setattr(rendering_service, "generation_from_template", lambda *_a, **_k: gen)

    called_convert = False

    def fail_if_converted(*_args: Any, **_kwargs: Any) -> bytes:
        nonlocal called_convert
        called_convert = True
        raise RenderError("re-render triggered")

    monkeypatch.setattr(rendering_service, "convert_to_pdf", fail_if_converted)

    with pytest.raises(RenderError, match="re-render triggered"):
        preview_draft(
            cast(Any, FakeDb()),
            owner_id=1,
            draft_id=5,
            request=PreviewRequest(expected_version=2),
            settings=Settings(storage_local_dir=str(tmp_path)),
        )
    assert called_convert is True

