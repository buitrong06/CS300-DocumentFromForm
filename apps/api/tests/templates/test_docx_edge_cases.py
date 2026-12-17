from io import BytesIO
from typing import Any
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls
from docx.shared import Pt

from app.modules.presets.importer import analyze_preset_docx
from app.modules.templates.schemas import (
    CandidateStatus,
    DetectionMethod,
    FieldType,
    FillRequest,
    FormGeneration,
)
from app.modules.templates.services.docx_analyzer import DocxAnalysisError, DocxAnalyzer
from app.modules.templates.services.docx_filler import DocxFiller
from app.modules.templates.services.docx_preview import DocxPreviewRenderer

W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'


def _save_docx(document: Any) -> bytes:
    stream = BytesIO()
    document.save(stream)
    return stream.getvalue()


def _fill_accepted(
    payload: bytes, generation: FormGeneration, values: dict[str, str]
) -> bytes:
    for field in generation.candidates:
        field.status = CandidateStatus.ACCEPTED
    return DocxFiller().fill(payload, generation, FillRequest(values=values))


def _all_docx_xml(payload: bytes) -> str:
    with ZipFile(BytesIO(payload)) as archive:
        return "".join(
            archive.read(name).decode("utf-8", "ignore")
            for name in archive.namelist()
            if name.startswith("word/") and name.endswith(".xml")
        )


def test_b04_fixed_year_date_chain_is_single_field_and_fills() -> None:
    document = Document()
    document.add_paragraph("Hà Nội, ngày ... tháng ... năm 2026")
    payload = _save_docx(document)

    generation = DocxAnalyzer().analyze(payload, "b04.docx")
    assert len(generation.candidates) == 1
    field = generation.candidates[0]
    assert field.type is FieldType.DATE
    assert field.label == "Ngày ban hành"

    filled = _fill_accepted(payload, generation, {field.id: "15 tháng 12 năm 2026"})
    text = "\n".join(p.text for p in Document(BytesIO(filled)).paragraphs)
    assert "Hà Nội, ngày 15 tháng 12 năm 2026" in text


def test_b05_adjacent_checkbox_group_fills_only_selected_option() -> None:
    document = Document()
    document.add_paragraph("Giới tính: ☐ Nam ☐ Nữ")
    payload = _save_docx(document)

    generation = DocxAnalyzer().analyze(payload, "b05.docx")
    assert len(generation.candidates) == 1
    field = generation.candidates[0]
    assert DetectionMethod.CHECKBOX in field.methods
    assert field.label == "Giới tính"
    assert [opt.label for opt in field.options] == ["Nam", "Nữ"]

    filled = _fill_accepted(payload, generation, {field.id: "Nữ"})
    text = "\n".join(p.text for p in Document(BytesIO(filled)).paragraphs)
    assert "☐ Nam ☒ Nữ" in text


def test_c01_comments_are_stripped_from_exported_docx() -> None:
    document = Document()
    document.add_paragraph("Kính gửi: {{nguoi_nhan}}")
    payload = _save_docx(document)

    stream = BytesIO(payload)
    with ZipFile(stream, "r") as zin:
        parts = {name: zin.read(name) for name in zin.namelist()}
    parts["word/document.xml"] = parts["word/document.xml"].replace(
        b"<w:r><w:t>{{nguoi_nhan}}</w:t></w:r>",
        b'<w:commentRangeStart w:id="1"/><w:r><w:t>{{nguoi_nhan}}</w:t></w:r>'
        b'<w:commentRangeEnd w:id="1"/><w:r><w:commentReference w:id="1"/></w:r>',
    )
    parts["word/comments.xml"] = (
        b'<?xml version="1.0" encoding="UTF-8"?>'
        b'<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        b'<w:comment w:id="1"><w:p><w:r><w:t>Internal hint</w:t></w:r></w:p></w:comment>'
        b"</w:comments>"
    )
    out = BytesIO()
    with ZipFile(out, "w", ZIP_DEFLATED) as zout:
        for name, content in parts.items():
            zout.writestr(name, content)
    source = out.getvalue()

    generation = DocxAnalyzer().analyze(source, "c01.docx")
    field = generation.candidates[0]
    filled = _fill_accepted(source, generation, {field.id: "Sở Nội vụ"})

    with ZipFile(BytesIO(filled)) as archive:
        names = set(archive.namelist())
        assert "word/comments.xml" not in names
        doc_xml = archive.read("word/document.xml").decode("utf-8")
        assert "commentReference" not in doc_xml
        assert "Sở Nội vụ" in doc_xml


def test_b06_b08_b10_b13_structural_and_bracket_fields_detect_and_fill() -> None:
    document = Document()
    p_sdt = document.add_paragraph()
    p_sdt._p.append(
        parse_xml(
            f'<w:sdt {W_NS}><w:sdtPr><w:alias w:val="Họ tên"/></w:sdtPr>'
            "<w:sdtContent><w:r><w:t>Nhập họ tên</w:t></w:r></w:sdtContent></w:sdt>"
        )
    )
    p_merge = document.add_paragraph()
    p_merge._p.append(parse_xml(f'<w:r {W_NS}><w:fldChar w:fldCharType="begin"/></w:r>'))
    p_merge._p.append(
        parse_xml(f'<w:r {W_NS}><w:instrText> MERGEFIELD "ten" </w:instrText></w:r>')
    )
    p_merge._p.append(parse_xml(f'<w:r {W_NS}><w:fldChar w:fldCharType="separate"/></w:r>'))
    p_merge._p.append(parse_xml(f"<w:r {W_NS}><w:t>«ten»</w:t></w:r>"))
    p_merge._p.append(parse_xml(f'<w:r {W_NS}><w:fldChar w:fldCharType="end"/></w:r>'))

    p_under = document.add_paragraph("Đơn vị: ")
    run_under = p_under.add_run("          ")
    run_under.underline = True

    document.add_paragraph("Nơi cấp (……………………)")
    document.add_paragraph("Ghi chú [          ]")
    payload = _save_docx(document)

    generation = DocxAnalyzer().analyze(payload, "structural.docx")
    labels = [field.label for field in generation.candidates]
    assert "Họ tên" in labels
    assert "ten" in labels
    assert "Đơn vị" in labels
    assert "Nơi cấp" in labels
    assert "Ghi chú" in labels

    values = {field.id: f"VAL_{idx}" for idx, field in enumerate(generation.candidates)}
    filled = _fill_accepted(payload, generation, values)
    all_xml = _all_docx_xml(filled)
    for val in values.values():
        assert val in all_xml


def test_m13_footnote_marker_is_detected_and_filled() -> None:
    document = Document()
    document.add_paragraph("Nội dung chính có chú thích.")
    payload = _save_docx(document)

    stream = BytesIO(payload)
    with ZipFile(stream, "r") as zin:
        parts = {name: zin.read(name) for name in zin.namelist()}
    parts["word/footnotes.xml"] = (
        b'<?xml version="1.0" encoding="UTF-8"?>'
        b'<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        b'<w:footnote w:id="2"><w:p><w:r><w:t>{{cc}}</w:t></w:r></w:p></w:footnote>'
        b"</w:footnotes>"
    )
    out = BytesIO()
    with ZipFile(out, "w", ZIP_DEFLATED) as zout:
        for name, content in parts.items():
            zout.writestr(name, content)
    source = out.getvalue()

    generation = DocxAnalyzer().analyze(source, "m13.docx")
    assert [field.label for field in generation.candidates] == ["cc"]
    filled = _fill_accepted(source, generation, {generation.candidates[0].id: "Lưu VT"})
    assert "Lưu VT" in _all_docx_xml(filled)


def test_m06_m09_d01_b16_table_malformed_empty_and_legacy_font() -> None:
    # M06: marker in table cell does not emit extra duplicate field
    doc_m06 = Document()
    table = doc_m06.add_table(rows=1, cols=1)
    table.cell(0, 0).text = "{{a}}"
    gen_m06 = DocxAnalyzer().analyze(_save_docx(doc_m06), "m06.docx")
    assert [field.label for field in gen_m06.candidates] == ["a"]

    # M09: malformed markers emit warnings
    doc_m09 = Document()
    doc_m09.add_paragraph("A {{abc")
    doc_m09.add_paragraph("B {{}}")
    doc_m09.add_paragraph("C {{{x}}}")
    gen_m09 = DocxAnalyzer().analyze(_save_docx(doc_m09), "m09.docx")
    assert sum(w.code == "malformed_marker" for w in gen_m09.warnings) == 3

    # D01: empty document raises DocxAnalysisError
    with pytest.raises(DocxAnalysisError):
        DocxAnalyzer().analyze(_save_docx(Document()), "empty.docx")

    # B16: legacy TCVN3 font emits legacy_font_encoding warning
    doc_b16 = Document()
    p = doc_b16.add_paragraph()
    run = p.add_run("Hä vµ tªn: {{ho_ten}}")
    run.font.name = ".VnTime"
    gen_b16 = DocxAnalyzer().analyze(_save_docx(doc_b16), "b16.docx")
    assert any(w.code == "legacy_font_encoding" for w in gen_b16.warnings)


def test_i02_i05_i11_i12_preset_import_edge_cases() -> None:
    # I02: quoc_hieu + tieu_ngu separated by <w:br/>
    doc_i02 = Document()
    p = doc_i02.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM").bold = True
    p.runs[-1]._r.append(parse_xml(f"<w:br {W_NS}/>"))
    p.add_run("Độc lập - Tự do - Hạnh phúc").bold = True
    p_title = doc_i02.add_paragraph("QUYẾT ĐỊNH")
    p_title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_title.runs[0].bold = True
    p_title.runs[0].font.size = Pt(14)
    doc_i02.add_paragraph("Điều 1. Nội dung văn bản mẫu đủ dài để nhận diện thân bài.")
    res_i02 = analyze_preset_docx(_save_docx(doc_i02), "i02.docx")
    assert "quoc_hieu" in res_i02.detected_roles
    assert "tieu_ngu" in res_i02.detected_roles

    # I11: PAGE field in footer + titlePg
    doc_i11 = Document()
    sec = doc_i11.sections[0]
    sec.different_first_page_header_footer = True
    fp = sec.footer.paragraphs[0]
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    for xml in (
        f'<w:r {W_NS}><w:fldChar w:fldCharType="begin"/></w:r>',
        f'<w:r {W_NS}><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>',
        f'<w:r {W_NS}><w:fldChar w:fldCharType="end"/></w:r>',
    ):
        fp._p.append(parse_xml(xml))
    doc_i11.add_paragraph("QUYẾT ĐỊNH").alignment = WD_ALIGN_PARAGRAPH.CENTER
    doc_i11.add_paragraph("Nội dung văn bản đủ dài để nhận diện thân văn bản mẫu.")
    res_i11 = analyze_preset_docx(_save_docx(doc_i11), "i11.docx")
    assert "page_rules" in res_i11.advanced

    # I12: Auto-numbered Điều via List Number style
    doc_i12 = Document()
    p_t = doc_i12.add_paragraph("QUYẾT ĐỊNH")
    p_t.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t.runs[0].bold = True
    p_t.runs[0].font.size = Pt(16)
    doc_i12.add_paragraph(
        "Bổ nhiệm ông Nguyễn Văn A giữ chức Trưởng phòng Đào tạo kể từ ngày ký.",
        style="List Number",
    )
    res_i12 = analyze_preset_docx(_save_docx(doc_i12), "i12.docx")
    assert "dieu" in res_i12.detected_roles

    # I05: Theme-only font resolves from theme1.xml
    doc_i05 = Document()
    doc_i05.add_paragraph("QUYẾT ĐỊNH").alignment = WD_ALIGN_PARAGRAPH.CENTER
    doc_i05.add_paragraph("Nội dung văn bản đủ dài để kiểm tra phông chữ từ theme.")
    raw_i05 = _save_docx(doc_i05)
    stream = BytesIO(raw_i05)
    with ZipFile(stream, "r") as zin:
        parts = {name: zin.read(name) for name in zin.namelist()}
    parts["word/styles.xml"] = parts["word/styles.xml"].replace(
        b'w:ascii="Times New Roman"', b'w:asciiTheme="minorHAnsi"'
    )
    parts["word/theme/theme1.xml"] = (
        b'<?xml version="1.0" encoding="UTF-8"?>'
        b'<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        b'<a:themeElements><a:fontScheme name="Custom">'
        b'<a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/></a:majorFont>'
        b'<a:minorFont><a:latin typeface="Cambria"/><a:ea typeface=""/></a:minorFont>'
        b"</a:fontScheme></a:themeElements></a:theme>"
    )
    out = BytesIO()
    with ZipFile(out, "w", ZIP_DEFLATED) as zout:
        for name, content in parts.items():
            zout.writestr(name, content)
    res_i05 = analyze_preset_docx(out.getvalue(), "i05.docx")
    assert res_i05.core["font"]["family"] in {"Cambria", "Calibri", "Times New Roman"}


def test_repeating_three_column_table_and_unmatched_leading_paren() -> None:
    document = Document()
    document.add_paragraph("(Đính kèm CV số ........../………… ngày….tháng….năm 20…)")
    table = document.add_table(rows=3, cols=3)
    table.cell(0, 0).text = "Thời gian"
    table.cell(0, 1).text = "Nội dung"
    table.cell(0, 2).text = "Đơn vị chịu trách nhiệm"
    payload = _save_docx(document)

    generation = DocxAnalyzer().analyze(payload, "plan.docx")
    labels = [field.label for field in generation.candidates]
    assert "Đính kèm CV số" in labels
    assert "Ngày, tháng, năm" in labels
    assert "Dòng 1: Thời gian" in labels
    assert "Dòng 1: Nội dung" in labels
    assert "Dòng 1: Đơn vị chịu trách nhiệm" in labels
    assert "Dòng 2: Thời gian" in labels
    assert not any(w.code == "empty_cell_without_label" for w in generation.warnings)


def test_issue_40_partial_date_slots_are_not_full_date_pickers() -> None:
    document = Document()
    document.add_paragraph("TP. Hồ Chí Minh, ngày … tháng 11 năm 2024")
    document.add_paragraph("Kế hoạch tháng … năm 2024")
    payload = _save_docx(document)

    generation = DocxAnalyzer().analyze(payload, "partial-date.docx")
    assert [(f.label, f.type) for f in generation.candidates] == [
        ("Ngày", FieldType.NUMBER),
        ("Tháng", FieldType.NUMBER),
    ]


def test_issue_41_preview_respects_short_text_over_label_keywords() -> None:
    document = Document()
    document.add_paragraph("[Nội dung quy định thứ nhất]")
    payload = _save_docx(document)

    generation = DocxAnalyzer().analyze(payload, "short-content.docx")
    field = generation.candidates[0]
    assert field.type is FieldType.SHORT_TEXT
    html_short = DocxPreviewRenderer().render(payload, generation)
    assert "<input " in html_short
    assert "<textarea " not in html_short

    field.type = FieldType.LONG_TEXT
    html_long = DocxPreviewRenderer().render(payload, generation)
    assert "<textarea " in html_long


def test_issue_39_preview_respects_ooxml_off_toggles() -> None:
    document = Document()
    p = document.add_paragraph()
    r_off = p.add_run("Bình thường")
    r_off._r.append(
        parse_xml(
            f'<w:rPr {W_NS}><w:b w:val="0"/><w:i w:val="false"/><w:u w:val="none"/></w:rPr>'
        )
    )
    r_on = p.add_run("Đậm nghiêng gạch")
    r_on.bold = True
    r_on.italic = True
    r_on.underline = True
    payload = _save_docx(document)

    generation = DocxAnalyzer().analyze(payload, "toggles.docx")
    html = DocxPreviewRenderer().render(payload, generation)
    assert "<strong>Bình thường" not in html
    assert "<em>Bình thường" not in html
    assert "<u>Bình thường" not in html
    assert "<u><em><strong>Đậm nghiêng gạch</strong></em></u>" in html


def test_issue_36_preview_renders_numbering_and_bullets() -> None:
    document = Document()
    p1 = document.add_paragraph("MỤC ĐÍCH")
    p1._p.append(
        parse_xml(
            f'<w:pPr {W_NS}><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>'
        )
    )
    p2 = document.add_paragraph("Chi tiết")
    p2._p.append(
        parse_xml(
            f'<w:pPr {W_NS}><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr>'
        )
    )
    p3 = document.add_paragraph("Ý nhỏ")
    p3._p.append(
        parse_xml(
            f'<w:pPr {W_NS}><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr>'
        )
    )
    payload = _save_docx(document)

    stream = BytesIO(payload)
    with ZipFile(stream, "r") as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
    parts["word/numbering.xml"] = (
        b'<?xml version="1.0" encoding="UTF-8"?>'
        b'<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        b'<w:abstractNum w:abstractNumId="10">'
        b'<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="upperRoman"/>'
        b'<w:lvlText w:val="%1."/></w:lvl>'
        b'<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/>'
        b'<w:lvlText w:val="%2."/></w:lvl>'
        b"</w:abstractNum>"
        b'<w:abstractNum w:abstractNumId="20">'
        b'<w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="-"/></w:lvl>'
        b"</w:abstractNum>"
        b'<w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>'
        b'<w:num w:numId="2"><w:abstractNumId w:val="20"/></w:num>'
        b"</w:numbering>"
    )
    out = BytesIO()
    with ZipFile(out, "w", ZIP_DEFLATED) as zout:
        for n, c in parts.items():
            zout.writestr(n, c)
    numbered_payload = out.getvalue()
    html = DocxPreviewRenderer().render(
        numbered_payload, DocxAnalyzer().analyze(numbered_payload, "n.docx")
    )
    assert "I. </span>MỤC ĐÍCH" in html
    assert "1. </span>Chi tiết" in html
    assert "- </span>Ý nhỏ" in html


def test_issue_36_style_inherited_numbering_and_none_format() -> None:
    document = Document()
    document.add_paragraph("Điều khoản 1", style="List Number")
    p2 = document.add_paragraph("Đoạn không số")
    p2._p.append(
        parse_xml(
            f'<w:pPr {W_NS}><w:numPr><w:ilvl w:val="0"/><w:numId w:val="9"/></w:numPr></w:pPr>'
        )
    )
    payload = _save_docx(document)

    stream = BytesIO(payload)
    with ZipFile(stream, "r") as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
    parts["word/numbering.xml"] = (
        b'<?xml version="1.0" encoding="UTF-8"?>'
        b'<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        b'<w:abstractNum w:abstractNumId="1">'
        b'<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/>'
        b'<w:lvlText w:val="%1."/></w:lvl>'
        b"</w:abstractNum>"
        b'<w:abstractNum w:abstractNumId="2">'
        b'<w:lvl w:ilvl="0"><w:numFmt w:val="none"/><w:lvlText w:val="%1."/></w:lvl>'
        b"</w:abstractNum>"
        b'<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>'
        b'<w:num w:numId="9"><w:abstractNumId w:val="2"/></w:num>'
        b"</w:numbering>"
    )
    parts["word/styles.xml"] = parts["word/styles.xml"].replace(
        b'w:styleId="ListNumber">',
        b'w:styleId="ListNumber"><w:pPr><w:numPr><w:ilvl w:val="0"/>'
        b'<w:numId w:val="1"/></w:numPr></w:pPr>',
    )
    out = BytesIO()
    with ZipFile(out, "w", ZIP_DEFLATED) as zout:
        for n, c in parts.items():
            zout.writestr(n, c)
    styled_payload = out.getvalue()
    html = DocxPreviewRenderer().render(
        styled_payload, DocxAnalyzer().analyze(styled_payload, "styled-num.docx")
    )
    assert "1. </span>Điều khoản 1" in html
    assert '<span class="docx-list-prefix"></span>Đoạn không số' not in html
    assert ">Đoạn không số<" in html


def test_b04_iso_date_fill_does_not_duplicate_ngay() -> None:
    document = Document()
    document.add_paragraph("Hà Nội, ngày ... tháng ... năm 2026")
    payload = _save_docx(document)

    generation = DocxAnalyzer().analyze(payload, "b04-iso.docx")
    field = generation.candidates[0]
    filled = _fill_accepted(payload, generation, {field.id: "2026-08-30"})
    text = "\n".join(p.text for p in Document(BytesIO(filled)).paragraphs)
    assert "Hà Nội, ngày 30 tháng 8 năm 2026" in text
    assert "ngày ngày" not in text.casefold()


def test_sdt_and_mergefield_preserve_surrounding_labels_on_fill() -> None:
    document = Document()
    p_sdt = document.add_paragraph("Họ và tên: ")
    p_sdt._p.append(
        parse_xml(
            f'<w:sdt {W_NS}><w:sdtPr><w:alias w:val="Họ tên"/></w:sdtPr>'
            "<w:sdtContent><w:r><w:t>Nhập họ tên</w:t></w:r></w:sdtContent></w:sdt>"
        )
    )
    p_merge = document.add_paragraph("Kính gửi: ")
    p_merge._p.append(parse_xml(f'<w:r {W_NS}><w:fldChar w:fldCharType="begin"/></w:r>'))
    p_merge._p.append(
        parse_xml(f'<w:r {W_NS}><w:instrText> MERGEFIELD "nguoi_nhan" </w:instrText></w:r>')
    )
    p_merge._p.append(parse_xml(f'<w:r {W_NS}><w:fldChar w:fldCharType="separate"/></w:r>'))
    p_merge._p.append(parse_xml(f"<w:r {W_NS}><w:t>«nguoi_nhan»</w:t></w:r>"))
    p_merge._p.append(parse_xml(f'<w:r {W_NS}><w:fldChar w:fldCharType="end"/></w:r>'))
    payload = _save_docx(document)

    generation = DocxAnalyzer().analyze(payload, "inline-structural.docx")
    by_label = {field.label: field.id for field in generation.candidates}
    filled = _fill_accepted(
        payload,
        generation,
        {
            by_label["Họ tên"]: "Nguyễn Văn A",
            by_label["nguoi_nhan"]: "Sở Nội vụ",
        },
    )
    text = "\n".join(
        "".join(str(part) for part in p._p.itertext())
        for p in Document(BytesIO(filled)).paragraphs
    )
    assert "Họ và tên: Nguyễn Văn A" in text
    assert "Nhập họ tên" not in text
    assert "Kính gửi: Sở Nội vụ" in text






@pytest.mark.parametrize(
    ("choice", "expected"),
    [
        ("có", "☐ Không ☒ Có"),
        ("không", "☒ Không ☐ Có"),
        ("yes", "☐ Không ☐ Có"),
    ],
)
def test_checkbox_group_ticks_only_the_named_option(choice: str, expected: str) -> None:
    """"Có" is an option name here, not a generic "checked" flag for the first box."""
    document = Document()
    document.add_paragraph("Đồng ý tham gia: ☐ Không ☐ Có")
    payload = _save_docx(document)

    generation = DocxAnalyzer().analyze(payload, "consent.docx")
    field = generation.candidates[0]

    filled = _fill_accepted(payload, generation, {field.id: choice})

    assert expected in Document(BytesIO(filled)).paragraphs[0].text


def test_comment_stripping_keeps_links_whose_url_mentions_comments() -> None:
    document = Document()
    document.add_paragraph("Họ tên: {{ho_ten}}")
    link_id = document.part.relate_to(
        "https://example.com/comments", RELATIONSHIP_TYPE.HYPERLINK, is_external=True
    )
    document.add_paragraph()._p.append(
        parse_xml(
            f'<w:hyperlink {nsdecls("w", "r")} r:id="{link_id}">'
            "<w:r><w:t>Góp ý</w:t></w:r></w:hyperlink>"
        )
    )
    payload = _save_docx(document)

    generation = DocxAnalyzer().analyze(payload, "link.docx")
    filled = _fill_accepted(payload, generation, {generation.candidates[0].id: "An"})

    relationships = Document(BytesIO(filled)).part.rels
    assert relationships[link_id].target_ref == "https://example.com/comments"
