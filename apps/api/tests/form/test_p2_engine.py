"""Phase 2: data-driven header, authority, date, and Đoàn import hooks."""

from __future__ import annotations

import copy
from io import BytesIO
from typing import Any

import pytest
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH

from app.core.models import FormattingPreset
from app.core.seed import load_preset_example_yaml
from app.modules.presets.detail import _decoration_views, preset_detail_view
from app.modules.presets.importer import analyze_preset_docx
from app.modules.templates.lifecycle import apply_preset_field_defaults, build_supported_preset_docx
from app.modules.templates.preset_renderer import render_plan
from app.modules.templates.preset_skeletons import FooterBlock, HeaderBlock, Plan, build_plan
from app.modules.templates.schemas import CandidateStatus, FillRequest
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.services.docx_filler import DocxFiller, format_vn_long_date
from app.modules.validation.format_rules import describe_format, format_failure

PRESET = load_preset_example_yaml()
CONSTANTS = {
    "governing_org": "ĐẠI HỌC QUỐC GIA TP. HCM",
    "issuing_org": "TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN",
    "place": "Thành phố Hồ Chí Minh",
    "signer_authority": "KT.",
    "signer_title": "PHÓ HIỆU TRƯỞNG",
}
MOTTO = "Độc lập - Tự do - Hạnh phúc"


def _save(document: Any) -> bytes:
    stream = BytesIO()
    document.save(stream)
    return stream.getvalue()


def _header(plan: Plan) -> list[str]:
    block = next(item for item in plan.blocks if isinstance(item, HeaderBlock))
    return [item.text for row in block.rows for cell in row for item in cell]


def _footer_right(plan: Plan) -> list[str]:
    block = next(item for item in plan.blocks if isinstance(item, FooterBlock))
    return [item.text for item in block.right]


def _rendered(plan: Plan, core: dict[str, Any], advanced: dict[str, Any]) -> list[str]:
    document = Document(BytesIO(render_plan(plan, core, advanced)))
    texts = [paragraph.text for paragraph in document.paragraphs]
    for table in document.tables:
        for row in table.rows:
            for cell in row.cells:
                texts.extend(paragraph.text for paragraph in cell.paragraphs)
    return texts


def test_empty_fixed_text_omits_the_paragraph_and_a_missing_key_keeps_the_default() -> None:
    cleared = copy.deepcopy(PRESET["core"])
    cleared["styles"]["tieu_ngu"] = {**cleared["styles"]["tieu_ngu"], "fixed_text": ""}
    omitted = build_plan(
        "quyet_dinh",
        CONSTANTS,
        core=cleared,
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    assert MOTTO not in _header(omitted)
    assert MOTTO not in _rendered(omitted, cleared, PRESET["advanced"])

    absent = copy.deepcopy(PRESET["core"])
    absent["styles"]["tieu_ngu"] = {
        key: value for key, value in absent["styles"]["tieu_ngu"].items() if key != "fixed_text"
    }
    kept = build_plan(
        "quyet_dinh",
        CONSTANTS,
        core=absent,
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    assert MOTTO in _header(kept)

    cleared_null = copy.deepcopy(PRESET["core"])
    cleared_null["styles"]["tieu_ngu"] = {**cleared_null["styles"]["tieu_ngu"], "fixed_text": None}
    nulled = build_plan(
        "quyet_dinh",
        CONSTANTS,
        core=cleared_null,
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    assert MOTTO not in _header(nulled)


def test_a_custom_header_role_uses_fixed_text_from_either_style_block() -> None:
    advanced = {
        "styles": {"ten_doan": {"fixed_text": "ĐOÀN TNCS HỒ CHÍ MINH"}},
        "layout": {"header": {"rows": [[["ten_doan"]]]}},
    }
    plan = build_plan("cong_van", {}, advanced=advanced)
    assert _header(plan) == ["ĐOÀN TNCS HỒ CHÍ MINH"]

    core = {"styles": {"ten_doan": {"fixed_text": "ĐẢNG CỘNG SẢN VIỆT NAM"}}}
    from_core = build_plan(
        "cong_van",
        {},
        core=core,
        advanced={"layout": {"header": {"rows": [[["ten_doan"]]]}}},
    )
    assert _header(from_core) == ["ĐẢNG CỘNG SẢN VIỆT NAM"]


def test_nd30_cong_van_stays_untyped_and_a_doan_abbr_is_used() -> None:
    nd30 = build_plan(
        "cong_van",
        {},
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    assert nd30.field_map()["so_ky_hieu"].format == "so_ky_hieu:"

    types = {"cong_van": {"name": "Công văn", "abbr": "CV"}}
    doan = build_plan(
        "cong_van",
        {},
        advanced={"document_number": {"style": "doan"}},
        document_types=types,
    )
    assert doan.field_map()["so_ky_hieu"].format == "so_ky_hieu_doan:CV"
    assert doan.resolved.abbr == "CV"


def test_quyen_han_matches_an_allowed_prefix_plus_a_unit() -> None:
    restricted = {"text_rules": {"quyen_han": {"allowed_prefixes": ["TM."]}}}
    collective = build_plan(
        "quyet_dinh",
        {"signer_authority": "TM. BAN THƯỜNG VỤ", "signer_title": "BÍ THƯ"},
        advanced=restricted,
    )
    assert _footer_right(collective)[0] == "TM. BAN THƯỜNG VỤ"

    rejected = build_plan(
        "quyet_dinh",
        {"signer_authority": "KT.", "signer_title": "PHÓ HIỆU TRƯỞNG"},
        advanced=restricted,
    )
    assert _footer_right(rejected)[0] == "PHÓ HIỆU TRƯỞNG"

    direct = build_plan(
        "quyet_dinh",
        {"signer_authority": "KT. HIỆU TRƯỞNG", "signer_title": "PHÓ HIỆU TRƯỞNG"},
    )
    assert _footer_right(direct)[:2] == ["KT. HIỆU TRƯỞNG", "PHÓ HIỆU TRƯỞNG"]

    exact = build_plan("quyet_dinh", CONSTANTS, advanced=PRESET["advanced"])
    assert _footer_right(exact)[0] == "KT."


def test_month_pad_and_the_archival_hint_are_read_from_the_preset() -> None:
    stock = build_plan(
        "to_trinh",
        CONSTANTS,
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    assert stock.field_map()["ngay_ban_hanh"].format == "vn_long_date"
    assert "{don_vi_soan_thao}" in (stock.field_map()["noi_nhan"].instruction or "")
    assert stock.field_map()["noi_nhan"].format == "noi_nhan"

    padded = copy.deepcopy(PRESET["advanced"])
    padded["patterns"]["dia_danh_ngay"] = {
        **padded["patterns"]["dia_danh_ngay"],
        "month_pad": "all",
    }
    plan = build_plan(
        "to_trinh",
        CONSTANTS,
        advanced=padded,
        document_types=PRESET["document_types"],
    )
    assert plan.field_map()["ngay_ban_hanh"].format == "vn_long_date:all"
    assert format_vn_long_date("2026-03-05", "all") == "ngày 05 tháng 03 năm 2026"
    assert format_vn_long_date("2026-03-05") == "ngày 05 tháng 3 năm 2026"
    assert format_vn_long_date("2026-03-05", "1,2,3") == "ngày 05 tháng 03 năm 2026"
    assert format_vn_long_date("2026-04-05", "1,2,3") == "ngày 05 tháng 4 năm 2026"
    assert describe_format("vn_long_date:all") is not None

    source = build_supported_preset_docx(
        "to_trinh",
        CONSTANTS,
        core=PRESET["core"],
        advanced=padded,
        document_types=PRESET["document_types"],
    )
    generation = apply_preset_field_defaults(
        DocxAnalyzer().analyze(source, "to-trinh.docx"),
        "to_trinh",
        org_constants=CONSTANTS,
        advanced=padded,
        document_types=PRESET["document_types"],
    )
    date_field = next(item for item in generation.candidates if item.id == "ngay_ban_hanh")
    assert date_field.rules.format == "vn_long_date:all"
    for candidate in generation.candidates:
        candidate.status = CandidateStatus.ACCEPTED
    filled = DocxFiller().fill(
        source,
        generation,
        FillRequest(values={"ngay_ban_hanh": "2026-03-05"}),
        allow_missing_required=True,
    )
    cell = Document(BytesIO(filled)).tables[0].cell(1, 1).paragraphs[0].text
    assert "tháng 03" in cell

    archival = {"text_rules": {"noi_nhan_item": {"last_item_pattern": "- Nơi lưu: HS."}}}
    hinted = build_plan("cong_van", {}, advanced=archival)
    spec = hinted.field_map()["noi_nhan"]
    assert spec.format == "noi_nhan:- Nơi lưu: HS."
    assert "- Nơi lưu: HS." in (spec.instruction or "")
    assert format_failure("Nơi nhận", "- Như trên;\n- Nơi lưu: HS.", spec.format) is None
    assert format_failure("Nơi nhận", "- Như trên;\n- Lưu: VT.", spec.format) is not None
    assert format_failure("Nơi nhận", "- Như trên;\n- Lưu: VT.", "noi_nhan") is None


def test_symbol_below_is_described_on_the_preset_detail() -> None:
    views = _decoration_views(
        {
            "decorations": {
                "quoc_hieu": {"symbol_below": {"text": "***", "bold": True}},
                "tieu_ngu": {
                    "rule_below": {"length": 0.4},
                    "symbol_below": {"text": "* * *"},
                },
            }
        }
    )
    by_role = {view.role: view.description for view in views}
    assert by_role["quoc_hieu"] == "ký hiệu dưới “***”"
    assert "đường kẻ dưới" in by_role["tieu_ngu"]
    assert "ký hiệu dưới “* * *”" in by_role["tieu_ngu"]

    advanced = copy.deepcopy(PRESET["advanced"])
    advanced["decorations"] = {
        **advanced.get("decorations", {}),
        "quoc_hieu": {"symbol_below": {"text": "***"}},
    }
    preset = FormattingPreset(
        slug="symbol-detail",
        version=1,
        name="Ký hiệu",
        is_builtin=False,
        status="published",
        core=PRESET["core"],
        advanced=advanced,
        document_types=PRESET["document_types"],
        unruled={},
        created_by=1,
    )
    preset.id = 1
    detail = preset_detail_view(preset)
    quoc_hieu = next(item for item in detail.decorations if item.role == "quoc_hieu")
    assert "ký hiệu dưới “***”" in quoc_hieu.description
    authority = next(
        item
        for item in detail.document_types[0].org_constants
        if item.key == "signer_authority"
    )
    assert authority.allowed_prefixes == ["TM.", "Q.", "KT.", "TL.", "TUQ."]


@pytest.mark.parametrize(
    "header",
    ["ĐOÀN TNCS HỒ CHÍ MINH", "ĐẢNG CỘNG SẢN VIỆT NAM", "HỘI SINH VIÊN VIỆT NAM"],
)
def test_import_classifies_national_headers_and_keeps_the_header_table(header: str) -> None:
    document = Document()
    table = document.add_table(rows=1, cols=2)
    table.cell(0, 0).paragraphs[0].add_run("BCH ĐOÀN TRƯỜNG").bold = True
    table.cell(0, 1).paragraphs[0].add_run(header).bold = True
    document.add_paragraph("Nội dung cuộc họp được ghi nhận đầy đủ tại biên bản này.")
    view = analyze_preset_docx(_save(document), "quoc-hieu.docx")

    assert view.core["styles"]["quoc_hieu"]["fixed_text"] == header
    assert "co_quan_ban_hanh" in view.detected_roles
    assert "header" in view.advanced["layout"]


def test_import_falls_back_to_a_bold_uppercase_right_header_cell() -> None:
    document = Document()
    table = document.add_table(rows=1, cols=2)
    table.cell(0, 0).paragraphs[0].add_run("VĂN PHÒNG").bold = True
    table.cell(0, 1).paragraphs[0].add_run("BAN CHẤP HÀNH").bold = True
    view = analyze_preset_docx(_save(document), "fallback.docx")

    assert view.core["styles"]["quoc_hieu"]["fixed_text"] == "BAN CHẤP HÀNH"
    assert "header" in view.advanced["layout"]


def test_import_ignores_a_right_header_cell_that_is_not_bold() -> None:
    document = Document()
    table = document.add_table(rows=1, cols=2)
    table.cell(0, 0).paragraphs[0].add_run("VĂN PHÒNG").bold = True
    table.cell(0, 1).paragraphs[0].add_run("BAN CHẤP HÀNH").bold = False
    view = analyze_preset_docx(_save(document), "plain.docx")

    assert "quoc_hieu" not in view.detected_roles


@pytest.mark.parametrize("title", ["NGHỊ QUYẾT", "KẾT LUẬN", "BIÊN BẢN", "GIẤY MỜI"])
def test_import_recognizes_youth_union_document_type_names(title: str) -> None:
    document = Document()
    paragraph = document.add_paragraph(title)
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    view = analyze_preset_docx(_save(document), "loai.docx")

    assert "ten_loai" in view.detected_roles


@pytest.mark.parametrize("symbol", ["***", "* * *", "*"])
def test_import_reads_symbol_below_the_national_header(symbol: str) -> None:
    document = Document()
    document.add_paragraph("ĐOÀN TNCS HỒ CHÍ MINH")
    document.add_paragraph(symbol)
    view = analyze_preset_docx(_save(document), "ky-hieu.docx")

    assert view.advanced["decorations"]["quoc_hieu"]["symbol_below"]["text"] == symbol
