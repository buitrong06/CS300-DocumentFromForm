"""Phase 1b regression tests: OOXML renderer, DocxFiller, and DocxPreviewRenderer fixes."""

from __future__ import annotations

import io
import json
import re
import zipfile
from io import BytesIO

from docx import Document
from docx.oxml.ns import qn
from fastapi.testclient import TestClient
from lxml import etree
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import FormattingPreset, User
from app.core.seed import load_preset_example_yaml
from app.modules.drafts.rich_text import RichTextRun
from app.modules.templates.lifecycle import apply_preset_field_defaults, build_supported_preset_docx
from app.modules.templates.preset_renderer import render_plan
from app.modules.templates.preset_skeletons import (
    FooterBlock,
    ParaBlock,
    ParaItem,
    Plan,
    ResolvedType,
)
from app.modules.templates.schemas import CandidateStatus, FillRequest
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.services.docx_filler import DocxFiller
from app.modules.templates.services.docx_preview import DocxPreviewRenderer

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
PRESET = load_preset_example_yaml()
CONSTANTS = {
    "governing_org": "ĐẠI HỌC QUỐC GIA TP. HCM",
    "issuing_org": "TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN",
    "place": "Thành phố Hồ Chí Minh",
    "signer_authority": "KT.",
    "signer_title": "PHÓ HIỆU TRƯỞNG",
    "address": "227 Nguyễn Văn Cừ, Quận 5, TP. HCM",
}


def _plan(modes: list[str]) -> Plan:
    resolved = ResolvedType(
        key="x", kind="x", name="x", ten_loai="x", abbr=None, sections=[], noi_nhan_defaults=[]
    )
    items = [ParaItem("body", f"Line {{{{f{i}}}}}", mode=m) for i, m in enumerate(modes)]
    return Plan(resolved=resolved, blocks=[ParaBlock(items=items)])


def _bookmark_names(data: bytes) -> list[str]:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        root = etree.fromstring(archive.read("word/document.xml"))
    return [
        name
        for m in root.iter(f"{{{W}}}bookmarkStart")
        if (name := m.get(f"{{{W}}}name")) is not None
    ]


def test_line_mode_bookmark_names_are_unique_and_prefixed() -> None:
    data = render_plan(_plan(["each", "each", "label", "drop"]), {}, {})
    names = _bookmark_names(data)
    line_names = [name for name in names if re.fullmatch(r"docfill_(each|label|drop)_\d+", name)]
    field_names = [name for name in names if name.startswith("docfill_field_")]
    assert len(line_names) == 4
    assert len(set(line_names)) == 4
    assert len(field_names) == 4
    assert all(re.fullmatch(r"docfill_field_f\d+_\d+", name) for name in field_names)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        xml = archive.read("word/document.xml").decode("utf-8")
    assert "{{" not in xml


def test_doc_defaults_zero_space_after_and_full_rfonts() -> None:
    source = build_supported_preset_docx(
        "to_trinh",
        CONSTANTS,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    doc = Document(BytesIO(source))
    defaults = doc.styles.element.find(qn("w:docDefaults"))
    assert defaults is not None
    spacing = defaults.find(f"{qn('w:pPrDefault')}/{qn('w:pPr')}/{qn('w:spacing')}")
    assert spacing is not None
    assert spacing.get(qn("w:after")) == "0"
    assert spacing.get(qn("w:line")) == "240"
    fonts = defaults.find(f"{qn('w:rPrDefault')}/{qn('w:rPr')}/{qn('w:rFonts')}")
    assert fonts is not None
    assert not any("Theme" in attr for attr in fonts.attrib)
    for slot in ("ascii", "hAnsi", "cs", "eastAsia"):
        assert fonts.get(qn(f"w:{slot}")) == "Times New Roman"


def test_borderless_table_zeroes_cell_margins_and_preserves_national_header_sizes() -> None:
    source = build_supported_preset_docx(
        "to_trinh",
        CONSTANTS,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    doc = Document(BytesIO(source))
    header_table = doc.tables[0]
    cell_mar = header_table._tbl.tblPr.find(qn("w:tblCellMar"))
    assert cell_mar is not None
    left_mar = cell_mar.find(qn("w:left"))
    right_mar = cell_mar.find(qn("w:right"))
    assert left_mar is not None and left_mar.get(qn("w:w")) == "0"
    assert right_mar is not None and right_mar.get(qn("w:w")) == "0"

    right_cell = header_table.cell(0, 1)
    quoc_hieu_run = right_cell.paragraphs[0].runs[0]
    tieu_ngu_run = right_cell.paragraphs[1].runs[0]
    assert quoc_hieu_run.font.size is not None and round(quoc_hieu_run.font.size.pt) == 13
    assert tieu_ngu_run.font.size is not None and round(tieu_ngu_run.font.size.pt) == 14

    narrow_core = {
        **PRESET["core"],
        "page": {
            **PRESET["core"]["page"],
            "margin": {"top": 20, "bottom": 20, "left": 35, "right": 20},
        },
    }
    narrow_doc = Document(
        BytesIO(
            build_supported_preset_docx(
                "to_trinh",
                CONSTANTS,
                core=narrow_core,
                advanced=PRESET["advanced"],
                document_types=PRESET["document_types"],
            )
        )
    )
    narrow_qh = narrow_doc.tables[0].cell(0, 1).paragraphs[0].runs[0]
    assert narrow_qh.font.size is not None and round(narrow_qh.font.size.pt) == 12


def test_render_plan_does_not_mutate_paraitem_inputs() -> None:
    resolved = ResolvedType(
        key="x", kind="x", name="x", ten_loai="x", abbr=None, sections=[], noi_nhan_defaults=[]
    )
    title_item = ParaItem("ten_loai", "QUYẾT ĐỊNH")
    signer_item = ParaItem("ho_ten", "{{ho_ten}}")
    plan = Plan(
        resolved=resolved,
        blocks=[
            ParaBlock(items=[title_item], space_before_one_line=True),
            FooterBlock(left=[], right=[signer_item], signature_lines=4),
        ],
    )
    render_plan(plan, PRESET["core"], PRESET["advanced"])
    assert title_item.space_before_pt is None
    assert signer_item.space_before_pt is None


def test_cong_van_places_address_in_first_page_footer_and_sets_pg_num_type() -> None:
    source = build_supported_preset_docx(
        "cong_van",
        CONSTANTS,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    doc = Document(BytesIO(source))
    section = doc.sections[0]
    assert section.different_first_page_header_footer is True
    footer_texts = [p.text for p in section.first_page_footer.paragraphs]
    assert "227 Nguyễn Văn Cừ, Quận 5, TP. HCM" in footer_texts
    assert "227 Nguyễn Văn Cừ, Quận 5, TP. HCM" not in [p.text for p in doc.paragraphs]
    pg_num = section._sectPr.find(qn("w:pgNumType"))
    assert pg_num is not None and pg_num.get(qn("w:start")) == "1"
    assert section.header_distance is not None and int(section.header_distance) > 0
    address = next(p for p in section.first_page_footer.paragraphs if "227 Nguyễn Văn Cừ" in p.text)
    borders = address._p.pPr.find(qn("w:pBdr")) if address._p.pPr is not None else None
    assert borders is not None
    tops = borders.findall(qn("w:top"))
    assert len(tops) == 1 and tops[0].get(qn("w:val")) == "single"
    assert address.paragraph_format.left_indent in (None, 0)


def test_symbol_below_renders_without_requiring_rule_below() -> None:
    resolved = ResolvedType(
        key="x", kind="x", name="x", ten_loai="x", abbr=None, sections=[], noi_nhan_defaults=[]
    )
    plan = Plan(
        resolved=resolved,
        blocks=[ParaBlock(items=[ParaItem("quoc_hieu", "ĐOÀN TNCS HỒ CHÍ MINH")])],
    )
    advanced = {"decorations": {"quoc_hieu": {"symbol_below": {"text": "***", "bold": True}}}}
    doc = Document(BytesIO(render_plan(plan, PRESET["core"], advanced)))
    assert [p.text for p in doc.paragraphs] == ["ĐOÀN TNCS HỒ CHÍ MINH", "***"]


def test_dynamic_rule_below_trich_yeu_scales_with_filled_text() -> None:
    source = build_supported_preset_docx(
        "to_trinh",
        CONSTANTS,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    gen = apply_preset_field_defaults(
        DocxAnalyzer().analyze(source, "to_trinh.docx"),
        "to_trinh",
        org_constants=CONSTANTS,
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    for c in gen.candidates:
        c.status = CandidateStatus.ACCEPTED

    def rule_indent(trich_yeu: str) -> int:
        filled = DocxFiller().fill(
            source, gen, FillRequest(values={"trich_yeu": trich_yeu}), allow_missing_required=True
        )
        assert _bookmark_names(filled) == []
        doc = Document(BytesIO(filled))
        ruled = [
            p
            for p in doc.paragraphs
            if p._p.pPr is not None and p._p.pPr.find(qn("w:pBdr")) is not None
        ]
        assert len(ruled) == 1
        assert ruled[0].paragraph_format.left_indent is not None
        return int(ruled[0].paragraph_format.left_indent)

    short_indent = rule_indent("họp")
    long_indent = rule_indent(
        "phê duyệt kế hoạch hoạt động học thuật và nghiên cứu khoa học "
        "sinh viên học kỳ 1 năm học 2026"
    )
    # Shorter text -> shorter rule -> LARGER centering left_indent
    assert short_indent > long_indent


def test_kinh_gui_multiline_aligns_under_colon_and_normalizes_tiptap_bullets() -> None:
    source = build_supported_preset_docx(
        "cong_van",
        CONSTANTS,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    gen = apply_preset_field_defaults(
        DocxAnalyzer().analyze(source, "cong_van.docx"),
        "cong_van",
        org_constants=CONSTANTS,
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    for c in gen.candidates:
        c.status = CandidateStatus.ACCEPTED

    rich_bullets = json.dumps(
        {
            "type": "doc",
            "content": [
                {
                    "type": "bulletList",
                    "content": [
                        {
                            "type": "listItem",
                            "content": [
                                {
                                    "type": "paragraph",
                                    "content": [{"type": "text", "text": "Khoa Toán - Tin;"}],
                                }
                            ],
                        },
                        {
                            "type": "listItem",
                            "content": [
                                {
                                    "type": "paragraph",
                                    "content": [
                                        {"type": "text", "text": "Khoa Công nghệ thông tin."}
                                    ],
                                }
                            ],
                        },
                    ],
                }
            ],
        }
    )
    filled = DocxFiller().fill(
        source, gen, FillRequest(values={"kinh_gui": rich_bullets}), allow_missing_required=True
    )
    doc = Document(BytesIO(filled))
    texts = [p.text for p in doc.paragraphs]
    idx = texts.index("Kính gửi:")
    assert texts[idx : idx + 3] == [
        "Kính gửi:",
        "- Khoa Toán - Tin;",
        "- Khoa Công nghệ thông tin.",
    ]
    label_indent = int(doc.paragraphs[idx].paragraph_format.left_indent or 0)
    item_indent = int(doc.paragraphs[idx + 1].paragraph_format.left_indent or 0)
    assert item_indent > label_indent


def test_trim_line_drops_empty_whitespace_runs() -> None:
    filler = DocxFiller()
    trimmed = filler._trim_line(
        [
            RichTextRun("   ", bold=True),
            RichTextRun("  Xin chào  "),
            RichTextRun("  ", italic=True),
        ]
    )
    assert trimmed == [RichTextRun("Xin chào")]


def test_first_page_address_draws_a_rule_even_without_a_decoration() -> None:
    resolved = ResolvedType(
        key="cong_van",
        kind="cong_van",
        name="Công văn",
        ten_loai="CÔNG VĂN",
        abbr=None,
        sections=[],
        noi_nhan_defaults=[],
    )
    plan = Plan(
        resolved=resolved,
        blocks=[ParaBlock(items=[ParaItem("dia_chi_co_quan", "227 Nguyễn Văn Cừ")])],
    )
    doc = Document(
        BytesIO(
            render_plan(
                plan,
                PRESET["core"],
                {"page_rules": {"first_page_only": ["dia_chi_co_quan"]}},
            )
        )
    )
    paragraph = doc.sections[0].first_page_footer.paragraphs[0]
    assert paragraph.text == "227 Nguyễn Văn Cừ"
    borders = paragraph._p.pPr.find(qn("w:pBdr"))
    assert borders is not None and borders.find(qn("w:top")).get(qn("w:val")) == "single"


def test_docx_preview_renders_all_caps_as_uppercase_css() -> None:
    source = build_supported_preset_docx(
        "quyet_dinh",
        CONSTANTS,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    gen = DocxAnalyzer().analyze(source, "quyet_dinh.docx")
    html = DocxPreviewRenderer().render(source, gen)
    assert "text-transform:uppercase" in html


def test_create_preset_template_copies_only_draft_semantic_criteria(
    client: TestClient, owner: User, postgres_sessions: sessionmaker[Session]
) -> None:
    unruled = {
        "semantic_criteria": [
            {
                "id": "ten_co_quan",
                "applies_to": ["co_quan_ban_hanh"],
                "check_at": "template",
                "criterion": "Tên chính thức",
            },
            {
                "id": "can_cu_day_du",
                "applies_to": ["can_cu"],
                "check_at": "draft",
                "criterion": "Mỗi căn cứ đầy đủ",
            },
            {
                "id": "skip_me",
                "applies_to": ["can_cu"],
                "check_at": "export",
                "criterion": "Không copy",
            },
            {
                "id": "trich_yeu_khai_quat",
                "applies_to": ["trich_yeu", "trich_yeu_cong_van"],
                "check_at": "draft",
                "criterion": "Trích yếu ngắn gọn",
            },
        ]
    }
    with postgres_sessions.begin() as db:
        preset = FormattingPreset(
            slug="criteria-pa04",
            version=1,
            name="Criteria",
            status="published",
            is_builtin=False,
            core=PRESET["core"],
            advanced=PRESET["advanced"],
            document_types=PRESET["document_types"],
            unruled=unruled,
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
            "name": "Quyết định có tiêu chí",
            "org_constants": CONSTANTS,
        },
    )
    assert created.status_code == 201, created.text
    candidates = {item["id"]: item for item in created.json()["review"]["candidates"]}
    assert candidates["can_cu"]["semantic_criteria"] == [unruled["semantic_criteria"][1]]
    assert candidates["trich_yeu"]["semantic_criteria"] == [unruled["semantic_criteria"][3]]
    assert candidates["noi_dung"]["semantic_criteria"] == []
    assert all(
        item["check_at"] == "draft"
        for candidate in candidates.values()
        for item in candidate["semantic_criteria"]
    )

    accepted = [
        {**candidate, "status": CandidateStatus.ACCEPTED}
        for candidate in created.json()["review"]["candidates"]
    ]
    reviewed = client.put(
        f"/api/templates/{created.json()['id']}/field-review",
        json={"revision": created.json()["review"]["revision"], "candidates": accepted},
    )
    assert reviewed.status_code == 200, reviewed.text
    fields = {field["field_key"]: field for field in reviewed.json()["fields"]}
    assert fields["can_cu"]["semantic_criteria"] == [unruled["semantic_criteria"][1]]
    assert fields["trich_yeu"]["semantic_criteria"] == [unruled["semantic_criteria"][3]]
    assert fields["noi_dung"]["semantic_criteria"] == []
