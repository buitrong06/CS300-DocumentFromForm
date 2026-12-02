from io import BytesIO
from zipfile import ZipFile

from app.modules.templates.schemas import CandidateStatus, FieldType, FillRequest
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.services.docx_filler import DocxFiller
from tests.templates.test_docx_analyzer import docx_with_body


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
