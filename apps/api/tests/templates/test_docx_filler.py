import json
from io import BytesIO
from zipfile import ZipFile

from lxml import etree

from app.modules.templates.schemas import CandidateStatus, FieldType, FillRequest
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.services.docx_filler import DocxFiller
from app.modules.templates.services.docx_preview import DocxPreviewRenderer
from tests.fixtures.docx import docx_with_body

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
NS = {"w": W}


def word_document_text(payload: bytes) -> str:
    with ZipFile(BytesIO(payload)) as archive:
        return archive.read("word/document.xml").decode("utf-8")


def test_fills_marker_that_spans_two_word_runs() -> None:
    source = docx_with_body(
        "<w:p><w:r><w:t>Người ký: {{Họ</w:t></w:r>"
        "<w:r><w:t> và tên}}</w:t></w:r>"
        "<w:r><w:t>. Giữ nguyên câu này.</w:t></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "template.docx")
    field = generation.candidates[0].model_copy(update={"status": CandidateStatus.ACCEPTED})
    generation.candidates = [field]
    output = DocxFiller().fill(source, generation, FillRequest(values={field.id: "Nguyễn An"}))
    xml = word_document_text(output)
    assert "Nguyễn An" in xml
    assert "{{Họ" not in xml
    assert "Giữ nguyên câu này." in xml


def test_fills_repeated_marker_everywhere() -> None:
    source = docx_with_body("<w:p><w:r><w:t>{{Tên đơn vị}} gửi {{Tên đơn vị}}</w:t></w:r></w:p>")
    generation = DocxAnalyzer().analyze(source, "template.docx")
    field = generation.candidates[0].model_copy(update={"status": CandidateStatus.ACCEPTED})
    generation.candidates = [field]
    output = DocxFiller().fill(source, generation, FillRequest(values={field.id: "Đoàn Khoa CNTT"}))
    assert word_document_text(output).count("Đoàn Khoa CNTT") == 2


def test_fills_wingdings_checkbox_as_a_checked_box() -> None:
    source = docx_with_body(
        '<w:p><w:r><w:t>Viettel </w:t><w:sym w:font="Wingdings 2" w:char="F0A3"/></w:r></w:p>'
    )
    generation = DocxAnalyzer().analyze(source, "template.docx")
    field = next(
        candidate for candidate in generation.candidates if candidate.methods[0].value == "checkbox"
    )
    generation.candidates = [field.model_copy(update={"status": CandidateStatus.ACCEPTED})]
    output = DocxFiller().fill(source, generation, FillRequest(values={field.id: "checked"}))
    xml = word_document_text(output)
    assert "☒" in xml
    assert "w:sym" not in xml


def test_fills_supported_long_rich_text_as_formatted_word_runs() -> None:
    source = docx_with_body("<w:p><w:r><w:t>{{Nội dung}}</w:t></w:r></w:p>")
    generation = DocxAnalyzer().analyze(source, "template.docx")
    field = generation.candidates[0].model_copy(
        update={"status": CandidateStatus.ACCEPTED, "type": FieldType.LONG_TEXT}
    )
    generation.candidates = [field]
    value = (
        '{"type":"doc","content":[{"type":"paragraph","content":['
        '{"type":"text","text":"Đậm","marks":[{"type":"bold"}]},'
        '{"type":"text","text":" nghiêng","marks":[{"type":"italic"}]}]}]}'
    )

    output = DocxFiller().fill(source, generation, FillRequest(values={field.id: value}))
    xml = word_document_text(output)

    assert "Đậm" in xml
    assert "nghiêng" in xml
    assert "<w:b" in xml
    assert "<w:i" in xml


def test_fills_multiline_dotted_long_text_and_clears_trailing_dotted_lines() -> None:
    source = docx_with_body(
        "<w:p><w:r><w:t>17. Hoàn cảnh cá nhân:</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>………………………………</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>………………………………</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>………………………………</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>Tôi xin cam đoan lời khai là đúng.</w:t></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "multiline.docx")
    field = generation.candidates[0].model_copy(update={"status": CandidateStatus.ACCEPTED})
    generation.candidates = [field]

    output = DocxFiller().fill(
        source,
        generation,
        FillRequest(values={field.id: "Gia đình làm nông, có hai anh em đang đi học."}),
    )
    xml = word_document_text(output)

    assert "Gia đình làm nông, có hai anh em đang đi học." in xml
    assert "………………………………" not in xml
    assert "Tôi xin cam đoan lời khai là đúng." in xml


def test_fills_bulleted_long_text_with_arbitrary_item_count_and_preserves_alignment() -> None:
    source = docx_with_body(
        "<w:p><w:r><w:t>1. Mặt được:</w:t></w:r></w:p>"
        '<w:p><w:pPr><w:ind w:firstLine="720"/></w:pPr>'
        "<w:r><w:t>- ………………………………</w:t></w:r></w:p>"
        '<w:p><w:pPr><w:ind w:firstLine="720"/></w:pPr>'
        "<w:r><w:t>- ………………………………</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>2. Mặt chưa được:</w:t></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "bullets.docx")
    field = generation.candidates[0].model_copy(update={"status": CandidateStatus.ACCEPTED})
    generation.candidates = [field]
    tiptap_bullets = (
        '{"type":"doc","content":[{"type":"bulletList","content":['
        '{"type":"listItem","content":[{"type":"paragraph","content":['
        '{"type":"text","text":"Đúng tiến độ"}]}]},'
        '{"type":"listItem","content":[{"type":"paragraph","content":['
        '{"type":"text","text":"Đông đảo ","marks":[{"type":"bold"}]},'
        '{"type":"text","text":"đoàn viên tham gia"}]}]},'
        '{"type":"listItem","content":[{"type":"paragraph","content":['
        '{"type":"text","text":"Tiết kiệm chi phí"}]}]}]}]}'
    )

    output = DocxFiller().fill(source, generation, FillRequest(values={field.id: tiptap_bullets}))
    xml = word_document_text(output)

    assert "- Đúng tiến độ" in xml
    assert "- Đông đảo " in xml
    assert "đoàn viên tham gia" in xml
    assert "- Tiết kiệm chi phí" in xml
    assert "<w:b" in xml
    assert xml.count('w:firstLine="720"') == 3
    assert "………………………………" not in xml
    assert "2. Mặt chưa được:" in xml


def _mixed_rich_text() -> str:
    def paragraph(text: str) -> dict[str, object]:
        return {"type": "paragraph", "content": [{"type": "text", "text": text}]}

    items = [{"type": "listItem", "content": [paragraph(t)]} for t in ("Đúng hạn", "Đạt chỉ tiêu")]
    content = [paragraph("1.1 Về tiến độ:"), {"type": "bulletList", "content": items}]
    return json.dumps({"type": "doc", "content": content}, ensure_ascii=False)


def _fill_single_field(body: str, value: str) -> list[tuple[str, str | None]]:
    """Fill the only detected field; return (text, first-line indent) per paragraph."""
    source = docx_with_body(body)
    generation = DocxAnalyzer().analyze(source, "mixed.docx")
    field = generation.candidates[0].model_copy(
        update={"status": CandidateStatus.ACCEPTED, "type": FieldType.LONG_TEXT}
    )
    generation.candidates = [field]
    output = DocxFiller().fill(source, generation, FillRequest(values={field.id: value}))
    return [
        (
            "".join(node.text or "" for node in paragraph.findall(".//w:t", NS)),
            None if (ind := paragraph.find("w:pPr/w:ind", NS)) is None
            else ind.get(f"{{{W}}}firstLine"),
        )
        for paragraph in etree.fromstring(word_document_text(output).encode()).iter(f"{{{W}}}p")
    ]


def test_sub_headings_in_a_dashed_long_text_field_are_not_dashed() -> None:
    """UC-A06 TC09."""
    paragraphs = _fill_single_field(
        "<w:p><w:r><w:t>1. Mặt được:</w:t></w:r></w:p>"
        '<w:p><w:pPr><w:ind w:firstLine="720"/></w:pPr><w:r><w:t>- ………………………</w:t></w:r></w:p>',
        _mixed_rich_text(),
    )

    assert [text for text, _ in paragraphs] == [
        "1. Mặt được:",
        "1.1 Về tiến độ:",
        "- Đúng hạn",
        "- Đạt chỉ tiêu",
    ]


def test_lists_on_pure_dotted_lines_are_indented_like_the_surrounding_text() -> None:
    """UC-A06 TC09."""
    paragraphs = _fill_single_field(
        '<w:p><w:pPr><w:ind w:firstLine="720"/></w:pPr><w:r><w:t>Kết quả:</w:t></w:r></w:p>'
        "<w:p><w:r><w:t>………………………………………………</w:t></w:r></w:p>",
        _mixed_rich_text(),
    )

    assert paragraphs == [
        ("Kết quả:", "720"),
        ("1.1 Về tiến độ:", "720"),
        ("- Đúng hạn", "720"),
        ("- Đạt chỉ tiêu", "720"),
    ]


def test_adds_space_when_label_touches_blank_without_whitespace() -> None:
    source = docx_with_body(
        "<w:p><w:r><w:t>ĐOÀN KHOA</w:t></w:r><w:r><w:t>……………………</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>BCH CHI ĐOÀN………………….</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>Họ tên: ……………………</w:t></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "tight-labels.docx")
    accepted = [
        field.model_copy(update={"status": CandidateStatus.ACCEPTED})
        for field in generation.candidates
    ]
    generation.candidates = accepted
    values = {
        accepted[0].id: "Công nghệ Thông tin",
        accepted[1].id: "24A01",
        accepted[2].id: "Nguyễn An",
    }

    output = DocxFiller().fill(source, generation, FillRequest(values=values))
    xml = word_document_text(output)

    assert "ĐOÀN KHOA" in xml
    assert " Công nghệ Thông tin" in xml
    assert "BCH CHI ĐOÀN 24A01" in xml
    assert "Họ tên: Nguyễn An" in xml
    assert "Họ tên:  Nguyễn An" not in xml


def test_formats_money_values_with_vietnamese_separators_and_avoids_duplicate_unit() -> None:
    source = docx_with_body(
        "<w:p><w:r><w:t>Kinh phí dự kiến: {{kinh_phi}}</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>Hỗ trợ thêm: {{ho_tro}} đồng</w:t></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "money-format.docx")
    fields = [
        field.model_copy(
            update={
                "status": CandidateStatus.ACCEPTED,
                "type": FieldType.MONEY,
                "rules": field.rules.model_copy(update={"currency": "VND"}),
            }
        )
        for field in generation.candidates
    ]
    generation.candidates = fields

    output = DocxFiller().fill(
        source,
        generation,
        FillRequest(values={fields[0].id: "10000000", fields[1].id: "1250000.5"}),
    )
    xml = word_document_text(output)

    assert "Kinh phí dự kiến: 10.000.000 VND" in xml
    assert "Hỗ trợ thêm: 1.250.000,5 đồng" in xml
    assert "VND đồng" not in xml


def test_fills_rich_text_on_tab_span_after_ppr_tab_stop() -> None:
    source = docx_with_body(
        '<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="9480"/></w:tabs></w:pPr>'
        '<w:r><w:t xml:space="preserve">7. Địa chỉ: </w:t><w:tab/></w:r></w:p>'
    )
    generation = DocxAnalyzer().analyze(source, "tab-span.docx")
    # pPr tab adds 1 offset + "7. Địa chỉ: " (12) => trailing w:tab is detected at [13, 14]
    tab_field = generation.candidates[0].model_copy(
        update={"status": CandidateStatus.ACCEPTED, "type": FieldType.LONG_TEXT}
    )
    generation.candidates = [tab_field]
    tiptap = (
        '{"type":"doc","content":[{"type":"paragraph",'
        ' "content":[{"type":"text","text":"123 Lê Lợi"}]}]}'
    )

    output = DocxFiller().fill(source, generation, FillRequest(values={tab_field.id: tiptap}))
    xml = word_document_text(output)
    assert "7. Địa chỉ: " in xml
    assert "123 Lê Lợi" in xml


def test_fills_empty_table_cell_when_ppr_tab_shifts_text_node_offset() -> None:
    source = docx_with_body(
        "<w:tbl><w:tr>"
        "<w:tc><w:p><w:r><w:t>STT</w:t></w:r></w:p></w:tc>"
        '<w:tc><w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="9480"/></w:tabs></w:pPr>'
        "<w:r><w:t/></w:r></w:p></w:tc>"
        "</w:tr></w:tbl>"
    )
    generation = DocxAnalyzer().analyze(source, "cell-tab-offset.docx")
    field = generation.candidates[0].model_copy(update={"status": CandidateStatus.ACCEPTED})
    generation.candidates = [field]

    output = DocxFiller().fill(source, generation, FillRequest(values={field.id: "500000"}))
    assert "500000" in word_document_text(output)

    rich_field = field.model_copy(update={"type": FieldType.LONG_TEXT})
    generation.candidates = [rich_field]
    tiptap = (
        '{"type":"doc","content":[{"type":"paragraph",'
        ' "content":[{"type":"text","text":"Ghi chú mới"}]}]}'
    )
    rich_output = DocxFiller().fill(source, generation, FillRequest(values={rich_field.id: tiptap}))
    assert "Ghi chú mới" in word_document_text(rich_output)


def test_fills_rich_text_into_empty_or_tab_only_paragraph_without_text_runs() -> None:
    source = docx_with_body(
        "<w:tbl><w:tr>"
        "<w:tc><w:p><w:r><w:t>Nội dung</w:t></w:r></w:p></w:tc>"
        '<w:tc><w:p><w:pPr><w:rPr><w:sz w:val="26"/></w:rPr></w:pPr>'
        "<w:r><w:rPr/></w:r></w:p></w:tc>"
        "</w:tr></w:tbl>"
        "<w:p><w:r><w:tab/></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "empty-cell-rich.docx")
    cell_field = generation.candidates[0].model_copy(
        update={"status": CandidateStatus.ACCEPTED, "type": FieldType.LONG_TEXT}
    )
    from app.modules.templates.schemas import DetectionMethod, FieldCandidate, SourceLocation

    tab_only_block = generation.blocks[-1]
    tab_field = FieldCandidate(
        id="tab_only",
        label="Tab only",
        type=FieldType.LONG_TEXT,
        status=CandidateStatus.ACCEPTED,
        occurrences=[
            SourceLocation(
                block_id=tab_only_block.id,
                start=0,
                end=len(tab_only_block.text),
                path=tab_only_block.path,
                excerpt=tab_only_block.text,
            )
        ],
        methods=[DetectionMethod.MANUAL],
        confidence=1.0,
    )
    generation.candidates = [cell_field, tab_field]
    tiptap = (
        '{"type":"doc","content":[{"type":"paragraph",'
        ' "content":[{"type":"text","text":"Nội dung cell"}]}]}'
    )

    output = DocxFiller().fill(
        source,
        generation,
        FillRequest(values={cell_field.id: tiptap, tab_field.id: tiptap}),
    )
    xml = word_document_text(output)
    assert xml.count("Nội dung cell") == 2


def test_strip_word_comments_handles_xml_comments_across_parts() -> None:
    base = docx_with_body("<w:p><w:r><w:t>{{Nội dung}}</w:t></w:r></w:p>")
    content_types = (
        '<?xml version="1.0"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        "<!-- content types comment -->"
        '<Default Extension="rels" '
        'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.'
        'wordprocessingml.document.main+xml"/>'
        "</Types>"
    )
    rels = (
        '<?xml version="1.0"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        "<!-- rels comment -->"
        "</Relationships>"
    )
    header = (
        '<?xml version="1.0"?>'
        '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<!-- header comment --><w:p/></w:hdr>"
    )
    numbering = (
        '<?xml version="1.0"?>'
        '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<!-- numbering comment --></w:numbering>"
    )
    settings = (
        '<?xml version="1.0"?>'
        '<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<!-- settings comment --></w:settings>"
    )

    stream = BytesIO()
    with ZipFile(BytesIO(base), "r") as reader, ZipFile(stream, "w") as writer:
        for name in reader.namelist():
            payload = content_types if name == "[Content_Types].xml" else reader.read(name)
            writer.writestr(name, payload)
        writer.writestr("word/_rels/document.xml.rels", rels)
        writer.writestr("word/header1.xml", header)
        writer.writestr("word/numbering.xml", numbering)
        writer.writestr("word/settings.xml", settings)
    source = stream.getvalue()

    generation = DocxAnalyzer().analyze(source, "nd30-comments.docx")
    accepted = generation.candidates[0].model_copy(update={"status": CandidateStatus.ACCEPTED})
    generation.candidates = [accepted]

    filled = DocxFiller().fill(
        source, generation, FillRequest(values={accepted.id: "Đã điền thành công"})
    )
    assert "Đã điền thành công" in word_document_text(filled)


def test_pure_dotted_long_text_preserves_first_line_indent_and_skips_empty_bullets() -> None:
    source = docx_with_body(
        "<w:p><w:r><w:t>1. Nội dung chi tiết:</w:t></w:r></w:p>"
        '<w:p><w:pPr><w:ind w:firstLine="720"/></w:pPr>'
        "<w:r><w:t>………………………………</w:t></w:r></w:p>"
        '<w:p><w:pPr><w:ind w:firstLine="720"/></w:pPr>'
        "<w:r><w:t>………………………………</w:t></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "pure-dotted-indent.docx")
    field = generation.candidates[0].model_copy(
        update={"status": CandidateStatus.ACCEPTED, "type": FieldType.LONG_TEXT}
    )
    generation.candidates = [field]
    tiptap = (
        '{"type":"doc","content":['
        '{"type":"paragraph","content":[{"type":"text","text":"Đoạn một."}]},'
        '{"type":"bulletList","content":['
        '{"type":"listItem","content":[{"type":"paragraph","content":['
        '{"type":"text","text":"Mục một"}]}]},'
        '{"type":"listItem","content":[{"type":"paragraph"}]}'
        "]}]}"
    )

    output = DocxFiller().fill(source, generation, FillRequest(values={field.id: tiptap}))
    xml = word_document_text(output)

    assert "Đoạn một." in xml
    assert "- Mục một" in xml
    assert xml.count('w:firstLine="720"') == 2
    assert xml.count("- ") == 1
    assert "• " not in xml
    assert "………………………………" not in xml


def test_dashed_dotted_long_text_does_not_force_dash_onto_numbered_headings() -> None:
    source = docx_with_body(
        "<w:p><w:r><w:t>1. Kết quả thực hiện:</w:t></w:r></w:p>"
        '<w:p><w:pPr><w:ind w:firstLine="720"/></w:pPr>'
        "<w:r><w:t>- ………………………………</w:t></w:r></w:p>"
    )
    generation = DocxAnalyzer().analyze(source, "dashed-headings.docx")
    field = generation.candidates[0].model_copy(
        update={"status": CandidateStatus.ACCEPTED, "type": FieldType.LONG_TEXT}
    )
    generation.candidates = [field]
    tiptap = (
        '{"type":"doc","content":['
        '{"type":"paragraph","content":[{"type":"text","text":"1.1 Về tiến độ:"}]},'
        '{"type":"bulletList","content":['
        '{"type":"listItem","content":[{"type":"paragraph","content":['
        '{"type":"text","text":"Hoàn thành đúng hạn"}]}]}'
        "]}]}"
    )

    output = DocxFiller().fill(source, generation, FillRequest(values={field.id: tiptap}))
    xml = word_document_text(output)

    assert "1.1 Về tiến độ:" in xml
    assert "- 1.1 Về tiến độ:" not in xml
    assert "- Hoàn thành đúng hạn" in xml


def test_detects_single_ellipsis_blanks_for_time_and_place() -> None:
    """UC-A03 TC11 — the BM-06 lines."""
    source = docx_with_body(
        "<w:p><w:r><w:t>Thời gian: …giờ…phút, ngày …/…/2024 (thứ…)</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>Địa điểm: Phòng…, cơ sở…, Trường Đại học.</w:t></w:r></w:p>"
    )
    analyzer = DocxAnalyzer()
    generation = analyzer.analyze(source, "time-place.docx")

    blocks = [o.block_id for c in generation.candidates for o in c.occurrences]
    assert blocks.count("body/p:0") == 4  # giờ, phút, date, thứ
    assert blocks.count("body/p:1") == 2  # Phòng, cơ sở
    labels = [c.label for c in generation.candidates]
    assert not [label for label in labels if "…" in label], labels
    assert {"Giờ", "Phút"} <= set(labels)


def test_an_ellipsis_in_prose_is_not_a_blank() -> None:
    source = docx_with_body(
        "<w:p><w:r><w:t>Hỗ trợ văn phòng… và thu nhập, … theo quy định.</w:t></w:r></w:p>"
    )

    assert DocxAnalyzer().analyze(source, "prose.docx").candidates == []


def test_preview_marks_dotted_areas_that_have_no_field() -> None:
    """UC-A03 TC11 — the BM-01 comment areas."""
    dotted = "<w:p><w:r><w:t>………………………………………</w:t></w:r></w:p>"
    source = docx_with_body("<w:p><w:r><w:t>NHẬN XÉT CỦA BCH</w:t></w:r></w:p>" + dotted * 3)
    generation = DocxAnalyzer().analyze(source, "areas.docx")
    generation.candidates = []

    html = DocxPreviewRenderer().render(source, generation)

    assert "docx-form-field-unlabeled" in html
    assert 'placeholder="Chưa gắn trường"' in html
