from __future__ import annotations

import shutil
from io import BytesIO
from typing import Any
from urllib.parse import quote
from uuid import uuid4

import pytest
from docx import Document
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.main import app
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.schemas import CurrentUser
from app.modules.rendering import previews
from app.modules.templates.schemas import CandidateStatus
from app.modules.templates.store import DOCX_MEDIA_TYPE

P = pytest.mark.skipif(
    shutil.which("pdftoppm") is None, reason="poppler-utils (pdftoppm) is required for previews"
)


def docx_with_marker() -> bytes:
    document = Document()
    document.add_paragraph("Họ tên: {{ho_ten}}")
    stream = BytesIO()
    document.save(stream)
    return stream.getvalue()


def upload_template(client: TestClient, name: str = "preview.docx") -> dict[str, Any]:
    created = client.post(
        "/api/templates/uploaded-docx",
        content=docx_with_marker(),
        headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote(name)},
    )
    assert created.status_code == 201, created.text
    return dict(created.json())


def accept_first_candidate(client: TestClient, template: dict[str, Any]) -> dict[str, Any]:
    candidate = dict(template["review"]["candidates"][0])
    candidate["status"] = CandidateStatus.ACCEPTED
    candidate["rules"] = {**candidate["rules"], "required": True}
    reviewed = client.put(
        f"/api/templates/{template['id']}/field-review",
        json={"revision": template["review"]["revision"], "candidates": [candidate]},
    )
    assert reviewed.status_code == 200, reviewed.text
    return dict(reviewed.json())


def published_template_with_draft(client: TestClient) -> tuple[dict[str, Any], dict[str, Any], str]:
    template = upload_template(client)
    reviewed = accept_first_candidate(client, template)
    published = client.post(f"/api/templates/{template['id']}/publish")
    assert published.status_code == 200, published.text
    editor = client.post(f"/api/templates/{template['id']}/drafts", json={"title": "Đơn tháng 12"})
    assert editor.status_code == 201, editor.text
    field_key = next(
        candidate["id"]
        for candidate in reviewed["review"]["candidates"]
        if candidate["status"] == "accepted"
    )
    return template, dict(editor.json()["draft"]), field_key


@P
def test_template_preview_is_a_cached_png(client: TestClient) -> None:
    template = upload_template(client)

    response = client.get(f"/api/templates/{template['id']}/preview")

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "image/png"
    assert response.content.startswith(previews.PNG_SIGNATURE)
    assert response.headers["cache-control"].startswith("private, max-age=0")
    assert response.headers["etag"].startswith('"')


@P
def test_template_preview_renders_once_and_reuses_the_cached_png(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    template = upload_template(client)
    rendered: list[int] = []
    original = previews.render_first_page_png

    def counting(docx: bytes, settings: Settings) -> bytes:
        rendered.append(len(docx))
        return original(docx, settings)

    monkeypatch.setattr(previews, "render_first_page_png", counting)

    first = client.get(f"/api/templates/{template['id']}/preview")
    second = client.get(f"/api/templates/{template['id']}/preview")
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert second.content == first.content
    assert len(rendered) == 1  # the second request was served from object storage

    refreshed = client.get(f"/api/templates/{template['id']}/preview?refresh=1")
    assert refreshed.status_code == 200
    assert len(rendered) == 2  # refresh bypasses the cache


@P
def test_template_preview_key_moves_after_a_field_review(
    client: TestClient, postgres_sessions: sessionmaker[Session]
) -> None:
    from app.core.models import DocumentTemplate, FileArtifact

    template = upload_template(client)
    with postgres_sessions() as db:
        stored = db.get(DocumentTemplate, template["id"])
        assert stored is not None
        artifact = db.get(FileArtifact, stored.source_artifact_id)
        assert artifact is not None
        before = previews.template_preview_key(stored, artifact)
    accept_first_candidate(client, template)
    with postgres_sessions() as db:
        stored = db.get(DocumentTemplate, template["id"])
        assert stored is not None
        artifact = db.get(FileArtifact, stored.source_artifact_id)
        assert artifact is not None
        after = previews.template_preview_key(stored, artifact)
    assert before != after


@P
def test_draft_preview_follows_the_draft_version(
    client: TestClient, postgres_sessions: sessionmaker[Session]
) -> None:
    from app.core.models import DocumentDraft, DocumentTemplate

    template, draft, field_key = published_template_with_draft(client)
    first = client.get(f"/api/drafts/{draft['id']}/preview")
    assert first.status_code == 200, first.text
    assert first.content.startswith(previews.PNG_SIGNATURE)
    assert first.headers["etag"] == f'"v{draft["version"]}"'

    with postgres_sessions() as db:
        row = db.get(DocumentDraft, draft["id"])
        stored = db.get(DocumentTemplate, template["id"])
        assert row is not None
        assert stored is not None
        before = previews.draft_preview_key(row, stored)

    saved = client.put(
        f"/api/drafts/{draft['id']}",
        json={"expected_version": draft["version"], "field_values": {field_key: "Nguyễn Văn A"}},
    )
    assert saved.status_code == 200, saved.text
    newer = saved.json()["draft"]["version"]
    with postgres_sessions() as db:
        row = db.get(DocumentDraft, draft["id"])
        stored = db.get(DocumentTemplate, template["id"])
        assert row is not None
        assert stored is not None
        after = previews.draft_preview_key(row, stored)
    assert before != after

    second = client.get(f"/api/drafts/{draft['id']}/preview")
    assert second.status_code == 200, second.text
    assert second.headers["etag"] == f'"v{newer}"'


@P
def test_preview_routes_are_scoped_to_the_owner(
    client: TestClient, postgres_sessions: sessionmaker[Session]
) -> None:
    from app.core.models import User

    template, draft, _ = published_template_with_draft(client)
    other_uid = str(uuid4())
    with postgres_sessions.begin() as db:
        db.add(
            User(
                firebase_uid=other_uid,
                email=f"{other_uid}@example.test",
                display_name="Other",
            )
        )
    other_identity = CurrentUser(
        firebase_uid=other_uid,
        email=f"{other_uid}@example.test",
        display_name="Other",
        auth_mode="firebase",
    )
    override = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = lambda: other_identity
    try:
        assert client.get(f"/api/templates/{template['id']}/preview").status_code == 404
        assert client.get(f"/api/drafts/{draft['id']}/preview").status_code == 404
    finally:
        if override is not None:
            app.dependency_overrides[get_current_user] = override
        else:
            app.dependency_overrides.pop(get_current_user, None)


@P
def test_preview_render_failure_surfaces_a_structured_422(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    template = upload_template(client)

    def broken(docx: bytes, settings: Settings) -> bytes:
        raise previews.PreviewRenderError("render exploded")

    monkeypatch.setattr(previews, "render_first_page_png", broken)
    response = client.get(f"/api/templates/{template['id']}/preview")
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "PREVIEW_FAILED"
    assert "render exploded" in detail["message"]


def test_template_list_exposes_updated_at(client: TestClient) -> None:
    template = upload_template(client)
    listed = client.get("/api/templates")
    assert listed.status_code == 200
    items = [item for item in listed.json() if item["id"] == template["id"]]
    assert len(items) == 1
    assert items[0]["updated_at"] >= items[0]["created_at"]


@P
def test_template_preview_answers_304_for_a_matching_if_none_match(client: TestClient) -> None:
    template = upload_template(client)
    first = client.get(f"/api/templates/{template['id']}/preview")
    assert first.status_code == 200, first.text
    etag = first.headers["etag"]

    again = client.get(
        f"/api/templates/{template['id']}/preview", headers={"If-None-Match": etag}
    )
    assert again.status_code == 304
    assert again.content == b""
    assert again.headers["etag"] == etag

    stale = client.get(
        f"/api/templates/{template['id']}/preview", headers={"If-None-Match": '"stale"'}
    )
    assert stale.status_code == 200
    assert stale.content.startswith(previews.PNG_SIGNATURE)


@P
def test_draft_preview_answers_304_and_moves_its_etag_after_a_save(client: TestClient) -> None:
    _, draft, field_key = published_template_with_draft(client)
    first = client.get(f"/api/drafts/{draft['id']}/preview")
    assert first.status_code == 200, first.text
    assert first.headers["etag"] == f'"v{draft["version"]}"'

    again = client.get(
        f"/api/drafts/{draft['id']}/preview", headers={"If-None-Match": first.headers["etag"]}
    )
    assert again.status_code == 304

    saved = client.put(
        f"/api/drafts/{draft['id']}",
        json={"expected_version": draft["version"], "field_values": {field_key: "Nguyễn Văn A"}},
    )
    assert saved.status_code == 200, saved.text
    changed = client.get(
        f"/api/drafts/{draft['id']}/preview", headers={"If-None-Match": first.headers["etag"]}
    )
    assert changed.status_code == 200
    assert changed.headers["etag"] != first.headers["etag"]
