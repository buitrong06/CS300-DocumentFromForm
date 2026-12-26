from __future__ import annotations

from io import BytesIO
from typing import Any

import pytest
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import FormattingPreset, User
from app.modules.presets.importer import PresetImportError, _xml_int, analyze_preset_docx
from app.modules.presets.router import document_type_keys
from app.modules.presets.service import merge_blocks


def _save(document: Any) -> bytes:
    stream = BytesIO()
    document.save(stream)
    return stream.getvalue()


def test_xml_int_accepts_float_text_and_rejects_garbage() -> None:
    assert _xml_int("28.0") == 28
    assert _xml_int("28") == 28
    with pytest.raises(PresetImportError):
        _xml_int("abc")


def test_import_reads_float_sz_in_doc_defaults() -> None:
    document = Document()
    document.add_paragraph("Nội dung")
    size = document.styles.element.find(
        f"{qn('w:docDefaults')}/{qn('w:rPrDefault')}/{qn('w:rPr')}/{qn('w:sz')}"
    )
    if size is None:
        pytest.skip("no default size element in template")
    size.set(qn("w:val"), "28.0")
    result = analyze_preset_docx(_save(document), "mau.docx")
    assert result.core["font"]


def test_import_detects_page_number_in_footer() -> None:
    document = Document()
    document.add_paragraph("Nội dung văn bản")
    paragraph = document.sections[0].footer.paragraphs[0]
    run = paragraph.add_run()
    for kind in ("begin", None, "end"):
        if kind is None:
            element = OxmlElement("w:instrText")
            element.text = "PAGE"
        else:
            element = OxmlElement("w:fldChar")
            element.set(qn("w:fldCharType"), kind)
        run._r.append(element)
    result = analyze_preset_docx(_save(document), "mau.docx")
    page_number = result.advanced["page_rules"]["page_number"]
    assert page_number["position"].startswith("footer_")


def test_import_detects_q_signature_authority() -> None:
    document = Document()
    document.add_paragraph("Căn cứ Luật Giáo dục;")
    for text in ("Q. HIỆU TRƯỞNG", "PHÓ HIỆU TRƯỞNG", "Nguyễn Văn A"):
        paragraph = document.add_paragraph(text)
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        paragraph.runs[0].bold = True
    result = analyze_preset_docx(_save(document), "mau.docx")
    assert "quyen_han" in result.detected_roles


def test_document_type_keys_follow_canonical_order_not_alphabetical() -> None:
    document_types: dict[str, Any] = {
        "phu_luc": {},
        "cong_van": {},
        "van_ban_co_ten_loai": {"variants": {"to_trinh": {}, "chi_thi": {}, "thong_cao": {}}},
        "quyet_dinh": {},
    }
    keys = document_type_keys(document_types)
    assert keys == ["quyet_dinh", "chi_thi", "to_trinh", "thong_cao", "cong_van", "phu_luc"]
    assert keys != sorted(keys)


def test_layout_merge_keeps_base_header_rows_and_cleared_margin() -> None:
    base = FormattingPreset(
        core={
            "page": {
                "size": "A4",
                "orientation": "portrait",
                "margin": {"top": 25, "bottom": 20, "left": 30, "right": 15},
            },
            "font": {"family": "Times New Roman"},
            "styles": {
                "quoc_hieu": {
                    "size": 13,
                    "size_allowed": [12, 13],
                    "fixed_text": "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",
                    "bold": True,
                    "case": "upper",
                },
                "body": {"size": 14},
            },
        },
        advanced={
            "layout": {
                "header": {
                    "type": "borderless_table",
                    "columns": [0.42, 0.58],
                    "rows": [
                        [["co_quan_chu_quan", "co_quan_ban_hanh"], ["quoc_hieu", "tieu_ngu"]],
                        [["so_ky_hieu", "trich_yeu_cong_van?"], ["dia_danh_ngay"]],
                    ],
                }
            },
            "styles": {"phu_luc_label": {"size": 14, "bold": True}},
        },
        document_types={},
        unruled={},
        evidence={},
    )
    merged = merge_blocks(
        base,
        {
            "page": {
                "size": "A4",
                "orientation": "portrait",
                "margin": {"top": None, "bottom": 20, "left": 30, "right": 15},
            },
            "font": {"family": "Times New Roman"},
            "styles": {"quoc_hieu": {"size": 13}},
        },
        {
            "layout": {
                "header": {
                    "rows": [
                        [["co_quan_ban_hanh"], ["quoc_hieu", "tieu_ngu"]],
                        [["so_ky_hieu"], ["dia_danh_ngay"]],
                    ]
                }
            },
            "styles": {"phu_luc_label": {"size": 13}},
        },
    )
    rows = merged.advanced["layout"]["header"]["rows"]
    assert rows[1][0] == ["so_ky_hieu", "trich_yeu_cong_van?"]
    assert rows[0][0] == ["co_quan_chu_quan", "co_quan_ban_hanh"]
    style = merged.core["styles"]["quoc_hieu"]
    assert style["size_allowed"] == [12, 13]
    assert style["fixed_text"].startswith("CỘNG HÒA")
    assert style["bold"] is True and style["case"] == "upper"
    assert merged.advanced["styles"]["phu_luc_label"] == {"size": 13, "bold": True}
    assert merged.core["page"]["margin"]["top"] is None


def test_slug_version_one_collides_for_a_non_published_preset(
    client: TestClient, owner: User, postgres_sessions: sessionmaker[Session]
) -> None:
    slug = f"ten-da-luu-u{owner.id}"
    with postgres_sessions.begin() as db:
        db.add(
            FormattingPreset(
                slug=slug,
                version=1,
                name="Bản đang rà soát",
                status="reviewing",
                is_builtin=False,
                created_by=owner.id,
            )
        )
    response = client.post(
        "/api/presets",
        json={
            "name": "Ten Da Luu",
            "base_preset_id": None,
            "core": {
                "page": {
                    "size": "A4",
                    "orientation": "portrait",
                    "margin": {"top": 20, "bottom": 20, "left": 30, "right": 15},
                },
                "font": {"family": "Times New Roman"},
                "styles": {"body": {"size": 14}},
            },
            "advanced": {},
            "evidence": {},
        },
    )
    assert response.status_code == 409, response.text
