"""Every document type of the ND30 preset renders, fills per line, and is checked."""

import json
from io import BytesIO
from typing import Any
from zipfile import ZipFile

import pytest
from docx import Document
from docx.document import Document as DocxDocument
from docx.oxml.ns import qn
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import FormattingPreset, User
from app.core.seed import load_preset_example_yaml
from app.modules.templates.lifecycle import (
    apply_preset_field_defaults,
    build_supported_preset_docx,
    preset_document_type_keys,
)
from app.modules.templates.schemas import CandidateStatus, FillRequest
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.services.docx_filler import DocxFiller
from app.modules.validation.format_rules import format_failure

PRESET = load_preset_example_yaml()
CONSTANTS = {
    "governing_org": "ĐẠI HỌC QUỐC GIA TP. HCM",
    "issuing_org": "TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN",
    "place": "Thành phố Hồ Chí Minh",
    "signer_authority": "KT.",
    "signer_title": "PHÓ HIỆU TRƯỞNG",
}
ALL_KEYS = sorted(preset_document_type_keys(PRESET["document_types"]))


def build(key: str, constants: dict[str, str] | None = None) -> bytes:
    return build_supported_preset_docx(
        key,
        CONSTANTS if constants is None else constants,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )


def review(key: str, source: bytes, constants: dict[str, str] | None = None) -> Any:
    generation = apply_preset_field_defaults(
        DocxAnalyzer().analyze(source, f"{key}.docx"),
        key,
        org_constants=CONSTANTS if constants is None else constants,
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    for candidate in generation.candidates:
        candidate.status = CandidateStatus.ACCEPTED
    return generation


def rich(*lines: str) -> str:
    return json.dumps(
        {
            "type": "doc",
            "content": [
                {"type": "paragraph", "content": [{"type": "text", "text": line}]}
                for line in lines
            ],
        }
    )


def fill(key: str, values: dict[str, str], constants: dict[str, str] | None = None) -> DocxDocument:
    source = build(key, constants)
    output = DocxFiller().fill(
        source,
        review(key, source, constants),
        FillRequest(values=values),
        allow_missing_required=True,
    )
    return Document(BytesIO(output))


def test_the_example_preset_declares_every_nd30_document_type() -> None:
    assert len(ALL_KEYS) == 20


@pytest.mark.parametrize("key", ALL_KEYS)
def test_every_document_type_renders_with_its_declared_fields(key: str) -> None:
    source = build(key)
    generation = review(key, source)
    document = Document(BytesIO(source))

    keys = [candidate.id for candidate in generation.candidates]
    assert len(keys) == len(set(keys))
    assert document.sections[0].left_margin is not None
    if key == "phu_luc":
        assert document.tables == []
        assert keys == ["so_thu_tu", "tieu_de", "chi_dan", "noi_dung"]
        return
    assert len(document.tables) == 2  # header and footer
    cells = document.tables[0].rows[0].cells
    header = [paragraph.text for cell in cells for paragraph in cell.paragraphs]
    assert "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM" in header
    assert "Độc lập - Tự do - Hạnh phúc" in header
    assert {"so_ky_hieu", "ngay_ban_hanh", "noi_nhan", "ho_ten"} <= set(keys)
    assert "dia_danh" not in keys  # the place is a template constant here
    footer = document.tables[1]
    assert [p.text for p in footer.cell(0, 1).paragraphs][:2] == ["KT.", "PHÓ HIỆU TRƯỞNG"]


def test_generated_frame_shows_dots_and_keeps_the_field_key_in_a_bookmark() -> None:
    source = build("quyet_dinh")
    with ZipFile(BytesIO(source)) as archive:
        xml = archive.read("word/document.xml").decode("utf-8")
    assert "{{" not in xml
    assert "docfill_field_so_ky_hieu_" in xml
    assert "docfill_field_noi_nhan_" in xml
    assert "docfill_field_ho_ten_" in xml
    frame = Document(BytesIO(source))
    paragraphs = list(frame.paragraphs)
    subject_index = next(
        index for index, paragraph in enumerate(paragraphs) if paragraph.text.startswith("Về việc")
    )
    assert paragraphs[subject_index].text.count("…") > 4
    rule = paragraphs[subject_index + 1]
    rule_properties = rule._p.pPr
    assert rule_properties is not None
    assert rule_properties.find(qn("w:pBdr")) is not None

    document = fill(
        "quyet_dinh",
        {
            "so_ky_hieu": "12/QĐ-T",
            "noi_nhan": rich("- Lưu: VT."),
            "ho_ten": "Nguyễn Văn A",
            "noi_dung": rich("Nội dung quyết định."),
        },
    )
    header = "\n".join(
        paragraph.text
        for row in document.tables[0].rows
        for cell in row.cells
        for paragraph in cell.paragraphs
    )
    footer = "\n".join(
        paragraph.text
        for row in document.tables[1].rows
        for cell in row.cells
        for paragraph in cell.paragraphs
    )
    body = "\n".join(paragraph.text for paragraph in document.paragraphs)
    assert "Số: 12/QĐ-T" in header
    assert "Nguyễn Văn A" in footer
    assert "- Lưu: VT." in footer
    assert "Nội dung quyết định." in body
    assert "docfill_field_" not in document.element.xml


def test_document_types_differ_in_the_blocks_they_contain() -> None:
    expectations = {
        "quyet_dinh": ("tham_quyen_ban_hanh", "can_cu", "theo_de_nghi", "noi_dung"),
        "cong_van": ("trich_yeu_cong_van", "kinh_gui", "noi_dung"),
        "to_trinh": ("trich_yeu", "kinh_gui", "noi_dung_de_xuat", "kinh_phi_du_kien"),
        "thong_bao": ("trich_yeu", "noi_dung"),
    }
    for key, expected in expectations.items():
        keys = {candidate.id for candidate in review(key, build(key)).candidates}
        assert set(expected) <= keys, key
    assert "kinh_gui" not in {c.id for c in review("thong_bao", build("thong_bao")).candidates}
    assert Document(BytesIO(build("quyet_dinh"))).paragraphs[0].text == "QUYẾT ĐỊNH"
    assert Document(BytesIO(build("thong_bao"))).paragraphs[0].text == "THÔNG BÁO"


def test_blocks_follow_the_preset_layout_numbers() -> None:
    document = Document(BytesIO(build("cong_van")))
    recipient = next(
        paragraph for paragraph in document.paragraphs if paragraph.text.startswith("Kính gửi:")
    )
    assert recipient.paragraph_format.left_indent is not None
    assert round(recipient.paragraph_format.left_indent.mm) == 25  # recipients_top.indent_left
    title = Document(BytesIO(build("to_trinh"))).paragraphs[0]
    assert title.paragraph_format.space_before is not None  # one blank line before the title


def test_rules_under_header_and_title_lines_are_drawn_and_shortened() -> None:
    document = Document(BytesIO(build("to_trinh")))
    header_left = document.tables[0].cell(0, 0).paragraphs
    header_right = document.tables[0].cell(0, 1).paragraphs
    ruled = [
        paragraph
        for paragraph in (*header_left, *header_right, *document.paragraphs)
        if paragraph._p.pPr is not None and paragraph._p.pPr.find(qn("w:pBdr")) is not None
    ]
    assert len(ruled) == 3  # tiêu ngữ, cơ quan ban hành, trích yếu
    indents = [p.paragraph_format.left_indent for p in ruled]
    assert all(indent is not None and indent > 0 for indent in indents)


def test_page_number_is_centered_in_the_header_and_hidden_on_the_first_page() -> None:
    document = Document(BytesIO(build("quyet_dinh")))
    section = document.sections[0]
    assert section.different_first_page_header_footer is True
    assert "PAGE" in section.header.paragraphs[0]._p.xml


def test_no_parent_agency_removes_the_governing_org_line() -> None:
    document = Document(BytesIO(build("to_trinh", {**CONSTANTS, "no_parent_agency": "true"})))
    cell = [p.text for p in document.tables[0].cell(0, 0).paragraphs]
    assert cell[0] == "TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN"
    assert "CƠ QUAN CHỦ QUẢN" not in cell


def test_can_cu_and_noi_nhan_lines_become_one_paragraph_each() -> None:
    document = fill(
        "quyet_dinh",
        {
            "can_cu": rich("Luật Giáo dục đại học;", " Điều lệ trường."),
            "noi_nhan": rich("- Như Điều 2;", "- Lưu: VT."),
            "noi_dung": rich("Điều 1. Phê duyệt.", "Điều 2. Có hiệu lực."),
        },
    )
    texts = [paragraph.text for paragraph in document.paragraphs]
    assert "Căn cứ Luật Giáo dục đại học;" in texts
    assert "Căn cứ Điều lệ trường." in texts
    assert "Điều 1. Phê duyệt." in texts and "Điều 2. Có hiệu lực." in texts
    receivers = [p.text for p in document.tables[1].cell(0, 0).paragraphs]
    assert receivers == ["Nơi nhận:", "- Như Điều 2;", "- Lưu: VT."]
    assert not any(p._p.findall(qn("w:bookmarkStart")) for p in document.paragraphs)


def test_empty_optional_paragraphs_are_removed_instead_of_leaving_labels() -> None:
    document = fill("quyet_dinh", {"trich_yeu": "phê duyệt kế hoạch năm học"})
    texts = [paragraph.text for paragraph in document.paragraphs]
    assert not any("Theo đề nghị của" in text for text in texts)
    assert not any(text.startswith("Căn cứ") for text in texts)

    proposal = fill("to_trinh", {"trich_yeu": "đề xuất kế hoạch hoạt động"})
    assert not any(p.text.startswith("Kinh phí dự kiến") for p in proposal.paragraphs)
    assert not any(p.text.startswith("Kính gửi") for p in proposal.paragraphs)


def test_kinh_gui_stays_on_one_line_for_one_recipient_and_lists_several() -> None:
    single = fill("cong_van", {"kinh_gui": "Ban Giám hiệu"})
    assert "Kính gửi: Ban Giám hiệu" in [p.text for p in single.paragraphs]

    many = fill("cong_van", {"kinh_gui": rich("- Khoa Toán;", "- Khoa Lý.")})
    texts = [p.text.rstrip() for p in many.paragraphs]
    start = texts.index("Kính gửi:")
    assert texts[start : start + 3] == ["Kính gửi:", "- Khoa Toán;", "- Khoa Lý."]


def test_date_prints_in_the_decree_30_long_form() -> None:
    document = fill("to_trinh", {"ngay_ban_hanh": "2026-03-05"})
    cell = document.tables[0].cell(1, 1).paragraphs[0].text
    assert cell == "Thành phố Hồ Chí Minh, ngày 05 tháng 3 năm 2026"
    january = fill("to_trinh", {"ngay_ban_hanh": "2026-01-15"})
    assert "ngày 15 tháng 01 năm 2026" in january.tables[0].cell(1, 1).paragraphs[0].text


def test_a_blank_place_becomes_a_field_for_each_document() -> None:
    constants = {key: value for key, value in CONSTANTS.items() if key != "place"}
    keys = {c.id for c in review("to_trinh", build("to_trinh", constants), constants).candidates}
    assert "dia_danh" in keys


@pytest.mark.parametrize(
    ("rule", "value", "fails"),
    [
        ("so_ky_hieu:TTr", "12/TTr-ĐHKHTN", False),
        ("so_ky_hieu:TTr", "05/TTr-ĐHKHTN", False),
        ("so_ky_hieu:TTr", "…/TTr-ĐHKHTN", False),
        ("so_ky_hieu:TTr", "5/TTr-ĐHKHTN", True),
        ("so_ky_hieu:TTr", "12/QĐ-ĐHKHTN", True),
        ("so_ky_hieu:TTr", "Số: 12/TTr-ĐHKHTN", True),
        ("so_ky_hieu:", "12/ĐHKHTN-PĐT", False),
        ("so_ky_hieu_doan:KH", "05-KH/ĐTN", False),
        ("so_ky_hieu_doan:HD", "03-HD/ĐTN-BTC", False),
        ("so_ky_hieu_doan:KH", "527-KH/TWĐTN-BTG", False),
        ("so_ky_hieu_doan:KH", "…-KH/ĐTN", False),
        ("so_ky_hieu_doan:KH", "5-KH/ĐTN", True),
        ("so_ky_hieu_doan:KH", "12/KH-ĐHKHTN", True),
        ("so_ky_hieu_doan:KH", "05-BC/ĐTN", True),
        ("so_ky_hieu_doan:KH", "Số: 05-KH/ĐTN", True),
        ("so_ky_hieu_doan:", "68-CV/ĐTNHVNH", False),
        ("uppercase", "HIỆU TRƯỞNG", False),
        ("uppercase", "Hiệu trưởng", True),
        ("ends:.", "Trưởng phòng Đào tạo.", False),
        ("ends:.", "Trưởng phòng Đào tạo", True),
        ("can_cu", "Luật A;\nLuật B.", False),
        ("can_cu", "Luật A;\nLuật B;", True),
        ("can_cu", "Căn cứ Luật A.", True),
        ("kinh_gui", "Ban Giám hiệu", False),
        ("kinh_gui", "- Khoa A;\n- Khoa B.", False),
        ("kinh_gui", "Khoa A;\nKhoa B.", True),
        ("noi_nhan", "- Như trên;\n- Lưu: VT.", False),
        ("noi_nhan", "- Như trên;\n- Lưu VT.", True),
        ("noi_nhan", "Như trên;\n- Lưu: VT.", True),
        ("noi_nhan", "- Như trên.\n- Lưu: VT.", True),
    ],
)
def test_format_rules_check_decree_30_conventions(rule: str, value: str, fails: bool) -> None:
    assert (format_failure("Trường", value, rule) is not None) is fails


def test_preset_detail_and_preview_endpoints(
    client: TestClient, owner: User, postgres_sessions: sessionmaker[Session]
) -> None:
    with postgres_sessions.begin() as db:
        preset = FormattingPreset(
            slug="nd30-detail-test",
            version=1,
            name="ND30 detail",
            is_builtin=False,
            status="published",
            core=PRESET["core"],
            advanced=PRESET["advanced"],
            document_types=PRESET["document_types"],
            unruled=PRESET["unruled"],
            created_by=owner.id,
        )
        db.add(preset)
        db.flush()
        preset_id = preset.id

    detail = client.get(f"/api/presets/{preset_id}")
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert body["page"]["margin"] == {"top": 20, "bottom": 20, "left": 30, "right": 15}
    assert body["font"]["family"] == "Times New Roman"
    assert {style["role"] for style in body["styles"]} >= {"quoc_hieu", "body", "phu_luc_title"}
    assert len(body["document_types"]) == 20
    quyet_dinh = next(item for item in body["document_types"] if item["key"] == "quyet_dinh")
    assert [field["key"] for field in quyet_dinh["fields"]][:4] == [
        "so_ky_hieu",
        "dia_danh",
        "ngay_ban_hanh",
        "trich_yeu",
    ]
    assert quyet_dinh["noi_nhan_defaults"] == ["- Như Điều ...;"]
    assert any(item["key"] == "issuing_org" for item in quyet_dinh["org_constants"])
    assert body["semantic_criteria"] and body["manual_checks"]
    assert any(rule["role"] == "tieu_ngu" for rule in body["decorations"])

    preview = client.post(
        f"/api/presets/{preset_id}/preview",
        json={"document_type_key": "cong_van", "org_constants": {"issuing_org": "TRƯỜNG X"}},
    )
    assert preview.status_code == 200, preview.text
    assert "TRƯỜNG X" in preview.json()["html"]
    assert "Kính gửi" in preview.json()["html"]
    assert {field["key"] for field in preview.json()["fields"]} >= {"kinh_gui", "noi_dung"}

    assert client.get("/api/presets/999999").status_code == 404
    unsupported = client.post(
        f"/api/presets/{preset_id}/preview", json={"document_type_key": "bien_ban"}
    )
    assert unsupported.status_code == 422


def test_created_quyet_dinh_template_carries_typed_fields_and_format_rules(
    client: TestClient, owner: User, postgres_sessions: sessionmaker[Session]
) -> None:
    with postgres_sessions.begin() as db:
        preset = FormattingPreset(
            slug="nd30-check-test",
            version=1,
            name="ND30 check",
            is_builtin=False,
            status="published",
            core=PRESET["core"],
            advanced=PRESET["advanced"],
            document_types=PRESET["document_types"],
            created_by=owner.id,
        )
        db.add(preset)
        db.flush()
        preset_id = preset.id

    created = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": preset_id,
            "document_type_key": "quyet_dinh",
            "name": "Quyết định mẫu",
            "org_constants": CONSTANTS,
        },
    )
    assert created.status_code == 201, created.text
    candidates = {item["id"]: item for item in created.json()["review"]["candidates"]}
    assert candidates["can_cu"]["type"] == "long_text"
    assert candidates["can_cu"]["rules"]["required"] is True
    assert candidates["can_cu"]["rules"]["format"] == "can_cu"
    assert candidates["so_ky_hieu"]["rules"]["format"] == "so_ky_hieu:QĐ"
    assert candidates["ngay_ban_hanh"]["type"] == "date"


def test_a_preset_quyet_dinh_exports_only_when_it_follows_the_decree_30_format(
    client: TestClient, owner: User, postgres_sessions: sessionmaker[Session]
) -> None:
    with postgres_sessions.begin() as db:
        preset = FormattingPreset(
            slug="nd30-e2e-test",
            version=1,
            name="ND30 e2e",
            is_builtin=False,
            status="published",
            core=PRESET["core"],
            advanced=PRESET["advanced"],
            document_types=PRESET["document_types"],
            created_by=owner.id,
        )
        db.add(preset)
        db.flush()
        preset_id = preset.id

    created = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": preset_id,
            "document_type_key": "quyet_dinh",
            "name": "Quyết định e2e",
            "org_constants": CONSTANTS,
        },
    )
    assert created.status_code == 201, created.text
    template = created.json()
    candidates = [
        {**candidate, "status": CandidateStatus.ACCEPTED}
        for candidate in template["review"]["candidates"]
    ]
    reviewed = client.put(
        f"/api/templates/{template['id']}/field-review",
        json={"revision": template["review"]["revision"], "candidates": candidates},
    )
    assert reviewed.status_code == 200, reviewed.text
    assert client.post(f"/api/templates/{template['id']}/publish").status_code == 200
    draft = client.post(
        f"/api/templates/{template['id']}/drafts", json={"title": "Quyết định bổ nhiệm"}
    ).json()["draft"]

    complete = {
        "trich_yeu": "bổ nhiệm Trưởng phòng Đào tạo",
        "tham_quyen_ban_hanh": "HIỆU TRƯỞNG TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN",
        "can_cu": rich("Luật Giáo dục đại học;", "Điều lệ trường."),
        "noi_dung": rich("Điều 1. Bổ nhiệm ông Nguyễn Văn A.", "Điều 2. Có hiệu lực từ ngày ký."),
    }
    bad = {**complete, "so_ky_hieu": "5/TTr-X", "can_cu": rich("Luật A;", "Luật B;")}
    saved = client.put(
        f"/api/drafts/{draft['id']}", json={"expected_version": 1, "field_values": bad}
    )
    assert saved.status_code == 200, saved.text
    blocked = client.post(
        f"/api/drafts/{draft['id']}/exports",
        json={"expected_version": 2, "format": "docx", "purpose": "final_export"},
    )
    assert blocked.status_code == 422
    codes = blocked.json()["detail"]["gate"]["blocking_codes"]
    assert "rule.so_ky_hieu.format" in codes
    assert "rule.can_cu.format" in codes

    good = {**complete, "so_ky_hieu": "05/QĐ-ĐHKHTN"}
    assert (
        client.put(
            f"/api/drafts/{draft['id']}", json={"expected_version": 2, "field_values": good}
        ).status_code
        == 200
    )
    exported = client.post(
        f"/api/drafts/{draft['id']}/exports",
        json={"expected_version": 3, "format": "docx", "purpose": "final_export"},
    )
    assert exported.status_code == 200, exported.text
    paragraphs = [p.text for p in Document(BytesIO(exported.content)).paragraphs]
    assert "Căn cứ Luật Giáo dục đại học;" in paragraphs
    assert "Điều 2. Có hiệu lực từ ngày ký." in paragraphs


def test_document_number_style_switches_the_so_ky_hieu_rule() -> None:
    def rule(advanced: dict[str, Any]) -> str | None:
        review = apply_preset_field_defaults(
            DocxAnalyzer().analyze(
                build_supported_preset_docx(
                    "ke_hoach",
                    CONSTANTS,
                    core=PRESET["core"],
                    advanced=advanced,
                    document_types=PRESET["document_types"],
                ),
                "x.docx",
            ),
            "ke_hoach",
            org_constants=CONSTANTS,
            advanced=advanced,
            document_types=PRESET["document_types"],
        )
        return next(c.rules.format for c in review.candidates if c.id == "so_ky_hieu")

    assert rule(PRESET["advanced"]) == "so_ky_hieu:KH"
    doan = {**PRESET["advanced"], "document_number": {"style": "doan"}}
    assert rule(doan) == "so_ky_hieu_doan:KH"


def test_a_youth_union_preset_accepts_doan_numbers_and_rejects_decree_30_numbers(
    client: TestClient, owner: User, postgres_sessions: sessionmaker[Session]
) -> None:
    with postgres_sessions.begin() as db:
        preset = FormattingPreset(
            slug="doan-e2e-test",
            version=1,
            name="Đoàn e2e",
            is_builtin=False,
            status="published",
            core=PRESET["core"],
            advanced={**PRESET["advanced"], "document_number": {"style": "doan"}},
            document_types=PRESET["document_types"],
            created_by=owner.id,
        )
        db.add(preset)
        db.flush()
        preset_id = preset.id

    template = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": preset_id,
            "document_type_key": "ke_hoach",
            "name": "Kế hoạch Đoàn e2e",
            "org_constants": CONSTANTS,
        },
    ).json()
    candidates = [
        {**candidate, "status": CandidateStatus.ACCEPTED}
        for candidate in template["review"]["candidates"]
    ]
    assert (
        client.put(
            f"/api/templates/{template['id']}/field-review",
            json={"revision": template["review"]["revision"], "candidates": candidates},
        ).status_code
        == 200
    )
    assert client.post(f"/api/templates/{template['id']}/publish").status_code == 200
    draft = client.post(
        f"/api/templates/{template['id']}/drafts", json={"title": "Kế hoạch Đoàn"}
    ).json()["draft"]
    base = {
        "trich_yeu": "tổ chức Ngày hội Đoàn viên",
        "noi_dung": rich("I. MỤC ĐÍCH", "Tạo sân chơi cho đoàn viên."),
    }

    def final_export(number: str, version: int) -> Any:
        saved = client.put(
            f"/api/drafts/{draft['id']}",
            json={"expected_version": version, "field_values": {**base, "so_ky_hieu": number}},
        )
        assert saved.status_code == 200, saved.text
        return client.post(
            f"/api/drafts/{draft['id']}/exports",
            json={"expected_version": version + 1, "format": "docx", "purpose": "final_export"},
        )

    blocked = final_export("12/KH-ĐHKHTN", 1)
    assert blocked.status_code == 422
    assert "rule.so_ky_hieu.format" in blocked.json()["detail"]["gate"]["blocking_codes"]
    allowed = final_export("05-KH/ĐTN", 2)
    assert allowed.status_code == 200, allowed.text
