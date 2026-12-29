from pathlib import Path
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import DocumentDraft, User
from app.modules.templates.schemas import CandidateStatus
from app.modules.templates.store import DOCX_MEDIA_TYPE
from tests.fixtures.docx import renderable_docx_with_marker


def published_template(client: TestClient) -> tuple[int, str]:
    source = renderable_docx_with_marker()
    created = client.post(
        "/api/templates/uploaded-docx",
        content=source,
        headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote("export.docx")},
    )
    assert created.status_code == 201, created.text
    template = created.json()
    candidate = dict(template["review"]["candidates"][0])
    candidate["status"] = CandidateStatus.ACCEPTED
    candidate["rules"] = {**candidate["rules"], "required": True}
    reviewed = client.put(
        f"/api/templates/{template['id']}/field-review",
        json={"revision": template["review"]["revision"], "candidates": [candidate]},
    )
    assert reviewed.status_code == 200, reviewed.text
    published = client.post(f"/api/templates/{template['id']}/publish")
    assert published.status_code == 200, published.text
    return template["id"], candidate["id"]


def test_missing_template_source_becomes_a_render_error(
    client: TestClient, tmp_path: Path
) -> None:
    template_id, _ = published_template(client)
    editor = client.post(
        f"/api/templates/{template_id}/drafts", json={"title": "Bản dự thảo"}
    ).json()
    draft = editor["draft"]
    storage_file = next((tmp_path / "storage").rglob("*.docx"))
    storage_file.unlink()

    response = client.post(
        f"/api/drafts/{draft['id']}/renders/preview",
        json={"expected_version": draft["version"]},
    )

    assert response.status_code == 422, response.text
    assert response.json()["detail"] == "The original template DOCX is unavailable"


def test_rename_and_soft_delete_personal_draft(
    client: TestClient, postgres_sessions: sessionmaker[Session]
) -> None:
    template_id, field_key = published_template(client)
    created = client.post(f"/api/templates/{template_id}/drafts", json={"title": "Bản nháp cũ"})
    assert created.status_code == 201, created.text
    draft = created.json()["draft"]
    draft_id = draft["id"]

    # Whitespace-only title is rejected.
    blank = client.patch(f"/api/drafts/{draft_id}", json={"title": "   "})
    assert blank.status_code == 422

    # Stale expected_version returns 409 Conflict.
    conflict = client.patch(
        f"/api/drafts/{draft_id}",
        json={"title": "Tên mới", "expected_version": 99},
    )
    assert conflict.status_code == 409

    # Valid rename trims whitespace and increments version.
    renamed = client.patch(
        f"/api/drafts/{draft_id}",
        json={"title": "  Bản nháp đã đổi tên  ", "expected_version": 1},
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["title"] == "Bản nháp đã đổi tên"
    assert renamed.json()["version"] == 2

    listed_before = client.get("/api/drafts")
    assert listed_before.status_code == 200
    assert [item["id"] for item in listed_before.json()] == [draft_id]
    assert listed_before.json()[0]["title"] == "Bản nháp đã đổi tên"

    # Soft delete returns 204 and sets deleted_at without hard-deleting.
    deleted = client.delete(f"/api/drafts/{draft_id}")
    assert deleted.status_code == 204, deleted.text

    with postgres_sessions() as db:
        row = db.get(DocumentDraft, draft_id)
        assert row is not None
        assert row.deleted_at is not None

    # Excluded from list and 404 on all single-draft endpoints.
    listed_after = client.get("/api/drafts")
    assert listed_after.status_code == 200
    assert listed_after.json() == []

    assert client.get(f"/api/drafts/{draft_id}").status_code == 404
    assert (
        client.put(
            f"/api/drafts/{draft_id}",
            json={"expected_version": 2, "field_values": {field_key: "2026-11-15"}},
        ).status_code
        == 404
    )
    assert client.patch(f"/api/drafts/{draft_id}", json={"title": "Sau khi xóa"}).status_code == 404
    assert client.delete(f"/api/drafts/{draft_id}").status_code == 404


def test_rename_and_delete_reject_non_personal_and_non_owner_drafts(
    client: TestClient, owner: User, postgres_sessions: sessionmaker[Session]
) -> None:
    template_id, _ = published_template(client)
    with postgres_sessions.begin() as db:
        other_user = User(
            firebase_uid="other-uid-401",
            email="other401@example.test",
            display_name="Other User",
        )
        db.add(other_user)
        db.flush()

        non_personal = DocumentDraft(
            template_id=template_id,
            owner_id=owner.id,
            title="Assigned Draft",
            is_personal=False,
            field_values={},
            version=1,
        )
        other_personal = DocumentDraft(
            template_id=template_id,
            owner_id=other_user.id,
            title="Other User Draft",
            is_personal=True,
            field_values={},
            version=1,
        )
        db.add_all([non_personal, other_personal])
        db.flush()
        non_personal_id = non_personal.id
        other_personal_id = other_personal.id

    for target_id in (non_personal_id, other_personal_id):
        assert client.patch(f"/api/drafts/{target_id}", json={"title": "Hack"}).status_code == 404
        assert client.delete(f"/api/drafts/{target_id}").status_code == 404


def test_personal_draft_from_published_template_creates_independent_draft(
    client: TestClient,
) -> None:
    """UC-C02 TC01/TC04 — two personal Drafts from one Template stay isolated."""
    template_id, field_key = published_template(client)
    doc_a = client.post(
        f"/api/templates/{template_id}/drafts", json={"title": "Doc A"}
    ).json()["draft"]
    doc_b = client.post(
        f"/api/templates/{template_id}/drafts", json={"title": "Doc B"}
    ).json()["draft"]

    assert doc_a["id"] != doc_b["id"]
    assert doc_a["is_personal"] is True and doc_b["is_personal"] is True

    saved = client.put(
        f"/api/drafts/{doc_a['id']}",
        json={"expected_version": 1, "field_values": {field_key: "2026-12-27"}},
    )
    assert saved.status_code == 200, saved.text

    other = client.get(f"/api/drafts/{doc_b['id']}").json()
    assert other["draft"]["field_values"].get(field_key) is None
    assert other["draft"]["version"] == 1

    # The source Template is unchanged by personal-draft edits.
    template = client.get(f"/api/templates/{template_id}").json()
    assert template["id"] == template_id

    # An empty draft title is rejected by create (whitespace is trimmed by rename).
    empty = client.post(f"/api/templates/{template_id}/drafts", json={"title": ""})
    assert empty.status_code == 422
    blank = client.post(f"/api/templates/{template_id}/drafts", json={"title": "   "})
    assert blank.status_code == 422, blank.text
    whitespace = client.patch(f"/api/drafts/{doc_a['id']}", json={"title": "   "})
    assert whitespace.status_code == 422


def test_a_failed_personal_draft_creation_leaves_no_draft_and_keeps_the_template(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """UC-C02 TC05."""
    template_id, _ = published_template(client)
    before = client.get("/api/drafts").json()

    def fail(_session: Session, *_args: object) -> None:
        raise OperationalError("INSERT", None, Exception("database is down"))

    with monkeypatch.context() as broken:
        broken.setattr(Session, "flush", fail)
        with pytest.raises(OperationalError):
            client.post(f"/api/templates/{template_id}/drafts", json={"title": "Bản lỗi"})

    assert client.get("/api/drafts").json() == before
    assert client.get(f"/api/templates/{template_id}").json()["status"] == "published"
