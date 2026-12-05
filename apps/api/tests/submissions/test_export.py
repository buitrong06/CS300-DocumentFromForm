"""Step 4 tests for `UC-A09 A4` Submission Preview & Export (Owner: TV3)."""

from __future__ import annotations

import hashlib
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from typing import Any
from zipfile import ZipFile

import pytest
from docx import Document
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.core.models import (
    DocumentDraft,
    DocumentTemplate,
    FileArtifact,
    RenderSnapshot,
)
from app.main import app
from app.modules.rendering import service as rendering_service
from app.modules.templates.schemas import CandidateStatus
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.store import DOCX_MEDIA_TYPE
from tests.fixtures.workspace_workflow import (
    WorkflowScenario,
    auth_headers,
    workflow_client,
    workflow_scenario,
    workflow_sessions,
)

__all__ = ["workflow_client", "workflow_scenario", "workflow_sessions"]

PROPOSAL_TEXT = "Trình lãnh đạo phê duyệt."
FROZEN_BUDGET = "10000000"
EDITED_BUDGET = "77777777"


class _StubPdfServer(ThreadingHTTPServer):
    request_count: int = 0
    pdf_bytes: bytes = b"%PDF-1.4\n%stub-rendered-submission\n"


class _StubPdfHandler(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        server = self.server
        assert isinstance(server, _StubPdfServer)
        length = int(self.headers.get("Content-Length", "0"))
        _ = self.rfile.read(length)
        server.request_count += 1
        self.send_response(200)
        self.end_headers()
        self.wfile.write(server.pdf_bytes)

    def log_message(self, format: str, *args: object) -> None:
        return


@pytest.fixture
def render_env(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Iterator[tuple[Path, _StubPdfServer]]:
    storage_dir = tmp_path / "storage"
    server = _StubPdfServer(("127.0.0.1", 0), _StubPdfHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def override_settings() -> Settings:
        return Settings(
            auth_dev_bypass=True,
            storage_local_dir=str(storage_dir),
            render_service_url=f"http://127.0.0.1:{server.server_port}/",
            render_timeout_seconds=5,
        )

    def forbid_local_libreoffice(docx: bytes, settings: Settings) -> bytes:
        raise AssertionError("Configured render_service_url must not fall back to LibreOffice")

    overrides: dict[Any, Any] = app.dependency_overrides
    monkeypatch.setitem(overrides, get_settings, override_settings)
    monkeypatch.setattr(rendering_service, "_run_libreoffice", forbid_local_libreoffice)
    try:
        yield storage_dir, server
    finally:
        server.shutdown()
        server.server_close()


def _attach_renderable_template_docx(
    sessions: sessionmaker[Session],
    scenario: WorkflowScenario,
    storage_dir: Path,
) -> None:
    doc = Document()
    doc.add_paragraph("Chương trình: {{ten_chuong_trinh}}")
    doc.add_paragraph("Kinh phí: {{kinh_phi_du_kien}}")
    doc.add_paragraph("Đề xuất: {{de_xuat_lanh_dao}}")
    buf = BytesIO()
    doc.save(buf)
    docx_bytes = buf.getvalue()

    storage_key = "template-sources/tv3-export-template.docx"
    dest = storage_dir / storage_key
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(docx_bytes)

    analyzed = DocxAnalyzer().analyze(docx_bytes, "to-trinh.docx")
    accepted = []
    for key in ("ten_chuong_trinh", "kinh_phi_du_kien", "de_xuat_lanh_dao"):
        matched = next((c for c in analyzed.candidates if key in c.label), None)
        assert matched is not None
        accepted.append(
            matched.model_copy(
                update={
                    "id": key,
                    "status": CandidateStatus.ACCEPTED,
                    "rules": matched.rules.model_copy(update={"required": True}),
                }
            )
        )
    generation = analyzed.model_copy(update={"candidates": accepted})

    with sessions.begin() as db:
        artifact = FileArtifact(
            storage_key=storage_key,
            original_filename="to-trinh.docx",
            mime_type=DOCX_MEDIA_TYPE,
            byte_size=len(docx_bytes),
            sha256=hashlib.sha256(docx_bytes).hexdigest(),
            uploaded_by=scenario.assigner.id,
        )
        db.add(artifact)
        db.flush()
        template = db.get(DocumentTemplate, scenario.template.id)
        assert template is not None
        template.source_type = "uploaded_docx"
        template.source_artifact_id = artifact.id
        template.extraction_state = generation.model_dump(mode="json")


def _assert_api_error(
    response: Response, status_code: int, code: str | None = None
) -> dict[str, Any]:
    assert response.status_code == status_code, response.text
    detail = response.json().get("detail")
    assert isinstance(detail, dict), response.text
    if code is not None:
        assert detail.get("code") == code, detail
    else:
        assert isinstance(detail.get("code"), str), detail
    return detail


def test_submission_docx_and_pdf_export_use_immutable_snapshot_and_set_headers(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
    render_env: tuple[Path, _StubPdfServer],
) -> None:
    """UC-A09 A4: exports reflect immutable Submission even after Draft edits, with XOR rows."""
    storage_dir, _ = render_env
    _attach_renderable_template_docx(workflow_sessions, workflow_scenario, storage_dir)

    with workflow_sessions.begin() as db:
        draft = db.get(DocumentDraft, workflow_scenario.parent_draft_a.id)
        assert draft is not None
        draft.field_values = {**draft.field_values, "de_xuat_lanh_dao": PROPOSAL_TEXT}

    sub_res = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(workflow_scenario.assignee_a),
        json={
            "assignment_id": workflow_scenario.parent_assignment_a.id,
            "expected_draft_version": workflow_scenario.parent_draft_a.version,
        },
    )
    assert sub_res.status_code == 201, sub_res.text
    submission_id = sub_res.json()["submission"]["id"]

    # Mutate live Draft after submission -> export must still render FROZEN_BUDGET
    with workflow_sessions.begin() as db:
        draft = db.get(DocumentDraft, workflow_scenario.parent_draft_a.id)
        assert draft is not None
        draft.field_values = {**draft.field_values, "kinh_phi_du_kien": EDITED_BUDGET}
        draft.version += 1

    docx_export = workflow_client.post(
        f"/api/submissions/{submission_id}/exports",
        headers=auth_headers(workflow_scenario.assigner),
        json={"format": "docx"},
    )
    assert docx_export.status_code == 200, docx_export.text
    assert docx_export.headers.get("Content-Disposition")
    assert docx_export.headers.get("X-Render-Snapshot-Id")
    assert docx_export.headers.get("X-Artifact-SHA256")
    with ZipFile(BytesIO(docx_export.content)) as archive:
        xml = archive.read("word/document.xml").decode("utf-8")
    assert FROZEN_BUDGET in xml
    assert EDITED_BUDGET not in xml
    assert "BẢN NHÁP" not in xml

    pdf_export = workflow_client.post(
        f"/api/submissions/{submission_id}/exports",
        headers=auth_headers(workflow_scenario.assigner),
        json={"format": "pdf"},
    )
    assert pdf_export.status_code == 200, pdf_export.text
    assert pdf_export.content.startswith(b"%PDF")
    assert pdf_export.headers.get("Content-Disposition")
    assert pdf_export.headers.get("X-Render-Snapshot-Id")
    assert pdf_export.headers.get("X-Artifact-SHA256")

    with workflow_sessions() as db:
        snapshots = list(
            db.scalars(
                select(RenderSnapshot).where(RenderSnapshot.submission_id == submission_id)
            )
        )
        assert len(snapshots) == 2
        assert all(
            s.draft_id is None
            and s.source_draft_version is None
            and s.submission_id == submission_id
            for s in snapshots
        )


def test_submission_preview_and_pdf_export_share_artifact_and_enforce_content_auth(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
    render_env: tuple[Path, _StubPdfServer],
) -> None:
    """Preview & final PDF export share one artifact; /content allows Assigner & Assignee only."""
    storage_dir, pdf_server = render_env
    _attach_renderable_template_docx(workflow_sessions, workflow_scenario, storage_dir)

    submission_id = workflow_scenario.sub_approved.id

    # Both Subtask Assignee and Subtask Assigner (`assignee_a`) can generate & download preview
    preview_res = workflow_client.post(
        f"/api/submissions/{submission_id}/renders/preview",
        headers=auth_headers(workflow_scenario.subtask_assignee),
        json={},
    )
    assert preview_res.status_code == 200, preview_res.text
    preview_body = preview_res.json()
    assert preview_body["submission_id"] == submission_id
    assert preview_body["format"] == "pdf"
    assert preview_body["purpose"] == "preview"
    assert pdf_server.request_count == 1

    for allowed_actor in (workflow_scenario.assignee_a, workflow_scenario.subtask_assignee):
        content_res = workflow_client.get(
            preview_body["content_url"],
            headers=auth_headers(allowed_actor),
        )
        assert content_res.status_code == 200, content_res.text
        assert content_res.content.startswith(b"%PDF")

    for forbidden_actor in (
        workflow_scenario.assigner,
        workflow_scenario.admin,
        workflow_scenario.assignee_b,
        workflow_scenario.outsider,
    ):
        hidden_res = workflow_client.get(
            preview_body["content_url"],
            headers=auth_headers(forbidden_actor),
        )
        _assert_api_error(hidden_res, 404, "RENDER_SNAPSHOT_NOT_FOUND")

    # Assigner (`assignee_a`) exports PDF -> reuses canonical PDF artifact (no 2nd Gotenberg call!)
    pdf_export = workflow_client.post(
        f"/api/submissions/{submission_id}/exports",
        headers=auth_headers(workflow_scenario.assignee_a),
        json={"format": "pdf"},
    )
    assert pdf_export.status_code == 200, pdf_export.text
    assert pdf_server.request_count == 1
    assert pdf_export.content == pdf_server.pdf_bytes


def test_submission_export_authorization_subtask_scope_and_unrenderable_template(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
    render_env: tuple[Path, _StubPdfServer],
) -> None:
    """Assignee gets 403 on export; non-participants get 404; missing source_artifact -> 422."""
    storage_dir, _ = render_env
    submission_id = workflow_scenario.sub_approved.id

    # Unrenderable template (`source_artifact_id is None` on default fixture) -> 422 RENDER_FAILED
    _assert_api_error(
        workflow_client.post(
            f"/api/submissions/{submission_id}/renders/preview",
            headers=auth_headers(workflow_scenario.assignee_a),
            json={},
        ),
        422,
        "RENDER_FAILED",
    )

    _attach_renderable_template_docx(workflow_sessions, workflow_scenario, storage_dir)

    # Assignee attempting to export Submission -> 403 FORBIDDEN
    _assert_api_error(
        workflow_client.post(
            f"/api/submissions/{submission_id}/exports",
            headers=auth_headers(workflow_scenario.subtask_assignee),
            json={"format": "docx"},
        ),
        403,
        "FORBIDDEN",
    )

    # Non-participants -> 404 SUBMISSION_NOT_FOUND on both preview and export
    for actor in (
        workflow_scenario.assigner,
        workflow_scenario.admin,
        workflow_scenario.assignee_b,
        workflow_scenario.outsider,
    ):
        _assert_api_error(
            workflow_client.post(
                f"/api/submissions/{submission_id}/renders/preview",
                headers=auth_headers(actor),
                json={},
            ),
            404,
            "SUBMISSION_NOT_FOUND",
        )
        _assert_api_error(
            workflow_client.post(
                f"/api/submissions/{submission_id}/exports",
                headers=auth_headers(actor),
                json={"format": "docx"},
            ),
            404,
            "SUBMISSION_NOT_FOUND",
        )

    # Subtask Assigner (`assignee_a`) exports DOCX on Subtask submission whose snapshot has ONLY
    # `kinh_phi_du_kien` while required `ten_chuong_trinh` & `de_xuat_lanh_dao` are omitted
    subtask_docx = workflow_client.post(
        f"/api/submissions/{submission_id}/exports",
        headers=auth_headers(workflow_scenario.assignee_a),
        json={"format": "docx"},
    )
    assert subtask_docx.status_code == 200, subtask_docx.text
    with ZipFile(BytesIO(subtask_docx.content)) as archive:
        xml = archive.read("word/document.xml").decode("utf-8")
    assert "15000000" in xml
