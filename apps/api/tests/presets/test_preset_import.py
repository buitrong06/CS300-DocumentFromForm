"""UC-A01: import a sample DOCX, review its values, save the preset, and build from it."""

from io import BytesIO
from typing import Any
from urllib.parse import quote

import pytest
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.shared import Mm, Pt
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import FormattingPreset, User
from app.core.seed import load_preset_example_yaml
from app.modules.presets.importer import analyze_preset_docx
from app.modules.templates.lifecycle import build_supported_preset_docx

PRESET = load_preset_example_yaml()
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
CONSTANTS = {"issuing_org": "TRƯỜNG X", "governing_org": "ĐẠI HỌC Y", "signer_title": "HIỆU TRƯỞNG"}


def generated(key: str = "quyet_dinh") -> bytes:
    return build_supported_preset_docx(
        key,
        CONSTANTS,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )


def sample_letter() -> bytes:
    """A hand-made administrative letter with the typical Vietnamese labels."""
    document = Document()
    section = document.sections[0]
    section.page_width, section.page_height = Mm(210), Mm(297)
    section.left_margin, section.right_margin = Mm(30), Mm(15)
    section.top_margin, section.bottom_margin = Mm(20), Mm(20)
    document.styles["Normal"].font.name = "Times New Roman"

    def add(
        text: str, size: int, *, bold: bool = False, italic: bool = False, align: Any = None
    ) -> Any:
        paragraph = document.add_paragraph()
        run = paragraph.add_run(text)
        run.font.size = Pt(size)
        run.bold, run.italic = bold, italic
        if align is not None:
            paragraph.alignment = align
        return paragraph

    center, justify = WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.JUSTIFY
    add("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", 13, bold=True, align=center)
    add("Độc lập - Tự do - Hạnh phúc", 14, bold=True, align=center)
    add("Số: 12/QĐ-ABC", 13, align=center)
    add("Hà Nội, ngày 5 tháng 3 năm 2026", 14, italic=True, align=center)
    add("QUYẾT ĐỊNH", 14, bold=True, align=center)
    add("Về việc bổ nhiệm Trưởng phòng", 14, bold=True, align=center)
    for text in ("Căn cứ Luật Giáo dục đại học;", "Căn cứ Điều lệ trường;"):
        paragraph = add(text, 14, italic=True, align=justify)
        paragraph.paragraph_format.first_line_indent = Mm(12.7)
    for number in range(1, 4):
        paragraph = add(
            f"Điều {number}. " + "Nội dung quy định chi tiết của điều khoản này. " * 2,
            14,
            align=justify,
        )
        paragraph.paragraph_format.first_line_indent = Mm(12.7)
        paragraph.paragraph_format.space_after = Pt(6)
        paragraph.paragraph_format.line_spacing = 1.15
    add("Nơi nhận:", 12, bold=True, italic=True)
    add("- Như Điều 3;", 11)
    add("- Lưu: VT.", 11)
    add("HIỆU TRƯỞNG", 14, bold=True, align=center)
    add("", 14, align=center)
    add("Nguyễn Văn A", 14, bold=True, align=center)
    return save(document)


def save(document: Any) -> bytes:
    stream = BytesIO()
    document.save(stream)
    return stream.getvalue()


def post_import(client: TestClient, content: bytes, filename: str = "mau.docx") -> Any:
    return client.post(
        "/api/presets/import",
        content=content,
        headers={"Content-Type": DOCX, "X-Filename": quote(filename)},
    )


# --- reading ---------------------------------------------------------------------


def test_import_reads_page_font_and_roles_from_a_typical_letter() -> None:
    result = analyze_preset_docx(sample_letter(), "mau-quyet-dinh.docx")

    assert result.core["page"] == {
        "size": "A4",
        "orientation": "portrait",
        "margin": {"top": 20, "bottom": 20, "left": 30, "right": 15},
    }
    assert result.core["font"]["family"] == "Times New Roman"
    styles = result.core["styles"]
    assert styles["quoc_hieu"]["size"] == 13 and styles["quoc_hieu"]["bold"] is True
    assert styles["quoc_hieu"]["fixed_text"] == "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"
    assert styles["can_cu"] == {
        "size": 14,
        "case": "normal",
        "italic": True,
        "align": "justify",
        "first_line_indent": 12.7,
    }
    assert styles["dieu"]["size"] == 14
    assert styles["noi_nhan_label"]["size"] == 12
    assert styles["noi_nhan_item"]["size"] == 11
    assert styles["chuc_vu"]["case"] == "upper"
    assert styles["ho_ten"]["bold"] is True
    assert result.suggested_name == "mau quyet dinh"
    assert "dia_danh_ngay" in result.detected_roles
    assert "kinh_gui" in result.missing_roles


def test_import_keeps_the_source_of_every_value_and_flags_what_it_could_not_find() -> None:
    result = analyze_preset_docx(sample_letter(), "mau.docx")

    evidence = result.evidence["core.styles.can_cu"]
    assert evidence["kind"] == "docx" and evidence["review"] == "unreviewed"
    assert evidence["quote"] == "Căn cứ Luật Giáo dục đại học;"
    assert result.evidence["source"]["sha256"] == result.sha256
    missing = {flag.path for flag in result.flags if flag.level == "missing"}
    assert "core.styles.kinh_gui" in missing
    assert any("signing_overlays" in text for text in result.unsupported)


def test_a_preset_generated_from_nd30_reads_back_its_header_layout_and_rules() -> None:
    result = analyze_preset_docx(generated(), "roundtrip.docx")

    header = result.advanced["layout"]["header"]
    assert header["type"] == "borderless_table"
    assert header["columns"] == [0.42, 0.58]
    assert header["rows"][0] == [
        ["co_quan_chu_quan", "co_quan_ban_hanh"],
        ["quoc_hieu", "tieu_ngu"],
    ]
    assert result.advanced["layout"]["footer"]["rows"][0][1] == ["chuc_vu", "ho_ten"]
    assert "rule_below" in result.advanced["decorations"]["tieu_ngu"]
    assert result.advanced["page_rules"]["page_number"]["show_on_first_page"] is False
    assert result.core["styles"]["co_quan_chu_quan"]["optional"] is True


def test_import_flags_values_that_disagree_between_paragraphs() -> None:
    document = Document(BytesIO(sample_letter()))
    last = [p for p in document.paragraphs if p.text.startswith("Căn cứ")][-1]
    for run in last.runs:
        run.font.size = Pt(12)
    result = analyze_preset_docx(save(document), "mau.docx")

    flags = [flag for flag in result.flags if flag.path == "core.styles.can_cu.size"]
    assert flags and flags[0].level == "uncertain"


def test_import_lists_objects_it_cannot_read() -> None:
    document = Document(BytesIO(sample_letter()))
    box = OxmlElement("w:txbxContent")
    document.paragraphs[0]._p.append(box)
    result = analyze_preset_docx(save(document), "mau.docx")

    assert any("Hộp văn bản" in text for text in result.unsupported)


def test_import_flags_a_page_that_is_not_a_four() -> None:
    document = Document(BytesIO(sample_letter()))
    document.sections[0].page_width = Mm(297)
    document.sections[0].page_height = Mm(420)
    result = analyze_preset_docx(save(document), "mau.docx")

    assert result.core["page"]["size"] == "A3"
    assert any(flag.path == "core.page.size" for flag in result.flags)


@pytest.mark.parametrize(
    ("content", "filename", "status"),
    [
        (b"not a docx", "mau.docx", 422),
        (b"PK\x03\x04", "mau.docx", 422),
        (b"x", "mau.pdf", 422),
    ],
)
def test_import_rejects_unreadable_or_wrong_files(
    client: TestClient, content: bytes, filename: str, status: int
) -> None:
    assert post_import(client, content, filename).status_code == status


def test_import_rejects_an_empty_document(client: TestClient) -> None:
    assert post_import(client, save(Document())).status_code == 422


def test_import_endpoint_saves_nothing(
    client: TestClient, postgres_sessions: sessionmaker[Session]
) -> None:
    response = post_import(client, sample_letter())

    assert response.status_code == 200, response.text
    assert response.json()["core"]["page"]["size"] == "A4"
    with postgres_sessions() as db:
        assert db.query(FormattingPreset).count() == 0


# --- saving ----------------------------------------------------------------------


def builtin(postgres_sessions: sessionmaker[Session], owner: User) -> int:
    with postgres_sessions.begin() as db:
        preset = FormattingPreset(
            slug="nd30-2020",
            version=1,
            name="Thể thức ND30",
            is_builtin=True,
            status="published",
            core=PRESET["core"],
            advanced=PRESET["advanced"],
            document_types=PRESET["document_types"],
            unruled=PRESET["unruled"],
            created_by=owner.id,
        )
        db.add(preset)
        db.flush()
        return preset.id


def reviewed(client: TestClient) -> dict[str, Any]:
    imported = post_import(client, sample_letter()).json()
    return {
        "core": imported["core"],
        "advanced": imported["advanced"],
        "evidence": imported["evidence"],
    }


def test_saving_an_imported_preset_extends_the_base_and_can_build_every_type(
    client: TestClient, postgres_sessions: sessionmaker[Session], owner: User
) -> None:
    base_id = builtin(postgres_sessions, owner)
    saved = client.post(
        "/api/presets",
        json={"name": "Quyết định của Trường X", "base_preset_id": base_id, **reviewed(client)},
    )

    assert saved.status_code == 201, saved.text
    detail = saved.json()
    assert detail["name"] == "Quyết định của Trường X" and detail["is_builtin"] is False
    assert len(detail["document_types"]) == 20
    assert detail["page"]["margin"]["left"] == 30
    styles = {item["role"]: item["properties"] for item in detail["styles"]}
    assert styles["can_cu"]["first_line_indent"] == 12.7
    assert "so_trang" in styles, "roles missing from the sample are inherited from the base"
    assert [p["name"] for p in client.get("/api/presets").json()] == [
        "Thể thức ND30",
        "Quyết định của Trường X",
    ]
    with postgres_sessions() as db:
        row = db.get(FormattingPreset, detail["id"])
        assert row is not None
        assert row.parent_preset_id == base_id and row.created_by == owner.id
        assert row.evidence["core.styles.can_cu"]["quote"].startswith("Căn cứ")

    created = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": detail["id"],
            "document_type_key": "cong_van",
            "name": "Công văn Trường X",
            "org_constants": CONSTANTS,
        },
    )
    assert created.status_code == 201, created.text


def test_a_preset_without_a_base_still_builds_templates_for_all_types(client: TestClient) -> None:
    payload = reviewed(client)
    saved = client.post("/api/presets", json={"name": "Không kế thừa", **payload})

    assert saved.status_code == 201, saved.text
    keys = [item["key"] for item in saved.json()["document_types"]]
    assert len(keys) == 20 and keys[0] == "quyet_dinh"
    assert keys[keys.index("to_trinh") + 1 : keys.index("cong_van")] == [
        "thong_cao",
        "giay_uy_quyen",
        "phieu_gui",
        "phieu_chuyen",
        "phieu_bao",
    ]
    created = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": saved.json()["id"],
            "document_type_key": "to_trinh",
            "name": "Tờ trình",
            "org_constants": CONSTANTS,
        },
    )
    assert created.status_code == 201, created.text


def test_saving_requires_a_name_and_the_required_values(client: TestClient) -> None:
    payload = reviewed(client)
    blank = client.post("/api/presets", json={"name": "   ", **payload})
    assert blank.status_code == 422
    assert blank.json()["detail"]["issues"][0]["path"] == "name"

    broken = {**payload, "core": {**payload["core"], "styles": {}, "page": {"size": "A4"}}}
    response = client.post("/api/presets", json={"name": "Thiếu giá trị", **broken})
    paths = {issue["path"] for issue in response.json()["detail"]["issues"]}
    assert response.status_code == 422
    assert {"core.styles.body", "core.page.orientation", "core.page.margin.top"} <= paths

    payload["core"]["styles"]["body"]["size"] = 300
    payload["core"]["styles"]["body"]["align"] = "diagonal"
    response = client.post("/api/presets", json={"name": "Sai giá trị", **payload})
    paths = {issue["path"] for issue in response.json()["detail"]["issues"]}
    assert {"core.styles.body.size", "core.styles.body.align"} <= paths


def test_a_name_that_is_already_used_is_rejected(
    client: TestClient, postgres_sessions: sessionmaker[Session], owner: User
) -> None:
    builtin(postgres_sessions, owner)
    payload = reviewed(client)

    assert client.post("/api/presets", json={"name": "Mẫu A", **payload}).status_code == 201
    again = client.post("/api/presets", json={"name": "  mẫu   a ", **payload})
    assert again.status_code == 409
    assert again.json()["detail"]["issues"][0]["path"] == "name"
    assert client.post("/api/presets", json={"name": "THỂ THỨC ND30", **payload}).status_code == 409


def test_saving_with_an_unknown_base_is_not_found(client: TestClient) -> None:
    response = client.post(
        "/api/presets", json={"name": "Mẫu B", "base_preset_id": 999999, **reviewed(client)}
    )
    assert response.status_code == 404


# --- test render -----------------------------------------------------------------


def test_the_values_under_review_can_be_test_rendered_without_saving(
    client: TestClient, postgres_sessions: sessionmaker[Session], owner: User
) -> None:
    base_id = builtin(postgres_sessions, owner)
    payload = reviewed(client)
    response = client.post(
        "/api/presets/draft-preview",
        json={
            "base_preset_id": base_id,
            "core": payload["core"],
            "advanced": payload["advanced"],
            "document_type_key": "quyet_dinh",
            "org_constants": CONSTANTS,
        },
    )

    assert response.status_code == 200, response.text
    assert "TRƯỜNG X" in response.json()["html"]
    assert any(field["key"] == "trich_yeu" for field in response.json()["fields"])
    with postgres_sessions() as db:
        assert db.query(FormattingPreset).count() == 1

    unknown = client.post(
        "/api/presets/draft-preview",
        json={"core": payload["core"], "document_type_key": "nope"},
    )
    assert unknown.status_code == 422
    invalid = client.post(
        "/api/presets/draft-preview",
        json={"core": {"page": {}}, "document_type_key": "quyet_dinh"},
    )
    assert invalid.status_code == 422 and invalid.json()["detail"]["issues"]


def test_import_reads_start_end_alignment_written_by_word_and_libreoffice() -> None:
    """Regression: a `w:jc` of `end`/`start` (seen in real Đoàn documents) made the import crash."""
    document = Document()
    document.add_paragraph("Hà Nội, ngày 29 tháng 9 năm 2016")
    document.add_paragraph("KẾ HOẠCH").alignment = WD_ALIGN_PARAGRAPH.CENTER
    for paragraph in document.paragraphs[:1]:
        p_pr = paragraph._p.get_or_add_pPr()
        jc = OxmlElement("w:jc")
        jc.set("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}val", "end")
        p_pr.append(jc)
    buffer = BytesIO()
    document.save(buffer)

    view = analyze_preset_docx(buffer.getvalue(), "end.docx")

    assert view.core["styles"]["dia_danh_ngay"]["align"] == "right"


def _letter_with_number(code: str) -> bytes:
    document = Document()
    document.add_paragraph(f"Số: {code}")
    document.add_paragraph("Hà Nội, ngày 29 tháng 9 năm 2016")
    title = document.add_paragraph("KẾ HOẠCH")
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    buffer = BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def test_import_detects_the_youth_union_number_style_from_the_sample() -> None:
    view = analyze_preset_docx(_letter_with_number("527-KH/TWĐTN-BTG"), "doan.docx")

    assert view.advanced["document_number"] == {"style": "doan"}
    assert "advanced.document_number" in view.evidence


def test_import_keeps_the_decree_30_number_style_by_default() -> None:
    view = analyze_preset_docx(_letter_with_number("12/QĐ-ĐHYD"), "nd30.docx")

    assert "document_number" not in view.advanced
