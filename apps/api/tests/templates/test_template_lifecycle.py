from io import BytesIO
from pathlib import Path
from typing import Any, cast
from urllib.parse import quote
from uuid import uuid4
from zipfile import ZipFile

import pytest
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Mm, Pt
from fastapi.testclient import TestClient
from pytest import MonkeyPatch
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import DocumentDraft, DocumentTemplate, FormattingPreset, TemplateField, User
from app.main import app
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.schemas import CurrentUser
from app.modules.templates.lifecycle import build_supported_preset_docx
from app.modules.templates.schemas import CandidateStatus
from app.modules.templates.store import DOCX_MEDIA_TYPE
from tests.fixtures.docx import docx_with_body


def upload_template(client: TestClient) -> dict[str, Any]:
    source = docx_with_body("<w:p><w:r><w:t>Ngày ký: {{ngày ký}}</w:t></w:r></w:p>")
    response = client.post(
        "/api/templates/uploaded-docx",
        content=source,
        headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote("mẫu PA04.docx")},
    )
    assert response.status_code == 201, response.text
    return cast(dict[str, Any], response.json())


def accepted_review(review: dict[str, Any]) -> dict[str, Any]:
    candidate = dict(cast(list[dict[str, Any]], review["candidates"])[0])
    candidate["status"] = CandidateStatus.ACCEPTED
    return {"revision": review["revision"], "candidates": [candidate]}


def test_preset_generator_applies_selected_core_and_role_styles() -> None:
    source = build_supported_preset_docx(
        "to_trinh",
        {
            "governing_org": "Cơ quan chủ quản",
            "issuing_org": "Cơ quan ban hành",
            "signer_title": "Hiệu trưởng",
        },
        core={
            "page": {
                "size": "A4",
                "orientation": "portrait",
                "margin": {"top": 18, "bottom": 19, "left": 25, "right": 16},
            },
            "font": {"family": "Arial", "color": "112233"},
            "styles": {
                "co_quan_chu_quan": {"size": 11, "case": "upper", "align": "center"},
                "co_quan_ban_hanh": {"size": 12, "bold": True, "align": "center"},
                "ten_loai": {"size": 15, "case": "upper", "bold": True, "align": "center"},
                "trich_yeu": {"size": 14, "align": "center"},
                "kinh_gui": {"size": 13},
                "body": {"size": 12, "align": "justify", "first_line_indent": 10},
                "chuc_vu": {"size": 13, "case": "upper", "bold": True, "align": "center"},
            },
        },
        advanced={
            "styles": {"ten_loai": {"italic": True}},
            "layout": {
                "header": {"type": "borderless_table", "columns": [0.4, 0.6]},
                "footer": {"type": "borderless_table", "columns": [0.45, 0.55]},
            },
            "decorations": {"ten_loai": {"rule_below": {"length": 0.4}}},
        },
    )

    document = Document(BytesIO(source))
    section = document.sections[0]
    assert section.top_margin is not None
    assert section.bottom_margin is not None
    assert section.left_margin is not None
    assert section.right_margin is not None
    assert section.top_margin.twips == Mm(18).twips
    assert section.bottom_margin.twips == Mm(19).twips
    assert section.left_margin.twips == Mm(25).twips
    assert section.right_margin.twips == Mm(16).twips
    assert len(document.tables) == 2
    assert document.tables[0].cell(0, 0).paragraphs[0].text == "CƠ QUAN CHỦ QUẢN"
    assert document.tables[0].cell(0, 0).paragraphs[0].alignment is WD_ALIGN_PARAGRAPH.CENTER
    assert document.tables[0].cell(0, 0).paragraphs[0].runs[0].font.name == "Arial"
    assert document.tables[0].cell(0, 1).paragraphs[0].text == "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"
    assert document.tables[1].cell(0, 1).paragraphs[0].text == "HIỆU TRƯỞNG"
    assert document.paragraphs[0].alignment is WD_ALIGN_PARAGRAPH.CENTER
    assert document.paragraphs[0].runs[0].font.size == Pt(15)
    assert document.paragraphs[0].runs[0].font.bold is True
    assert document.paragraphs[0].runs[0].font.italic is True
    # The rule is its own thin paragraph so shortening it never wraps the title text.
    title_ppr = document.paragraphs[0]._p.pPr
    assert title_ppr is None or title_ppr.find(qn("w:pBdr")) is None
    rule = document.paragraphs[1]
    assert rule.text == ""
    rule_ppr = rule._p.pPr
    assert rule_ppr is not None
    borders = rule_ppr.find(qn("w:pBdr"))
    assert borders is not None
    assert borders.find(qn("w:bottom")) is not None
    assert rule.paragraph_format.left_indent is not None
    assert rule.paragraph_format.left_indent > 0  # length 0.4 < the text line


def test_preset_template_uses_typed_review_defaults_for_known_slots(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
) -> None:
    with postgres_sessions.begin() as db:
        preset = FormattingPreset(
            slug="typed-to-trinh-pa04",
            version=1,
            name="Typed Tờ trình",
            is_builtin=False,
            status="published",
            document_types={"van_ban_co_ten_loai": {"variants": {"to_trinh": {}}}},
            created_by=owner.id,
        )
        db.add(preset)
        db.flush()
        preset_id = preset.id

    response = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": preset_id,
            "document_type_key": "to_trinh",
            "name": "Tờ trình có Field chuẩn",
            "org_constants": {"issuing_org": "TRƯỜNG X", "signer_title": "HIỆU TRƯỞNG"},
        },
    )

    assert response.status_code == 201, response.text
    review_candidates = response.json()["review"]["candidates"]
    candidates = {candidate["id"]: candidate for candidate in review_candidates}
    assert candidates["trich_yeu"]["label"] == "Trích yếu"
    assert candidates["trich_yeu"]["type"] == "short_text"
    assert candidates["trich_yeu"]["rules"]["required"] is True
    assert candidates["noi_dung_de_xuat"]["label"] == "Nội dung đề xuất"
    assert candidates["noi_dung_de_xuat"]["type"] == "long_text"
    assert candidates["noi_dung_de_xuat"]["rules"]["required"] is True
    assert candidates["kinh_phi_du_kien"]["type"] == "money"
    assert candidates["kinh_phi_du_kien"]["rules"]["required"] is False
    assert candidates["noi_nhan"]["label"] == "Nơi nhận"
    assert candidates["noi_nhan"]["type"] == "long_text"
    assert candidates["noi_nhan"]["rules"]["required"] is False
    minimum_lengths = dict.fromkeys(candidates) | {"trich_yeu": 10, "noi_dung_de_xuat": 20}
    assert {key: item["rules"]["min_length"] for key, item in candidates.items()} == minimum_lengths


def test_uploaded_template_can_be_reviewed_test_filled_and_published(
    client: TestClient, postgres_sessions: sessionmaker[Session]
) -> None:
    created = upload_template(client)
    template_id = created["id"]
    review = created["review"]
    assert created["status"] == "draft"
    assert review["filename"] == "mẫu PA04.docx"

    saved = client.put(
        f"/api/templates/{template_id}/field-review",
        json=accepted_review(review),
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["review"]["status"] == "ready"

    with postgres_sessions() as db:
        fields = db.scalars(
            select(TemplateField).where(TemplateField.template_id == template_id)
        ).all()
        assert len(fields) == 1
        assert fields[0].field_key == review["candidates"][0]["id"]

    with postgres_sessions() as db:
        drafts_before_test_fill = db.scalar(select(func.count()).select_from(DocumentDraft))

    test_fill = client.post(
        f"/api/templates/{template_id}/test-fill",
        json={"values": {review["candidates"][0]["id"]: "15/11/2026"}},
    )
    assert test_fill.status_code == 200, test_fill.text
    with ZipFile(BytesIO(test_fill.content)) as archive:
        assert "15/11/2026" in archive.read("word/document.xml").decode("utf-8")

    with postgres_sessions() as db:
        assert db.scalar(select(func.count()).select_from(DocumentDraft)) == drafts_before_test_fill

    published = client.post(f"/api/templates/{template_id}/publish")
    assert published.status_code == 200, published.text
    assert published.json()["status"] == "published"
    assert published.json()["fields"][0]["field_key"] == review["candidates"][0]["id"]

    with postgres_sessions() as db:
        template = db.get(DocumentTemplate, template_id)
        assert template is not None
        assert template.status == "published"
        assert template.published_at is not None

    assert client.put(
        f"/api/templates/{template_id}/field-review",
        json=accepted_review(saved.json()["review"]),
    ).status_code == 409


def test_publish_rejects_unreviewed_template(client: TestClient) -> None:
    created = upload_template(client)

    response = client.post(f"/api/templates/{created['id']}/publish")

    assert response.status_code == 422
    assert "review" in response.json()["detail"].casefold()


def test_available_presets_only_include_built_in_or_owner_presets(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
) -> None:
    with postgres_sessions.begin() as db:
        db.add_all(
            [
                FormattingPreset(
                    slug="built-in-pa04",
                    version=1,
                    name="Built-in PA04",
                    is_builtin=True,
                    status="published",
                    document_types={
                        "van_ban_co_ten_loai": {"variants": {"to_trinh": {}}}
                    },
                    created_by=owner.id,
                ),
                FormattingPreset(
                    slug="owner-pa04",
                    version=1,
                    name="Owner PA04",
                    is_builtin=False,
                    status="published",
                    document_types={"to_trinh": {}},
                    created_by=owner.id,
                ),
            ]
        )

    response = client.get("/api/presets")

    assert response.status_code == 200, response.text
    payload = response.json()
    assert [preset["slug"] for preset in payload] == ["built-in-pa04", "owner-pa04"]
    assert payload[0]["document_type_keys"] == ["to_trinh"]


def test_preset_creation_rejects_a_document_type_missing_from_that_preset(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
) -> None:
    with postgres_sessions.begin() as db:
        preset = FormattingPreset(
            slug="cong-van-only-pa04",
            version=1,
            name="Công văn only",
            is_builtin=False,
            status="published",
            document_types={"cong_van": {}},
            created_by=owner.id,
        )
        db.add(preset)
        db.flush()
        preset_id = preset.id

    response = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": preset_id,
            "document_type_key": "to_trinh",
            "name": "Không được tạo",
            "org_constants": {},
        },
    )

    assert response.status_code == 422
    assert "does not support" in response.json()["detail"]


def test_one_off_personal_docx_import_is_hidden_from_library_and_creates_single_draft(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
    monkeypatch: MonkeyPatch,
) -> None:
    from app.core.models import Workspace, WorkspaceMember

    source = docx_with_body("<w:p><w:r><w:t>Ngày ký: {{ngày ký}}</w:t></w:r></w:p>")
    uploaded = client.post(
        "/api/templates/uploaded-docx?one_off=true",
        content=source,
        headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote("don-ca-nhan.docx")},
    )
    assert uploaded.status_code == 201, uploaded.text
    created = uploaded.json()
    template_id = created["id"]
    assert created["is_one_off"] is True

    # Hidden from the shared template library while in draft
    library_before = client.get("/api/templates")
    assert library_before.status_code == 200
    assert all(item["id"] != template_id for item in library_before.json())

    pending = client.get("/api/templates/personal-imports")
    assert pending.status_code == 200
    assert [item["id"] for item in pending.json()] == [template_id]
    outsider_uid = str(uuid4())
    outsider = CurrentUser(
        firebase_uid=outsider_uid,
        email=f"{outsider_uid}@example.test",
        display_name="Outsider",
        auth_mode="firebase",
    )
    with postgres_sessions.begin() as db:
        db.add(
            User(
                firebase_uid=outsider_uid,
                email=outsider.email,
                display_name=outsider.display_name,
            )
        )
    with monkeypatch.context() as identity:
        identity.setitem(app.dependency_overrides, get_current_user, lambda: outsider)
        assert client.get("/api/templates/personal-imports").json() == []
        assert client.get(f"/api/templates/{template_id}").status_code == 404

    saved = client.put(
        f"/api/templates/{template_id}/field-review",
        json=accepted_review(created["review"]),
    )
    assert saved.status_code == 200, saved.text

    # Cannot be published to the template library
    publish_attempt = client.post(f"/api/templates/{template_id}/publish")
    assert publish_attempt.status_code == 422
    assert "one-off" in publish_attempt.json()["detail"].casefold()

    # Finalizes into a single personal Draft
    draft_resp = client.post(
        f"/api/templates/{template_id}/one-off-draft",
        json={"title": "Đơn cá nhân tháng 12"},
    )
    assert draft_resp.status_code == 201, draft_resp.text
    draft_id = draft_resp.json()["draft"]["id"]
    assert draft_resp.json()["draft"]["title"] == "Đơn cá nhân tháng 12"
    assert client.get("/api/templates/personal-imports").json() == []

    # Still hidden from the template library, but visible in personal drafts
    library_after = client.get("/api/templates")
    assert library_after.status_code == 200
    assert all(item["id"] != template_id for item in library_after.json())

    drafts_list = client.get("/api/drafts")
    assert drafts_list.status_code == 200
    assert any(item["id"] == draft_id for item in drafts_list.json())

    # Cannot spawn a second draft via either endpoint
    second_one_off = client.post(
        f"/api/templates/{template_id}/one-off-draft",
        json={"title": "Bản nháp thứ 2"},
    )
    assert second_one_off.status_code == 422
    second_regular = client.post(
        f"/api/templates/{template_id}/drafts",
        json={"title": "Bản nháp thứ 2"},
    )
    assert second_regular.status_code == 404

    # Cannot be used to assign a workspace task (UC-B01)
    with postgres_sessions.begin() as db:
        ws = Workspace(slug="ws-one-off-guard", name="WS One-Off Guard", created_by=owner.id)
        db.add(ws)
        db.flush()
        db.add(WorkspaceMember(workspace_id=ws.id, user_id=owner.id, role="admin", can_assign=True))
        ws_id = ws.id

    task_resp = client.post(
        f"/api/workspaces/{ws_id}/tasks",
        json={
            "template_id": template_id,
            "title": "Giao việc từ one-off",
            "instructions": None,
            "due_at": None,
            "assignee_ids": [owner.id],
        },
    )
    assert task_resp.status_code == 422
    assert task_resp.json()["detail"]["code"] == "TEMPLATE_NOT_ELIGIBLE"


def test_template_can_be_renamed_from_the_library_card_menu(client: TestClient) -> None:
    template = upload_template(client)

    renamed = client.patch(f"/api/templates/{template['id']}", json={"name": "  Tờ trình mới  "})
    assert renamed.status_code == 200, renamed.text
    body = renamed.json()
    assert body["id"] == template["id"]
    assert body["name"] == "Tờ trình mới"
    assert body["updated_at"]

    listed = client.get("/api/templates").json()
    assert any(item["id"] == template["id"] and item["name"] == "Tờ trình mới" for item in listed)

    blank = client.patch(f"/api/templates/{template['id']}", json={"name": "   "})
    assert blank.status_code == 422
    missing = client.patch("/api/templates/999999", json={"name": "X"})
    assert missing.status_code == 404


def test_deleting_a_template_archives_it_and_hides_it_from_the_library(
    client: TestClient, postgres_sessions: sessionmaker[Session]
) -> None:
    template = upload_template(client)

    deleted = client.delete(f"/api/templates/{template['id']}")
    assert deleted.status_code == 204, deleted.text

    listed = client.get("/api/templates").json()
    assert all(item["id"] != template["id"] for item in listed)
    with postgres_sessions() as db:
        row = db.get(DocumentTemplate, template["id"])
        assert row is not None
        assert row.status == "archived"  # soft-deleted, not hard-deleted

    # Idempotent and owner-scoped
    assert client.delete(f"/api/templates/{template['id']}").status_code == 204
    assert client.delete("/api/templates/999999").status_code == 404


def test_publish_template_refreshes_locked_state_when_fields_cleared_concurrently(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.modules.templates import lifecycle

    template = upload_template(client)
    template_id = int(template["id"])
    reviewed = client.put(
        f"/api/templates/{template_id}/field-review",
        json=accepted_review(template["review"]),
    )
    assert reviewed.status_code == 200, reviewed.text

    real_validate_fillability = lifecycle._validate_docx_fillability

    def clear_fields_then_validate(*args: Any, **kwargs: Any) -> None:
        real_validate_fillability(*args, **kwargs)
        # Simulate another session rejecting all candidates between tx #1 and tx #2.
        with postgres_sessions.begin() as other_db:
            row = other_db.get(DocumentTemplate, template_id)
            assert row is not None and row.extraction_state is not None
            updated = dict(row.extraction_state)
            updated["candidates"] = [
                {**c, "status": "rejected"} for c in updated.get("candidates", [])
            ]
            row.extraction_state = updated

    monkeypatch.setattr(lifecycle, "_validate_docx_fillability", clear_fields_then_validate)
    with postgres_sessions() as db, pytest.raises(lifecycle.TemplatePublishError):
        lifecycle.publish_template(db, owner.id, template_id, storage=tmp_path / "storage")

    with postgres_sessions() as db:
        saved = db.get(DocumentTemplate, template_id)
        assert saved is not None
        assert saved.status == "draft"


def test_personal_document_validation_covers_required_fields_and_types_only(
    client: TestClient,
) -> None:
    """UC-C01 TC04 — a personal doc with no checklist reports required/type findings only."""
    source = docx_with_body("<w:p><w:r><w:t>Ngày ký: {{ngày ký}}</w:t></w:r></w:p>")
    uploaded = client.post(
        "/api/templates/uploaded-docx?one_off=true",
        content=source,
        headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote("doc-ca-nhan.docx")},
    )
    assert uploaded.status_code == 201, uploaded.text
    created = uploaded.json()
    review = created["review"]
    candidate = dict(review["candidates"][0])
    candidate["status"] = CandidateStatus.ACCEPTED
    candidate["rules"] = {**candidate["rules"], "required": True}
    saved = client.put(
        f"/api/templates/{created['id']}/field-review",
        json={"revision": review["revision"], "candidates": [candidate]},
    )
    assert saved.status_code == 200, saved.text

    draft_resp = client.post(
        f"/api/templates/{created['id']}/one-off-draft",
        json={"title": "Đơn cá nhân"},
    )
    assert draft_resp.status_code == 201, draft_resp.text
    draft_id = draft_resp.json()["draft"]["id"]

    # Empty required date field -> required finding only (no checklist semantic criteria).
    empty = client.get(f"/api/drafts/{draft_id}").json()
    findings = empty["validation"]["findings"]
    assert findings, "expected a required finding for the empty date field"
    assert all(f["kind"] in ("required", "automatic_rule", "semantic_criterion") for f in findings)
    assert [f for f in findings if f["kind"] == "semantic_criterion"] == []
    assert any(f["code"].startswith("required.") for f in findings)
    assert empty["validation"]["gate"]["final_export_allowed"] is False

    # An invalid date is rejected on save as a type validation error (422), never stored.
    rejected = client.put(
        f"/api/drafts/{draft_id}",
        json={"expected_version": 1, "field_values": {candidate["id"]: "99/99/2026"}},
    )
    assert rejected.status_code == 422, rejected.text
    assert "ngày hợp lệ theo định dạng YYYY-MM-DD" in rejected.json()["detail"]

    # A valid date clears the required finding; still no semantic criterion findings.
    accepted = client.put(
        f"/api/drafts/{draft_id}",
        json={"expected_version": 1, "field_values": {candidate["id"]: "2026-12-27"}},
    )
    assert accepted.status_code == 200, accepted.text
    view = accepted.json()
    assert not any(f["kind"] == "semantic_criterion" for f in view["validation"]["findings"])
    assert view["validation"]["gate"]["final_export_allowed"] is True
