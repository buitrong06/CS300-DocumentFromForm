from __future__ import annotations

import json
from io import BytesIO
from typing import Any
from zipfile import ZipFile

import pytest
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from lxml import etree

from app.core.models import TemplateField
from app.modules.drafts.rich_text import (
    MAX_RICH_TEXT_CHARS,
    RichTextError,
    ordered_list_start,
    rich_text_to_word_runs,
    validate_rich_text,
)
from app.modules.templates.schemas import CandidateStatus, FieldType, FillRequest
from app.modules.templates.services.docx_analyzer import NS, DocxAnalyzer
from app.modules.templates.services.docx_filler import DocxFiller
from app.modules.validation.service import validate_field


def test_validates_tiptap_json_and_converts_bold_italic_and_bullets() -> None:
    payload = json.dumps(
        {
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [
                        {"type": "text", "text": "Kết quả ", "marks": [{"type": "bold"}]},
                        {"type": "text", "text": "đã kiểm tra", "marks": [{"type": "italic"}]},
                    ],
                },
                {
                    "type": "bulletList",
                    "content": [
                        {
                            "type": "listItem",
                            "content": [
                                {
                                    "type": "paragraph",
                                    "content": [{"type": "text", "text": "Mục một"}],
                                }
                            ],
                        }
                    ],
                },
            ],
        },
        ensure_ascii=False,
    )

    document = validate_rich_text(payload)
    runs = rich_text_to_word_runs(document)

    assert [(run.text, run.bold, run.italic) for run in runs] == [
        ("Kết quả ", True, False),
        ("đã kiểm tra", False, True),
        ("\n• Mục một", False, False),
    ]


def test_rejects_html_and_unsupported_tiptap_nodes() -> None:
    with pytest.raises(RichTextError, match="HTML"):
        validate_rich_text("<strong>not allowed</strong>")

    with pytest.raises(RichTextError, match="Unsupported"):
        validate_rich_text(json.dumps({"type": "doc", "content": [{"type": "image"}]}))


def test_empty_tiptap_document_does_not_satisfy_a_required_long_text_field() -> None:
    field = TemplateField(
        template_id=1,
        field_key="noi_dung_de_xuat",
        label="Nội dung đề xuất",
        field_type="long_text",
        is_required=True,
    )
    empty_document = json.dumps(
        {"type": "doc", "content": [{"type": "paragraph"}]}, ensure_ascii=False
    )

    findings = validate_field(field, empty_document)

    assert [finding.code for finding in findings] == ["required.noi_dung_de_xuat"]


def doc_json(*blocks: dict[str, Any]) -> str:
    return json.dumps({"type": "doc", "content": list(blocks)}, ensure_ascii=False)



def paragraph(text: str) -> dict[str, Any]:
    return {"type": "paragraph", "content": [{"type": "text", "text": text}]}



def ordered_list(start: int, *texts: str) -> dict[str, Any]:
    # Exactly what editor.getJSON() emits for StarterKit's orderedList.
    return {
        "type": "orderedList",
        "attrs": {"start": start, "type": None},
        "content": [{"type": "listItem", "content": [paragraph(text)]} for text in texts],
    }



def assert_run_properties_in_schema_order(root: etree._Element) -> None:
    order = ["rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "color", "sz", "szCs", "u"]
    for properties in root.iterfind(".//w:rPr", NS):
        names = [etree.QName(child).localname for child in properties]
        known = [order.index(name) for name in names if name in order]
        assert known == sorted(known), names



def document_root(payload: bytes) -> etree._Element:
    with ZipFile(BytesIO(payload)) as archive:
        return etree.fromstring(archive.read("word/document.xml"))



def test_accepts_ordered_list_attributes_emitted_by_the_real_editor() -> None:
    runs = rich_text_to_word_runs(validate_rich_text(doc_json(ordered_list(3, "A", "B"))))

    assert "".join(run.text for run in runs) == "3. A\n4. B"



@pytest.mark.parametrize(
    "attrs",
    [{"start": 0}, {"start": "1"}, {"start": 1, "type": "a"}, {"start": 1, "style": "x"}],
)
def test_rejects_unsupported_ordered_list_attributes(attrs: dict[str, Any]) -> None:
    block = {**ordered_list(1, "A"), "attrs": attrs}

    with pytest.raises(RichTextError):
        validate_rich_text(doc_json(block))



def test_rich_text_runs_keep_word_schema_order() -> None:
    document = Document()
    run = document.add_paragraph().add_run("{{Nội dung}}")
    run.font.name = "Times New Roman"
    run.font.size = 177800
    stream = BytesIO()
    document.save(stream)
    generation = DocxAnalyzer().analyze(stream.getvalue(), "t.docx")
    candidate = generation.candidates[0].model_copy(
        update={"status": CandidateStatus.ACCEPTED, "type": FieldType.LONG_TEXT}
    )
    generation.candidates = [candidate]
    value = doc_json(
        {
            "type": "paragraph",
            "content": [
                {"type": "text", "text": "x", "marks": [{"type": "italic"}, {"type": "bold"}]}
            ],
        }
    )

    output = DocxFiller().fill(
        stream.getvalue(), generation, FillRequest(values={candidate.id: value})
    )

    assert_run_properties_in_schema_order(document_root(output))



@pytest.mark.parametrize(("justified", "tabs"), [(True, 1), (False, 0)])
def test_rich_text_line_breaks_do_not_stretch_justified_lines(justified: bool, tabs: int) -> None:
    """A bare line break in a justified paragraph spreads the words across the page."""
    document = Document()
    item = document.add_paragraph("{{Nội dung}}")
    if justified:
        item.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    stream = BytesIO()
    document.save(stream)
    generation = DocxAnalyzer().analyze(stream.getvalue(), "t.docx")
    candidate = generation.candidates[0].model_copy(
        update={"status": CandidateStatus.ACCEPTED, "type": FieldType.LONG_TEXT}
    )
    generation.candidates = [candidate]

    output = DocxFiller().fill(
        stream.getvalue(),
        generation,
        FillRequest(values={candidate.id: doc_json(paragraph("một"), paragraph("hai"))}),
    )

    root = document_root(output)
    assert len(root.findall(".//w:br", NS)) == 1
    assert len(root.findall(".//w:r/w:tab", NS)) == tabs
    if tabs:
        line_break = root.find(".//w:br", NS)
        assert line_break is not None
        assert line_break.getprevious() is not None
        assert etree.QName(line_break.getprevious()).localname == "tab"


@pytest.mark.parametrize(
    ("length", "fails"),
    [
        (MAX_RICH_TEXT_CHARS - 1, False),
        (MAX_RICH_TEXT_CHARS, False),
        (MAX_RICH_TEXT_CHARS + 1, True),
    ],
)
def test_rich_text_size_limit_boundary(length: int, fails: bool) -> None:
    payload = "a" * length
    if fails:
        with pytest.raises(RichTextError, match="size limit"):
            validate_rich_text(payload)
    else:
        assert len(validate_rich_text(payload).lines[0][0].text) == length


@pytest.mark.parametrize(
    ("start", "valid"),
    [(0, False), (1, True), (9999, True), (10000, False), (True, False), (False, False)],
)
def test_ordered_list_start_boundaries(start: int | bool, valid: bool) -> None:
    if valid:
        assert ordered_list_start({"start": start}) == start
    else:
        with pytest.raises(RichTextError):
            ordered_list_start({"start": start})

