from __future__ import annotations

from io import BytesIO
from typing import Any, cast
from urllib.parse import quote

import pytest
from docx import Document
from docx.shared import Pt
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.modules.templates.lifecycle import build_supported_preset_docx
from app.modules.templates.schemas import CandidateStatus, FieldType, FillRequest
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.services.docx_filler import DocxFiller
from app.modules.templates.store import DOCX_MEDIA_TYPE


def upload(client: TestClient, *paragraphs: str) -> dict[str, Any]:
    document = Document()
    for text in paragraphs:
        document.add_paragraph(text)
    stream = BytesIO()
    document.save(stream)
    response = client.post(
        "/api/templates/uploaded-docx",
        content=stream.getvalue(),
        headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote("gap.docx")},
    )
    assert response.status_code == 201, response.text
    return cast(dict[str, Any], response.json())



def manual_candidate(identifier: str, start: int, end: int, block: str = "body/p:0") -> Any:
    return {
        "id": identifier,
        "label": identifier,
        "type": "short_text",
        "status": "accepted",
        "occurrences": [
            {"block_id": block, "start": start, "end": end, "path": block, "excerpt": ""}
        ],
        "methods": ["manual"],
        "confidence": 1,
    }



def review(client: TestClient, template: dict[str, Any], candidates: list[Any]) -> Any:
    return client.put(
        f"/api/templates/{template['id']}/field-review",
        json={"revision": template["review"]["revision"], "candidates": candidates},
    )



def test_blank_org_constants_fall_back_to_visible_placeholders() -> None:
    source = build_supported_preset_docx(
        "to_trinh", {"governing_org": "", "issuing_org": "  ", "signer_title": ""}
    )

    paragraphs = Document(BytesIO(source)).paragraphs
    text = [item.text for item in paragraphs]
    assert text[:2] == ["CƠ QUAN CHỦ QUẢN", "CƠ QUAN BAN HÀNH"]
    assert text[-2] == "NGƯỜI KÝ"
    assert text[-1].startswith("…")
    assert "docfill_field_ho_ten_" in paragraphs[-1]._p.xml



def test_creator_can_add_a_manual_field_when_nothing_is_detected(client: TestClient) -> None:
    template = upload(client, "Người đề nghị: Nguyễn Văn A")
    assert template["review"]["candidates"] == []

    saved = review(client, template, [manual_candidate("nguoi", 15, 27)])

    assert saved.status_code == 200, saved.text
    assert [item["field_key"] for item in saved.json()["fields"]] == ["nguoi"]



@pytest.mark.parametrize(
    ("candidates", "message"),
    [
        ([manual_candidate("a", 0, 5), manual_candidate("b", 3, 8)], "overlap"),
        ([manual_candidate("a", 0, 5), manual_candidate("b", 2, 2)], "overlap"),
        ([manual_candidate("a", 2, 2), manual_candidate("b", 2, 2)], "overlap"),
        ([manual_candidate("a", 0, 500)], "outside"),
        ([manual_candidate("a", 0, 1, block="body/p:99")], "outside"),
    ],
)
def test_field_review_rejects_unsafe_bindings(
    client: TestClient, candidates: list[Any], message: str
) -> None:
    template = upload(client, "Một đoạn văn bản cố định")

    response = review(client, template, candidates)

    assert response.status_code == 422, response.text
    assert message in response.json()["detail"]
    assert client.get(f"/api/templates/{template['id']}").json()["review"]["revision"] == 1



def test_adjacent_bindings_are_allowed(client: TestClient) -> None:
    template = upload(client, "Một đoạn văn bản cố định")

    response = review(client, template, [manual_candidate("a", 0, 3), manual_candidate("b", 3, 8)])

    assert response.status_code == 200, response.text



def test_test_check_reports_rules_without_creating_a_draft(client: TestClient) -> None:
    template = upload(client, "Một đoạn văn bản cố định")
    candidate = manual_candidate("so_tien", 0, 3)
    candidate.update(type="money", rules={"required": True, "minimum": 100})
    assert review(client, template, [candidate]).status_code == 200
    before = client.get("/api/drafts").json()

    response = client.post(
        f"/api/templates/{template['id']}/test-check", json={"values": {"so_tien": "5"}}
    )

    assert response.status_code == 200, response.text
    assert [item["code"] for item in response.json()["findings"]] == ["rule.so_tien.minimum"]
    assert response.json()["gate"]["final_export_allowed"] is False
    assert client.get("/api/drafts").json() == before



def test_test_check_rejects_unknown_field_keys(client: TestClient) -> None:
    template = upload(client, "Một đoạn văn bản cố định")
    assert review(client, template, [manual_candidate("a", 0, 3)]).status_code == 200

    response = client.post(
        f"/api/templates/{template['id']}/test-check", json={"values": {"zzz": "1"}}
    )

    assert response.status_code == 422



def test_library_lists_own_templates_and_drafts_for_resuming(client: TestClient) -> None:
    template = upload(client, "Một đoạn văn bản cố định")
    assert review(client, template, [manual_candidate("a", 0, 3)]).status_code == 200
    assert client.post(f"/api/templates/{template['id']}/publish").status_code == 200
    created = client.post(f"/api/templates/{template['id']}/drafts", json={"title": "Mở lại"})
    assert created.status_code == 201, created.text

    templates = client.get("/api/templates")
    drafts = client.get("/api/drafts")

    assert templates.status_code == 200, templates.text
    assert [(item["id"], item["status"]) for item in templates.json()] == [
        (template["id"], "published")
    ]
    assert drafts.status_code == 200, drafts.text
    assert [(item["title"], item["template_name"]) for item in drafts.json()] == [
        ("Mở lại", "gap.docx")
    ]



@pytest.mark.parametrize(
    ("field_type", "value", "expected"),
    [
        (FieldType.DATE, "2026-11-05", "05/11/2026"),
        # The legacy fill adapter accepts free text; it must not be reinterpreted.
        (FieldType.DATE, "tháng 11 năm 2026", "tháng 11 năm 2026"),
        (FieldType.DATE, "2026-02-30", "2026-02-30"),
        # Only date Fields are reformatted.
        (FieldType.SHORT_TEXT, "2026-11-05", "2026-11-05"),
    ],
)
def test_date_fields_render_as_vietnamese_day_month_year(
    field_type: FieldType, value: str, expected: str
) -> None:
    document = Document()
    document.add_paragraph("{{Giá trị}}")
    stream = BytesIO()
    document.save(stream)
    generation = DocxAnalyzer().analyze(stream.getvalue(), "t.docx")
    candidate = generation.candidates[0].model_copy(
        update={"status": CandidateStatus.ACCEPTED, "type": field_type}
    )
    generation.candidates = [candidate]

    output = DocxFiller().fill(
        stream.getvalue(), generation, FillRequest(values={candidate.id: value})
    )

    assert Document(BytesIO(output)).paragraphs[0].text == expected



@pytest.mark.parametrize(
    ("header", "sizes"),
    [({"type": "borderless_table", "columns": [0.42, 0.58]}, [13, 14]), ({}, [13, 14])],
)
def test_national_header_keeps_configured_sizes_unless_the_line_overflows(
    header: dict[str, Any], sizes: list[int]
) -> None:
    source = build_supported_preset_docx(
        "to_trinh",
        {},
        core={
            "styles": {
                "quoc_hieu": {"size": 13, "size_allowed": [12, 13]},
                "tieu_ngu": {"size": 14, "size_allowed": [13, 14]},
            }
        },
        advanced={"layout": {"header": header}},
    )

    document = Document(BytesIO(source))
    paragraphs = document.tables[0].cell(0, 1).paragraphs if header else document.paragraphs[2:4]
    assert [item.runs[0].font.size for item in paragraphs] == [Pt(size) for size in sizes]



def test_to_trinh_aligns_proposal_bullets_and_includes_noi_nhan_field() -> None:
    source = build_supported_preset_docx(
        "to_trinh",
        {},
        core={
            "styles": {
                "body": {"size": 14, "align": "justify", "first_line_indent": 12.7},
                "noi_nhan_label": {"size": 12, "bold": True, "italic": True, "align": "left"},
                "noi_nhan_item": {"size": 11, "align": "left"},
            }
        },
        advanced={"layout": {"footer": {"type": "borderless_table", "columns": [0.5, 0.5]}}},
    )
    document = Document(BytesIO(source))
    texts = [paragraph.text for paragraph in document.paragraphs]
    label_index = texts.index("Nội dung đề xuất:")
    proposal = document.paragraphs[label_index + 1]
    assert proposal.text.startswith("…")
    assert "{{" not in proposal.text
    assert "docfill_field_noi_dung_de_xuat_" in proposal._p.xml
    assert proposal.paragraph_format.left_indent is not None
    assert round(proposal.paragraph_format.left_indent.mm, 1) == 12.7
    assert proposal.paragraph_format.first_line_indent == 0

    footer = document.tables[-1].cell(0, 0).paragraphs
    assert [p.text for p in footer][0] == "Nơi nhận:"
    assert footer[1].text.startswith("…")
    assert "docfill_field_noi_nhan_" in footer[1]._p.xml



@pytest.mark.parametrize(
    ("text", "expected_blank"),
    [("Họ và tên: …", "…"), ("Địa chỉ: ……", "……"), ("Ngày … tháng … năm", "…")],
)
def test_a_lone_ellipsis_is_detected_as_a_blank(text: str, expected_blank: str) -> None:
    document = Document()
    document.add_paragraph(text)
    stream = BytesIO()
    document.save(stream)

    generation = DocxAnalyzer().analyze(stream.getvalue(), "t.docx")

    assert generation.candidates, text
    first = generation.candidates[0].occurrences[0]
    assert text[first.start : first.end] == expected_blank



def test_an_ellipsis_inside_prose_is_not_a_blank() -> None:
    document = Document()
    document.add_paragraph("Ghi chú (sức khỏe, gia đình, …) và nói rằng…dừng lại.")
    stream = BytesIO()
    document.save(stream)

    assert DocxAnalyzer().analyze(stream.getvalue(), "t.docx").candidates == []



def test_publish_template_rejects_unfillable_bindings_with_422(
    tmp_path: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import nullcontext
    from datetime import UTC, datetime
    from types import SimpleNamespace

    from app.core.db import get_db
    from app.main import app
    from app.modules.auth.dependencies import get_current_user_id
    from app.modules.templates import lifecycle
    from app.shared.storage import LocalObjectStore
    from tests.fixtures.docx import docx_with_body

    source = docx_with_body(
        '<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="9480"/></w:tabs></w:pPr>'
        "<w:r><w:t/></w:r></w:p>"
    )
    store = LocalObjectStore(tmp_path)
    store.put_bytes("template-sources/broken.docx", source, content_type=DOCX_MEDIA_TYPE)

    template = SimpleNamespace(
        id=47,
        slug="broken-47",
        name="Broken",
        version=1,
        status="draft",
        source_type="uploaded_docx",
        preset_id=None,
        document_type_key=None,
        source_artifact_id=1,
        org_constants={},
        is_one_off=False,
        published_at=None,
        created_at=datetime.now(UTC),
        extraction_state={
            "filename": "broken.docx",
            "status": "ready",
            "revision": 1,
            "blocks": [
                {
                    "id": "body/p:0",
                    "kind": "paragraph",
                    "path": "body/p:0",
                    "text": "\t",
                }
            ],
            "candidates": [
                {
                    "id": "missing_block_field",
                    "label": "Broken",
                    "type": "short_text",
                    "status": "accepted",
                    "occurrences": [
                        {
                            "block_id": "body/p:0",
                            "start": 0,
                            "end": 1,
                            "path": "body/p:0",
                            "excerpt": "\t",
                        }
                    ],
                    "methods": ["manual"],
                    "confidence": 1.0,
                }
            ],
        },
    )
    # Remove paragraph from the underlying DOCX so DocxFiller rejects fillability on publish.
    stripped_source = docx_with_body("<w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>")
    store.put_bytes("template-sources/broken.docx", stripped_source, content_type=DOCX_MEDIA_TYPE)
    artifact = SimpleNamespace(
        original_filename="broken.docx",
        sha256="a" * 64,
        storage_key="template-sources/broken.docx",
    )

    class FakeDb:
        def begin(self) -> Any:
            return nullcontext()

    monkeypatch.setattr(lifecycle, "owned_template", lambda *_args, **_kwargs: (template, artifact))
    monkeypatch.setattr(lifecycle, "fields_for_template", lambda *_args, **_kwargs: [])
    overrides: dict[Any, Any] = app.dependency_overrides
    monkeypatch.setitem(overrides, get_db, lambda: FakeDb())
    monkeypatch.setitem(overrides, get_current_user_id, lambda: 1)
    monkeypatch.setitem(
        overrides,
        get_settings,
        lambda: Settings(storage_local_dir=str(tmp_path)),
    )

    with TestClient(app) as http:
        resp = http.post("/api/templates/47/publish")
    assert resp.status_code == 422

