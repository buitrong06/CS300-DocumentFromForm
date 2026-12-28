from __future__ import annotations

import hashlib
import re
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from typing import cast
from uuid import uuid4
from zipfile import BadZipFile

from lxml import etree

from app.modules.templates.schemas import (
    AnalysisWarning,
    ChoiceOption,
    DetectionMethod,
    DocumentBlock,
    FieldCandidate,
    FieldRules,
    FieldType,
    FormGeneration,
    Instruction,
    SourceLocation,
)
from app.shared.docx_zip import read_safe_docx_parts

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
V = "urn:schemas-microsoft-com:vml"
NS = {"w": W, "v": V}
SAFE_XML_PARSER = etree.XMLParser(resolve_entities=False, no_network=True)
MARKER_RE = re.compile(r"\{\{\s*([^{}\n]{1,120}?)\s*\}\}")
# Preset frames hide the field key here and show a dotted blank instead.
FIELD_BOOKMARK_RE = re.compile(r"^docfill_field_([a-z][a-z0-9_]{0,40})_(\d+)$")
UNDERSCORE_RE = re.compile(r"_{3,}")
# A lone "…" is a blank only after a label colon or "ngày/tháng/năm"; elsewhere ("thu nhập, …")
# it is the prose ellipsis.
DOTTED_RE = re.compile(
    r"(?:[.…·]\s*){3,}"
    r"|(?:(?<=[:：])|(?<=[:：]\s)|(?<=ngày )|(?<=Ngày )|(?<=tháng )|(?<=năm )"
    r"|(?<=Phòng)|(?<=cơ sở)|(?<=\(thứ))…+(?![\w…/])"
    # "…giờ…phút": the blank comes before its unit.
    r"|…+(?=\s?(?:giờ|phút)(?!\w))"
    r"|…+\s?/\s?…+\s?/\s?(?:19|20)\d{2}"
)
# Blanks that end the previous label. Narrower than DOTTED_RE: a lone "…" elsewhere
# stays part of the label, which curated template labels rely on.
LABEL_BOUNDARY_RE = re.compile(
    r"(?:[.…·]\s*){3,}"
    r"|(?:(?<=Phòng)|(?<=cơ sở))…+"
    r"|…+(?=\s?(?:giờ|phút)(?!\w))"
    r"|…+\s?/\s?…+\s?/\s?(?:19|20)\d{2}"
)
CHECKBOX_RE = re.compile(r"[□☐☑☒▢■□]")
BOXED_CHARACTER_RE = re.compile(r"☐{6,}")
REFERENCE_PLACEHOLDER_RE = re.compile(r"(?:…{2,}|\.{6,}|·{2,})[.]?")
TAB_BLANK_RE = re.compile(r"\t+")
ENDS_WITH_BLANK_RE = re.compile(r"(?:…|[.·_]{2})[.…·_]*\s*$")
# Inside a date a single ellipsis already is a blank. It never ends in whitespace.
DATE_BLANK = r"(?:…|[._·]{2})(?:[ \t]?[.…·_])*"
DATE_CHAIN_RE = re.compile(
    rf"{DATE_BLANK}\s*(?:tháng|month)\s*{DATE_BLANK}\s*(?:năm|year)"
    rf"(?:\s*(?P<fixed_year>(?:19|20)\d{{2}})|(?:\s*20(?=\s*[.…·_]))?\s*{DATE_BLANK})",
    flags=re.IGNORECASE,
)
YEAR_RANGE_BLANK_RE = re.compile(
    r"(?:19|20)(?:…|[._·]{2,})\s*[-–/]\s*(?:19|20)(?:…|[._·]{2,})"
)
RATIO_BLANK_RE = re.compile(r"(?:…|[._·]{2,})\s*/\s*(?:…|[._·]{2,})")
PURE_DOTTED_LINE_RE = re.compile(r"^\s*(?:[.…·]\s*){3,}$")
BULLETED_DOTTED_LINE_RE = re.compile(r"^\s*([-+•–—])\s*((?:[.…·]\s*){3,})\s*$")
TRAILING_PAREN_RE = re.compile(r"^(.*?)\s*\(([^()]+)\)\s*$")
SIGNATORY_HINT_RE = re.compile(r"^\s*\(\s*(?:ký|ghi rõ)", flags=re.IGNORECASE)
SIGNATORY_HEADING_RE = re.compile(
    r"(?:chủ nhiệm|người làm đơn|người đề nghị|người báo cáo|bí thư|"
    r"hiệu trưởng|giám đốc|trưởng\s+(?:phòng|ban|khoa)|tm\.|đại diện)",
    flags=re.IGNORECASE,
)
MAX_BRACKET_CHARS = 600
MAX_BRACKET_LABEL = 80
LONG_BRACKET_HINTS = ("chi tiết", "trình bày", "mở đầu", "nêu ")
DATE_TERMS = ("ngày", "tháng", "năm", "date", "dob")
MONEY_TERMS = ("tiền", "kinh phí", "chi phí", "đồng", "vnđ", "vnd", "amount", "budget")
NUMBER_TERMS = ("số", "number", "mã", "code", "quantity", "số lượng")
LONG_TERMS = ("nội dung", "mô tả", "lý do", "trình bày", "ý kiến", "summary", "description")


@dataclass(frozen=True)
class CommentAnchor:
    comment_id: str
    block_id: str
    start: int
    end: int


@dataclass(frozen=True)
class StructuralField:
    """A field represented by an OOXML structure instead of visible marker text."""

    block_id: str
    method: DetectionMethod
    label: str = ""
    visible_text: str = ""
    start: int | None = None
    end: int | None = None


class DocxAnalysisError(ValueError):
    pass


class DocxAnalyzer:
    """Reads OOXML directly so candidate locations survive formatting-run boundaries."""

    def analyze(self, payload: bytes, filename: str) -> FormGeneration:
        if not payload.startswith(b"PK"):
            raise DocxAnalysisError("Only .docx files are supported")
        self._field_spans: dict[str, list[tuple[int, int, str]]] = {}
        try:
            parts = read_safe_docx_parts(payload)
            document = etree.fromstring(parts["word/document.xml"], SAFE_XML_PARSER)
            comments = self._read_comments(parts)
            headers = self._read_parts(parts, "word/header")
            footers = self._read_parts(parts, "word/footer")
            footnotes = self._read_parts(parts, "word/footnotes")
            endnotes = self._read_parts(parts, "word/endnotes")
        except (KeyError, BadZipFile, etree.XMLSyntaxError) as exc:
            raise DocxAnalysisError("The file is not a readable DOCX document") from exc

        blocks: list[DocumentBlock] = []
        anchors: list[CommentAnchor] = []
        structural_fields: list[StructuralField] = []
        body = document.find("w:body", NS)
        if body is None:
            raise DocxAnalysisError("The document has no body")
        self._read_container(body, "body", blocks, anchors, structural_fields)
        for part_name, root in headers:
            self._read_container(
                root,
                f"header:{part_name}",
                blocks,
                anchors,
                structural_fields,
                kind="header",
            )
        for part_name, root in footers:
            self._read_container(
                root,
                f"footer:{part_name}",
                blocks,
                anchors,
                structural_fields,
                kind="footer",
            )
        for part_name, root in (*footnotes, *endnotes):
            for note in root.findall("w:footnote", NS) + root.findall("w:endnote", NS):
                note_id = note.get(f"{{{W}}}id", "unknown")
                self._read_container(
                    note,
                    f"note:{part_name}/id:{note_id}",
                    blocks,
                    anchors,
                    structural_fields,
                )

        candidates, warnings = self._detect(blocks, anchors, comments, structural_fields)
        warnings.extend(self._legacy_font_warnings(document))
        if not any(block.text.strip() for block in blocks) and not candidates:
            raise DocxAnalysisError("The document has no text or fillable fields")
        self._detect_vml_entry_fields(body, blocks, candidates)
        return FormGeneration(
            id=str(uuid4()),
            filename=filename,
            sha256=hashlib.sha256(payload).hexdigest(),
            status="needs_review",
            revision=1,
            blocks=blocks,
            candidates=candidates,
            warnings=warnings,
        )

    def _legacy_font_warnings(self, document: etree._Element) -> list[AnalysisWarning]:
        legacy_fonts: list[str] = []
        seen: set[str] = set()
        for rfonts in document.iter(f"{{{W}}}rFonts"):
            for attr in (f"{{{W}}}ascii", f"{{{W}}}hAnsi", f"{{{W}}}cs"):
                font = (rfonts.get(attr) or "").strip()
                if not font or font in seen:
                    continue
                if re.search(
                    r"(?:^\.vn|^vni(?:[-_ ]|$)|(?:^|[ ._-])(?:vn|vni)(?:[ ._-]|$))",
                    font,
                    flags=re.IGNORECASE,
                ):
                    seen.add(font)
                    legacy_fonts.append(font)
        if not legacy_fonts:
            return []
        joined = ", ".join(legacy_fonts[:4])
        return [
            AnalysisWarning(
                code="legacy_font_encoding",
                message=(
                    f"Legacy TCVN3/VNI font encoding detected ({joined}); "
                    "extracted labels may need Unicode conversion."
                ),
            )
        ]

    def _detect_vml_entry_fields(
        self, body: etree._Element, blocks: list[DocumentBlock], candidates: list[FieldCandidate]
    ) -> None:
        """Treat rows of aligned VML rectangles after a label as a fillable field."""
        blocks_by_id = {block.id: block for block in blocks}
        existing_blocks = {occ.block_id for field in candidates for occ in field.occurrences}

        def visit(container: etree._Element, path: str) -> None:
            paragraph_index = 0
            table_index = 0
            for child in container:
                if child.tag == f"{{{W}}}p":
                    block_id = f"{path}/p:{paragraph_index}"
                    paragraph_index += 1
                    rects = child.findall(".//v:rect", NS)
                    block = blocks_by_id.get(block_id)
                    if block is None or len(rects) < 6 or block_id in existing_blocks:
                        continue
                    raw_label = block.text.strip()
                    if not re.search(r"[:：]\s*$", raw_label):
                        continue
                    label = self._normal_label(re.sub(r"[:：]\s*$", "", raw_label))
                    candidate = self._new_candidate(
                        block,
                        len(block.text),
                        len(block.text),
                        label,
                        DetectionMethod.VML_FIELD,
                        0.9,
                    )
                    candidate.evidence.append(
                        f"Detected {len(rects)} aligned Word entry cells after the field label."
                    )
                    candidates.append(candidate)
                    existing_blocks.add(block_id)
                elif child.tag == f"{{{W}}}tbl":
                    table_path = f"{path}/tbl:{table_index}"
                    table_index += 1
                    for row_index, row in enumerate(child.findall("w:tr", NS)):
                        for cell_index, cell in enumerate(row.findall("w:tc", NS)):
                            visit(cell, f"{table_path}/r:{row_index}/c:{cell_index}")

        visit(body, "body")

    def _read_parts(
        self, parts_by_name: dict[str, bytes], prefix: str
    ) -> list[tuple[str, etree._Element]]:
        parts: list[tuple[str, etree._Element]] = []
        for name, raw in parts_by_name.items():
            if name.startswith(prefix) and name.endswith(".xml"):
                try:
                    parts.append(
                        (
                            name.rsplit("/", 1)[-1],
                            etree.fromstring(raw, SAFE_XML_PARSER),
                        )
                    )
                except etree.XMLSyntaxError:
                    continue
        return parts

    def _read_comments(self, parts_by_name: dict[str, bytes]) -> dict[str, str]:
        try:
            root = etree.fromstring(parts_by_name["word/comments.xml"], SAFE_XML_PARSER)
        except KeyError:
            return {}
        comments: dict[str, str] = {}
        for node in root.findall("w:comment", NS):
            comment_id = node.get(f"{{{W}}}id")
            if comment_id is not None:
                comments[comment_id] = self._element_text(node).strip()
        return comments

    def _read_container(
        self,
        container: etree._Element,
        path: str,
        blocks: list[DocumentBlock],
        anchors: list[CommentAnchor],
        structural_fields: list[StructuralField],
        *,
        kind: str = "paragraph",
    ) -> None:
        paragraph_index = 0
        table_index = 0
        for child in container:
            if child.tag == f"{{{W}}}p":
                block_id = f"{path}/p:{paragraph_index}"
                paragraph_index += 1
                text, paragraph_anchors = self._paragraph_text_and_anchors(child, block_id)
                blocks.append(DocumentBlock(id=block_id, kind=kind, text=text, path=block_id))
                anchors.extend(paragraph_anchors)
                structural_fields.extend(self._structural_fields(child, block_id, text))
            elif child.tag == f"{{{W}}}tbl":
                table_path = f"{path}/tbl:{table_index}"
                table_index += 1
                self._read_table(child, table_path, blocks, anchors, structural_fields, kind)

    def _read_table(
        self,
        table: etree._Element,
        table_path: str,
        blocks: list[DocumentBlock],
        anchors: list[CommentAnchor],
        structural_fields: list[StructuralField],
        kind: str,
    ) -> None:
        rows = table.findall("w:tr", NS)
        for row_index, row in enumerate(rows):
            cells = row.findall("w:tc", NS)
            for cell_index, cell in enumerate(cells):
                cell_path = f"{table_path}/r:{row_index}/c:{cell_index}"
                before = len(blocks)
                self._read_container(
                    cell,
                    cell_path,
                    blocks,
                    anchors,
                    structural_fields,
                    kind="table_cell",
                )
                for block in blocks[before:]:
                    block.parent_table = table_path

    def _structural_fields(
        self, paragraph: etree._Element, block_id: str, text: str
    ) -> list[StructuralField]:
        fields: list[StructuralField] = []
        sdt_starts: dict[int, tuple[etree._Element, int]] = {}
        field_stack: list[tuple[int, str | None]] = []
        offset = 0
        for node in paragraph.iter():
            if node.tag == f"{{{W}}}sdt":
                sdt_starts[id(node)] = (node, offset)
            elif node.tag == f"{{{W}}}fldChar":
                fld_type = node.get(f"{{{W}}}fldCharType")
                if fld_type == "begin":
                    field_stack.append((offset, None))
                elif fld_type == "end" and field_stack:
                    field_start, merge_label = field_stack.pop()
                    if merge_label is not None:
                        fields.append(
                            StructuralField(
                                block_id,
                                DetectionMethod.MERGE_FIELD,
                                merge_label,
                                f"«{merge_label}»",
                                start=field_start,
                                end=offset,
                            )
                        )
            elif node.tag == f"{{{W}}}instrText" and field_stack:
                match = re.search(
                    r"\bMERGEFIELD\s+(?:\\\S+\s+)*[\"']?([^\s\\\"']+)",
                    node.text or "",
                    flags=re.IGNORECASE,
                )
                if match is not None:
                    field_start, _ = field_stack[-1]
                    field_stack[-1] = (field_start, match.group(1).strip("«»"))
            elif node.tag == f"{{{W}}}t":
                value = node.text or ""
                parent = node.getparent()
                run = parent if parent is not None and parent.tag == f"{{{W}}}r" else None
                underline = run.find("w:rPr/w:u", NS) if run is not None else None
                underline_value = underline.get(f"{{{W}}}val") if underline is not None else None
                if (
                    len(value) >= 3
                    and value.isspace()
                    and underline_value not in {None, "none", "nil"}
                ):
                    fields.append(
                        StructuralField(
                            block_id,
                            DetectionMethod.UNDERLINED_BLANK,
                            start=offset,
                            end=offset + len(value),
                        )
                    )
                offset += len(value)
            elif node.tag == f"{{{W}}}tab":
                offset += 1
            elif node.tag in {f"{{{W}}}br", f"{{{W}}}cr", f"{{{W}}}sym"}:
                offset += 1

        for sdt, sdt_start in sdt_starts.values():
            properties = sdt.find("w:sdtPr", NS)
            alias = properties.find("w:alias", NS) if properties is not None else None
            tag = properties.find("w:tag", NS) if properties is not None else None
            label = alias if alias is not None else tag
            label_text = label.get(f"{{{W}}}val", "") if label is not None else ""
            visible = self._element_text(sdt)
            fields.append(
                StructuralField(
                    block_id,
                    DetectionMethod.CONTENT_CONTROL,
                    label_text,
                    visible,
                    start=sdt_start,
                    end=sdt_start + len(visible),
                )
            )
        return fields

    def _paragraph_text_and_anchors(
        self, paragraph: etree._Element, block_id: str
    ) -> tuple[str, list[CommentAnchor]]:
        text_parts: list[str] = []
        active: dict[str, int] = {}
        open_fields: dict[str, tuple[int, str]] = {}
        anchors: list[CommentAnchor] = []
        for node in paragraph.iter():
            if node.tag == f"{{{W}}}commentRangeStart":
                comment_id = node.get(f"{{{W}}}id")
                if comment_id is not None:
                    active[comment_id] = len("".join(text_parts))
            elif node.tag == f"{{{W}}}commentRangeEnd":
                comment_id = node.get(f"{{{W}}}id")
                if comment_id is not None and comment_id in active:
                    anchors.append(
                        CommentAnchor(
                            comment_id, block_id, active.pop(comment_id), len("".join(text_parts))
                        )
                    )
            elif node.tag == f"{{{W}}}bookmarkStart":
                bookmark_id = node.get(f"{{{W}}}id")
                matched = FIELD_BOOKMARK_RE.fullmatch(node.get(f"{{{W}}}name", ""))
                if bookmark_id is not None and matched is not None:
                    open_fields[bookmark_id] = (len("".join(text_parts)), matched.group(1))
            elif node.tag == f"{{{W}}}bookmarkEnd":
                bookmark_id = node.get(f"{{{W}}}id")
                if bookmark_id is not None and bookmark_id in open_fields:
                    start, key = open_fields.pop(bookmark_id)
                    end = len("".join(text_parts))
                    if end > start:
                        self._field_spans.setdefault(block_id, []).append((start, end, key))
            elif node.tag == f"{{{W}}}t":
                text_parts.append(node.text or "")
            elif node.tag == f"{{{W}}}tab":
                text_parts.append("\t")
            elif node.tag in {f"{{{W}}}br", f"{{{W}}}cr"}:
                text_parts.append("\n")
            elif node.tag == f"{{{W}}}sym":
                text_parts.append(self._symbol_text(node))
        return "".join(text_parts), anchors

    def _symbol_text(self, node: etree._Element) -> str:
        font = node.get(f"{{{W}}}font", "").casefold()
        value = node.get(f"{{{W}}}char", "")
        if font.startswith("wingdings") and value.upper() == "F0A3":
            return "☐"
        try:
            return chr(int(value, 16))
        except (TypeError, ValueError):
            return "\ufffc"

    def _element_text(self, element: etree._Element) -> str:
        values = cast(list[str], element.xpath(".//w:t/text()", namespaces=NS))
        return "".join(values)

    def _detect(
        self,
        blocks: list[DocumentBlock],
        anchors: list[CommentAnchor],
        comments: dict[str, str],
        structural_fields: list[StructuralField] | None = None,
    ) -> tuple[list[FieldCandidate], list[AnalysisWarning]]:
        candidates: list[FieldCandidate] = []
        warnings: list[AnalysisWarning] = []
        structural_fields = structural_fields or []
        by_label: dict[str, FieldCandidate] = {}
        bracket_labels: dict[str, int] = defaultdict(int)
        comment_by_block: dict[str, list[tuple[CommentAnchor, str]]] = defaultdict(list)
        for anchor in anchors:
            comment_text = comments.get(anchor.comment_id, "").strip()
            if comment_text:
                comment_by_block[anchor.block_id].append((anchor, comment_text))
        reference_definitions: dict[str, str] = {}
        for block in blocks:
            reference = re.match(r"\s*\((\d+)\)\s*(.+?)\s*$", block.text)
            if reference:
                reference_definitions[reference.group(1)] = reference.group(2).strip().rstrip(".")

        for block in blocks:
            if not block.text.strip() and block.kind != "table_cell":
                continue
            warnings.extend(self._marker_warnings(block))
            boxed_run = BOXED_CHARACTER_RE.search(block.text)
            if (
                boxed_run
                and block.kind == "table_cell"
                and not block.text[: boxed_run.start()].strip()
                and not block.text[boxed_run.end() :].strip()
            ):
                label = self._neighboring_table_cell_label(block, blocks)
                if label:
                    candidate = self._new_candidate(
                        block,
                        boxed_run.start(),
                        boxed_run.end(),
                        label,
                        DetectionMethod.BOXED_FIELD,
                        0.92,
                    )
                    candidate.rules.max_length = boxed_run.end() - boxed_run.start()
                    candidate.evidence.append(
                        f"Detected {candidate.rules.max_length} consecutive Wingdings "
                        "character-entry boxes."
                    )
                    self._merge_or_append(candidates, by_label, candidate, allow_merge=False)
                    continue
            named_blanks = self._field_spans.get(block.id, [])
            if named_blanks:
                for start, end, key in named_blanks:
                    label = self._normal_label(key)
                    candidate = self._new_candidate(
                        block, start, end, label, DetectionMethod.MARKER, 0.99
                    )
                    candidate.evidence.append(
                        "Dotted blank; the field key is stored in a hidden bookmark."
                    )
                    self._attach_comments(candidate, comment_by_block.get(block.id, []))
                    self._merge_or_append(candidates, by_label, candidate, allow_merge=True)
                continue
            marker_found = False
            for match in MARKER_RE.finditer(block.text):
                if (
                    (match.start() > 0 and block.text[match.start() - 1] == "{")
                    or (match.end() < len(block.text) and block.text[match.end()] == "}")
                ):
                    continue
                marker_found = True
                label = self._normal_label(match.group(1))
                candidate = self._new_candidate(
                    block, match.start(), match.end(), label, DetectionMethod.MARKER, 0.99
                )
                self._attach_comments(candidate, comment_by_block.get(block.id, []))
                self._merge_or_append(candidates, by_label, candidate, allow_merge=True)
            if marker_found:
                continue
            bracket_spans: list[tuple[int, int]] = []
            for start, end in self._bracket_spans(block.text):
                bracket = self._bracket_candidate(block, start, end, bracket_labels)
                if bracket is None:
                    continue
                self._attach_comments(bracket, comment_by_block.get(block.id, []))
                candidates.append(bracket)
                bracket_spans.append((start, end))
            reference_spans: list[tuple[int, int]] = []
            for match in REFERENCE_PLACEHOLDER_RE.finditer(block.text):
                if self._overlaps(match.start(), match.end(), bracket_spans):
                    continue
                reference = re.match(r"\s*\((\d+)\)", block.text[match.end() :])
                if not reference:
                    continue
                label, options = self._reference_field(reference.group(1), reference_definitions)
                candidate = self._new_candidate(
                    block, match.start(), match.end(), label, DetectionMethod.DOTTED_LINE, 0.88
                )
                if options:
                    candidate.type = FieldType.CHOICE
                    candidate.options = [
                        ChoiceOption(value=value.casefold().replace(" ", "_"), label=value)
                        for value in options
                    ]
                candidate.evidence.append(
                    f"Resolved placeholder reference ({reference.group(1)}) "
                    "from its note in the document."
                )
                self._merge_or_append(candidates, by_label, candidate, allow_merge=True)
                reference_spans.append((match.start(), match.end()))
            checkbox_matches = list(CHECKBOX_RE.finditer(block.text))
            grouped_checkbox = self._checkbox_group_candidate(block, checkbox_matches)
            if grouped_checkbox is not None:
                self._merge_or_append(
                    candidates, by_label, grouped_checkbox, allow_merge=False
                )
                checkbox_matches = []
            for match in checkbox_matches:
                if self._overlaps(match.start(), match.end(), bracket_spans):
                    continue
                label = self._checkbox_label(block.text, match.start())
                if label:
                    group_label = self._neighboring_table_cell_label(block, blocks)
                    field_label = f"{group_label} — {label}" if group_label else label
                    candidate = self._new_candidate(
                        block,
                        match.start(),
                        match.end(),
                        field_label,
                        DetectionMethod.CHECKBOX,
                        0.84,
                    )
                    candidate.type = FieldType.CHOICE
                    candidate.options = [
                        ChoiceOption(value="checked", label="Đã chọn"),
                        ChoiceOption(value="unchecked", label="Chưa chọn"),
                    ]
                    candidate.evidence.append(
                        f"Detected a Wingdings checkbox for option '{label}'."
                    )
                    self._merge_or_append(candidates, by_label, candidate, allow_merge=False)
            for match in TAB_BLANK_RE.finditer(block.text):
                if self._overlaps(match.start(), match.end(), bracket_spans):
                    continue
                # Dots before the tab are the blank; text after it is already filled in.
                if ENDS_WITH_BLANK_RE.search(block.text[: match.start()]):
                    continue
                if self._is_prefilled(block.text[match.end() :]):
                    continue
                label = self._label_before_blank(block.text, match.start())
                if label and (
                    block.text[: match.start()].rstrip().endswith(":")
                    or re.match(r"\s*\d+\.", label)
                ):
                    end = match.end()
                    following_dots = re.match(r"\s*(?:[.…·]\s*){3,}", block.text[end:])
                    method = DetectionMethod.EMPTY_TABLE_CELL
                    if following_dots:
                        end += len(following_dots.group(0).rstrip())
                        method = DetectionMethod.DOTTED_LINE
                    candidate = self._new_candidate(
                        block, match.start(), end, label, method, 0.68 if following_dots else 0.58
                    )
                    candidates.append(candidate)
            claimed = [*reference_spans, *bracket_spans]
            blank_spans = [
                span
                for span in self._blank_spans(block.text)
                if not self._overlaps(span[0], span[1], claimed)
            ]
            date_groups = [
                group
                for group in self._date_spans(block.text)
                if not self._overlaps(group[0], group[1], claimed)
            ]
            dated = [(start, end) for start, end, _ in date_groups]
            for start, end, label in date_groups:
                candidate = self._new_candidate(
                    block, start, end, label, DetectionMethod.DOTTED_LINE, 0.72
                )
                candidate.type = FieldType.DATE
                candidate.options = []
                candidate.rules.format = "vn_long_date"
                candidates.append(candidate)
            for start, end, method in blank_spans:
                if self._overlaps(start, end, dated):
                    continue
                if method is DetectionMethod.DOTTED_LINE and self._is_reference_dots(
                    block.text, start, end
                ):
                    continue
                if any(
                    candidate.occurrences[0].block_id == block.id
                    and candidate.occurrences[0].start <= start < candidate.occurrences[0].end
                    for candidate in candidates
                ):
                    continue
                label, hint = self._extract_label_and_hint(block.text, start)
                if label is None:
                    warnings.append(
                        AnalysisWarning(
                            code="ambiguous_blank",
                            message="A blank could not be associated with a label.",
                            block_id=block.id,
                        )
                    )
                    continue
                if self._is_heading_placeholder(block.text, start, end, label):
                    continue
                partial_date_slot = self._partial_date_slot_label(block.text, start, end)
                if partial_date_slot is not None:
                    label = partial_date_slot
                candidate = self._new_candidate(block, start, end, label, method, 0.62)
                if partial_date_slot is not None:
                    candidate.type = FieldType.NUMBER
                self._apply_parenthetical_hint(candidate, hint)
                self._attach_comments(candidate, comment_by_block.get(block.id, []))
                candidates.append(candidate)
            self._detect_short_structured_blanks(
                block, claimed, dated, candidates, comment_by_block
            )

        blocks_by_id = {item.id: item for item in blocks}
        for field in structural_fields:
            target_block = blocks_by_id.get(field.block_id)
            if target_block is None:
                continue
            if field.method is DetectionMethod.UNDERLINED_BLANK:
                start, end = field.start or 0, field.end or 0
                label, _ = self._extract_label_and_hint(target_block.text, start)
                if label is None:
                    warnings.append(
                        AnalysisWarning(
                            code="ambiguous_underlined_blank",
                            message="An underlined blank could not be associated with a label.",
                            block_id=target_block.id,
                        )
                    )
                    continue
                candidate = self._new_candidate(
                    target_block, start, end, label, field.method, 0.72
                )
            else:
                label = self._normal_label(field.label or field.visible_text)
                if not label or label == "Untitled field":
                    label = (
                        self._label_before_blank(target_block.text, len(target_block.text))
                        or "Nội dung"
                    )
                start = field.start if field.start is not None else 0
                end = field.end if field.end is not None else len(target_block.text)
                candidate = self._new_candidate(
                    target_block, start, end, label, field.method, 0.9
                )
                candidate.evidence.append(
                    "Detected from an OOXML structural field instead of a visible marker."
                )
            self._merge_or_append(candidates, by_label, candidate, allow_merge=True)

        self._detect_below_heading_blanks(blocks, candidates, warnings, comment_by_block)
        self._detect_empty_cells(blocks, candidates, by_label, warnings)
        self._detect_signature_fields(blocks, candidates)
        signature_cells = {
            re.sub(r"/p:\d+$", "", occurrence.block_id)
            for field in candidates
            if any("empty entry area below a signatory" in item for item in field.evidence)
            for occurrence in field.occurrences
        }
        warnings = [
            warning
            for warning in warnings
            if warning.block_id is None
            or not any(warning.block_id.startswith(f"{cell}/p:") for cell in signature_cells)
        ]
        self._propose_comment_only_fields(blocks, comment_by_block, candidates, by_label)
        return candidates, warnings

    def _reference_field(
        self, reference: str, definitions: dict[str, str]
    ) -> tuple[str, list[str]]:
        definition = definitions.get(reference, "")
        normalized = definition.casefold()
        if "cấp/cấp lại/gia hạn" in normalized or "cấp lại/gia hạn" in normalized:
            return "Hình thức đề nghị", ["Cấp", "Cấp lại", "Gia hạn"]
        if "tên cá nhân" in normalized or "tổ chức/doanh nghiệp" in normalized:
            return "Tên cá nhân, tổ chức/doanh nghiệp", []
        return self._normal_label(definition or f"Thông tin tham chiếu {reference}"), []

    def _neighboring_table_cell_label(
        self, block: DocumentBlock, blocks: list[DocumentBlock]
    ) -> str | None:
        match = re.match(r"^(.*?/r:\d+)/c:(\d+)/p:\d+$", block.id)
        if not match or int(match.group(2)) == 0:
            return None
        row_path, column = match.group(1), int(match.group(2))
        previous = [
            item.text.strip()
            for item in blocks
            if item.id.startswith(f"{row_path}/c:{column - 1}/p:") and item.text.strip()
        ]
        if not previous:
            return None
        return self._normal_label(" ".join(previous).rstrip(":："))

    def _detect_empty_cells(
        self,
        blocks: list[DocumentBlock],
        candidates: list[FieldCandidate],
        by_label: dict[str, FieldCandidate],
        warnings: list[AnalysisWarning],
    ) -> None:
        handled_ids = self._detect_repeating_table_fields(blocks, candidates)
        cells = [block for block in blocks if block.kind == "table_cell"]
        # Spacing paragraphs in a cell that already has text are layout, not blanks.
        occupied = {self._cell_path(cell.id) for cell in cells if cell.text.strip()}
        visited: set[str] = set()
        for index, cell in enumerate(cells):
            if cell.id in handled_ids:
                continue
            cell_path = self._cell_path(cell.id)
            if cell_path in occupied or cell_path in visited:
                continue
            visited.add(cell_path)
            if any(
                occurrence.block_id == cell.id
                for field in candidates
                for occurrence in field.occurrences
            ):
                continue
            prior = cells[index - 1] if index else None
            if prior is not None and MARKER_RE.search(prior.text):
                # A marker cell followed by a layout spacer is already occupied.
                continue
            prior_row, prior_col = (
                self._table_cell_coordinates(prior.id) if prior else (None, None)
            )
            cell_row, cell_col = self._table_cell_coordinates(cell.id)
            label = (
                self._normal_label(prior.text)
                if prior
                and prior.parent_table == cell.parent_table
                and (
                    (prior_row is not None and prior_row == cell_row)
                    or (prior_col is not None and prior_col == cell_col)
                )
                and prior.text.strip()
                else None
            )
            if label is None or self._is_non_field_table_label(label):
                warnings.append(
                    AnalysisWarning(
                        code="empty_cell_without_label",
                        message=(
                            "An empty table cell needs creator review because no "
                            "adjacent label was found."
                        ),
                        block_id=cell.id,
                    )
                )
                continue
            candidate = self._new_candidate(
                cell, 0, 0, label, DetectionMethod.EMPTY_TABLE_CELL, 0.56
            )
            if re.search(r"(?:CMND|CCCD|định danh cá nhân)", label, flags=re.IGNORECASE):
                row_prefix, cell_index = self._table_cell_coordinates(cell.id)
                if row_prefix is not None and cell_index is not None:
                    following = []
                    for possible in cells:
                        possible_row, possible_index = self._table_cell_coordinates(possible.id)
                        if (
                            possible_row == row_prefix
                            and possible_index is not None
                            and possible_index >= cell_index
                            and not possible.text.strip()
                        ):
                            following.append((possible_index, possible))
                    following.sort(key=lambda item: item[0])
                    contiguous = 0
                    for expected, (actual, member) in enumerate(following, start=cell_index):
                        if actual != expected:
                            break
                        contiguous += 1
                        handled_ids.add(member.id)
                    if contiguous >= 6:
                        candidate.rules.max_length = contiguous
                        candidate.evidence.append(
                            f"Detected {contiguous} adjacent empty digit cells in the source table."
                        )
            self._merge_or_append(candidates, by_label, candidate, allow_merge=False)

    def _table_cell_coordinates(self, block_id: str) -> tuple[str | None, int | None]:
        match = re.match(r"^(.*?/tbl:\d+/r:\d+)/c:(\d+)/p:\d+$", block_id)
        return (match.group(1), int(match.group(2))) if match else (None, None)

    def _detect_repeating_table_fields(
        self, blocks: list[DocumentBlock], candidates: list[FieldCandidate]
    ) -> set[str]:
        """Map blank rows under a multi-column header to their column labels."""
        tables: dict[str, dict[tuple[int, int], list[DocumentBlock]]] = defaultdict(
            lambda: defaultdict(list)
        )
        for block in blocks:
            if block.kind != "table_cell" or not block.parent_table:
                continue
            match = re.match(r"^.*?/r:(\d+)/c:(\d+)/p:\d+$", block.id)
            if match:
                tables[block.parent_table][(int(match.group(1)), int(match.group(2)))].append(block)

        handled: set[str] = set()
        for table in tables.values():
            header_cells = {
                column: " ".join(part.text.strip() for part in parts if part.text.strip()).strip()
                for (row, column), parts in table.items()
                if row == 0
            }
            header_count = sum(bool(label) for label in header_cells.values())
            if header_count < 2:
                continue
            rows_below: dict[int, list[DocumentBlock]] = defaultdict(list)
            for (row, _column), parts in table.items():
                if row > 0:
                    rows_below[row].extend(parts)
            has_blank_row = any(
                not any(part.text.strip() for part in row_parts)
                for row_parts in rows_below.values()
            )
            if header_count < 4 and not has_blank_row:
                continue
            is_member_table = header_count >= 4 or any(
                re.search(r"thành viên|họ\s+(?:và\s+)?tên", label, flags=re.IGNORECASE)
                for label in header_cells.values()
            )
            row_prefix = "Thành viên" if is_member_table else "Dòng"
            for (row, column), parts in sorted(table.items()):
                if row == 0:
                    continue
                if any(part.text.strip() for part in parts):
                    continue
                header = header_cells.get(column, "")
                if not header:
                    continue
                if re.fullmatch(
                    r"(?:TT|STT|Số thứ tự|Thứ tự)", header.strip(), flags=re.IGNORECASE
                ):
                    handled.update(part.id for part in parts)
                    continue
                label = self._normal_label(f"{row_prefix} {row}: {header}")
                candidate = self._new_candidate(
                    parts[0], 0, 0, label, DetectionMethod.EMPTY_TABLE_CELL, 0.78
                )
                candidate.evidence.append(
                    f"Mapped to the '{header}' column header in a repeated table row."
                )
                candidates.append(candidate)
                handled.update(part.id for part in parts)
        return handled

    def _detect_signature_fields(
        self, blocks: list[DocumentBlock], candidates: list[FieldCandidate]
    ) -> None:
        cells: dict[str, list[DocumentBlock]] = defaultdict(list)
        for block in blocks:
            if block.kind != "table_cell":
                continue
            cell_path = re.sub(r"/p:\d+$", "", block.id)
            cells[cell_path].append(block)
        existing = {occurrence.block_id for field in candidates for occurrence in field.occurrences}
        for cell_blocks in cells.values():
            cell_blocks.sort(key=lambda block: int(block.id.rsplit(":", 1)[-1]))
            text_blocks = [block for block in cell_blocks if block.text.strip()]
            if not text_blocks:
                continue
            heading = " ".join(block.text.strip() for block in text_blocks)
            if not re.search(r"ý kiến|người kê khai", heading, flags=re.IGNORECASE):
                continue
            blank = next(
                (
                    block
                    for block in cell_blocks
                    if not block.text.strip() and block.id not in existing
                ),
                None,
            )
            if blank is None:
                continue
            heading_match = re.search(
                r"(?:Ý KIẾN[^\(\n]*|NGƯỜI KÊ KHAI)", heading, flags=re.IGNORECASE
            )
            label = (
                self._normal_label(heading_match.group(0)) if heading_match else "Chữ ký và ý kiến"
            )
            label = re.sub(r"\s*\(\d+\)\s*$", "", label).strip()
            if "người kê khai" in label.casefold():
                label = "Chữ ký và họ tên người kê khai"
            candidate = self._new_candidate(
                blank, 0, 0, label, DetectionMethod.EMPTY_TABLE_CELL, 0.72
            )
            candidate.evidence.append(
                "Detected an empty entry area below a signatory or opinion heading."
            )
            candidates.append(candidate)
            existing.add(blank.id)

    def _is_non_field_table_label(self, label: str) -> bool:
        normalized = label.strip().casefold()
        if normalized.startswith(("(", "ký,", "độc lập - tự do - hạnh phúc")):
            return True
        if normalized in {"quốc hiệu", "tiêu ngữ", "cộng hòa xã hội chủ nghĩa việt nam"}:
            return True
        return False

    def _blank_spans(self, text: str) -> list[tuple[int, int, DetectionMethod]]:
        spans = [
            (match.start(), match.end(), DetectionMethod.UNDERSCORE)
            for match in UNDERSCORE_RE.finditer(text)
        ]
        spans.extend(
            (match.start(), self._trimmed_end(match), DetectionMethod.DOTTED_LINE)
            for match in DOTTED_RE.finditer(text)
        )
        spans.sort()
        merged: list[tuple[int, int, DetectionMethod]] = []
        for start, end, method in spans:
            if merged:
                prior_start, prior_end, prior_method = merged[-1]
                between = text[prior_end:start]
                if start <= prior_end or (
                    len(between) <= 3 and re.fullmatch(r"[\s/.,:]*", between)
                ):
                    merged[-1] = (
                        prior_start,
                        end,
                        prior_method if prior_method == method else DetectionMethod.DOTTED_LINE,
                    )
                    continue
            merged.append((start, end, method))
        return merged

    def _trimmed_end(self, match: re.Match[str]) -> int:
        """A blank ends at its last placeholder character, not in the following space."""
        return match.start() + len(match.group(0).rstrip())

    def _checkbox_label(self, text: str, position: int) -> str | None:
        first_checkbox = CHECKBOX_RE.search(text)
        if first_checkbox:
            question = text[: first_checkbox.start()].rstrip()
            colon = max(question.rfind(":"), question.rfind("："))
            if colon >= 0:
                question = question[:colon].split("\t")[-1].strip()
                question = re.sub(r"^\s*\d+\.\s*", "", question)
                if question:
                    return self._normal_label(question)
        checkbox = CHECKBOX_RE.search(text[position:])
        marker = checkbox.group(0) if checkbox else "☐"
        before = text[:position]
        prior_checkbox = list(CHECKBOX_RE.finditer(before))
        left_chunk = before[prior_checkbox[-1].end() :] if prior_checkbox else before
        after_position = position + len(marker)
        right_chunk = CHECKBOX_RE.split(text[after_position:], maxsplit=1)[0]
        left_chunk = left_chunk.rsplit("\t", 1)[-1]
        if ":" in left_chunk or "：" in left_chunk:
            left_chunk = re.split(r"[:：]", left_chunk)[-1]
        left = re.sub(r"\s+", " ", left_chunk).strip(" \t:：,;.-")
        right = re.sub(r"\s+", " ", right_chunk).strip(" \t:：,;.-")
        left_gap = len(left_chunk) - len(left_chunk.rstrip())
        right_gap = len(right_chunk) - len(right_chunk.lstrip())
        if left and (not right or left_gap < right_gap):
            option = left
        elif right:
            option = right
        else:
            return self._label_before_blank(text, position)
        option = re.sub(r"^\s*\d+\.\s*", "", option)
        # Adjacent option runs can contain old labels; keep the nearest short choice.
        words = option.split()
        if len(words) > 5:
            option = " ".join(words[-5:])
        return self._normal_label(option) if option else None

    def _checkbox_group_candidate(
        self, block: DocumentBlock, matches: list[re.Match[str]]
    ) -> FieldCandidate | None:
        if len(matches) < 2:
            return None
        first = matches[0]
        prefix = block.text[: first.start()].strip()
        colon = max(prefix.rfind(":"), prefix.rfind("："))
        if colon >= 0:
            prefix = prefix[:colon].strip()
        prefix = re.sub(r"^\s*\d+[.)]\s*", "", prefix)
        if not any(character.isalnum() for character in prefix):
            return None
        options: list[str] = []
        for index, current in enumerate(matches):
            end = matches[index + 1].start() if index + 1 < len(matches) else len(block.text)
            option = re.sub(r"\s+", " ", block.text[current.end() : end]).strip(
                " \t:：,;.-"
            )
            if not option or len(option) > 80 or "\n" in option:
                return None
            options.append(option)
        if len({option.casefold() for option in options}) != len(options):
            return None
        candidate = self._new_candidate(
            block,
            first.start(),
            matches[-1].end(),
            self._normal_label(prefix),
            DetectionMethod.CHECKBOX,
            0.9,
        )
        candidate.occurrences = [
            self._location(block, match.start(), match.end()) for match in matches
        ]
        candidate.type = FieldType.CHOICE
        candidate.options = [
            ChoiceOption(
                value=re.sub(r"[^\w]+", "_", option.casefold(), flags=re.UNICODE).strip("_")
                or f"option_{index + 1}",
                label=option,
            )
            for index, option in enumerate(options)
        ]
        candidate.evidence.append(
            f"Grouped {len(options)} adjacent checkboxes as one single-choice field."
        )
        return candidate

    def _marker_warnings(self, block: DocumentBlock) -> list[AnalysisWarning]:
        text = block.text
        warnings: list[AnalysisWarning] = []
        if re.search(r"\{\{\s*\}\}", text):
            warnings.append(
                AnalysisWarning(
                    code="malformed_marker",
                    message="An empty {{}} marker was ignored.",
                    block_id=block.id,
                )
            )
        if re.search(r"\{\{\{|\}\}\}", text):
            warnings.append(
                AnalysisWarning(
                    code="malformed_marker",
                    message="A marker with unmatched braces was ignored.",
                    block_id=block.id,
                )
            )
        if re.search(r"\{\{[^{}\n]*$", text):
            warnings.append(
                AnalysisWarning(
                    code="malformed_marker",
                    message="An unclosed marker was ignored.",
                    block_id=block.id,
                )
            )
        return warnings

    def _date_spans(self, text: str) -> list[tuple[int, int, str]]:
        """Group only "<day> tháng <month> năm <year>"; never other words between blanks."""
        groups: list[tuple[int, int, str]] = []
        for match in DATE_CHAIN_RE.finditer(text):
            start = match.start()
            label_match = re.search(
                r"([^;\t\n]*?(?:ngày|date)[^;\t\n]*?)\s*[:：]?\s*$",
                text[max(0, start - 60) : start],
                flags=re.IGNORECASE,
            )
            raw = re.sub(r"^[\s.…·_,\d]+", "", label_match.group(1)) if label_match else ""
            # A bare "ngày", or a prefix that is really a sentence, makes a poor label.
            fixed_year = match.group("fixed_year")
            generic = (
                raw.strip().casefold() in {"", "ngày", "date"}
                or len(raw) > 40
                or bool(re.search(DATE_BLANK, raw))
                or "[" in raw
                or "]" in raw
            )
            if fixed_year and raw.casefold().rstrip().endswith("ngày"):
                label = "Ngày ban hành"
            else:
                label = "Ngày, tháng, năm" if generic else self._normal_label(raw)
            groups.append((start, match.end(), label))
        return groups

    def _overlaps(self, start: int, end: int, spans: list[tuple[int, int]]) -> bool:
        return any(start < other_end and end > other_start for other_start, other_end in spans)

    def _cell_path(self, block_id: str) -> str:
        return re.sub(r"/p:\d+$", "", block_id)

    def _is_prefilled(self, after_tab: str) -> bool:
        """True when ordinary text, not another label or blank, follows a tab."""
        segment = after_tab.split("\t", 1)[0].strip()
        return bool(segment) and not (
            re.match(r"[.…·_]|\d+\.", segment) or ":" in segment or "：" in segment
        )

    def _bracket_spans(self, text: str) -> list[tuple[int, int]]:
        """Outermost balanced [...] ranges; unmatched brackets are ignored."""
        opened: list[int] = []
        pairs: list[tuple[int, int]] = []
        for index, character in enumerate(text):
            if character == "[":
                opened.append(index)
            elif character == "]" and opened:
                pairs.append((opened.pop(), index + 1))
        outermost: list[tuple[int, int]] = []
        for start, end in sorted(pairs):
            if not outermost or start >= outermost[-1][1]:
                outermost.append((start, end))
        return outermost

    def _bracket_candidate(
        self,
        block: DocumentBlock,
        start: int,
        end: int,
        seen_labels: dict[str, int],
    ) -> FieldCandidate | None:
        inner = block.text[start + 1 : end - 1].strip()
        has_words = any(character.isalpha() for character in inner)
        blank_only = not inner or bool(re.fullmatch(r"[\s.…·_.-]+", inner))
        # "[1]" is a citation; "[...]" is an unnamed blank.
        if len(inner) > MAX_BRACKET_CHARS or not (has_words or blank_only):
            return None
        hint = inner.rstrip(" .…")
        if has_words:
            head = re.split(r"\s+[–—-]\s+ví dụ\b|:\s", hint, flags=re.IGNORECASE)[0]
            label = self._normal_label(head.rstrip(" .…/"))
        else:
            label = self._label_before_blank(block.text, start) or "Nội dung"
        if len(label) > MAX_BRACKET_LABEL:
            label = label[: MAX_BRACKET_LABEL - 1].rsplit(" ", 1)[0] + "…"
        seen_labels[label.casefold()] += 1
        occurrence_number = seen_labels[label.casefold()]
        distinct = label if occurrence_number == 1 else f"{label} ({occurrence_number})"
        candidate = self._new_candidate(
            block, start, end, distinct, DetectionMethod.BRACKET, 0.8
        )
        lowered = hint.casefold()
        if lowered.startswith("ngày"):
            candidate.type = FieldType.DATE
        elif any(term in lowered for term in LONG_BRACKET_HINTS):
            candidate.type = FieldType.LONG_TEXT
        else:
            candidate.type = FieldType.SHORT_TEXT
        candidate.options = []
        if has_words and hint != label:
            candidate.instructions.append(Instruction(text=inner))
        return candidate

    def _propose_comment_only_fields(
        self,
        blocks: list[DocumentBlock],
        comment_by_block: dict[str, list[tuple[CommentAnchor, str]]],
        candidates: list[FieldCandidate],
        by_label: dict[str, FieldCandidate],
    ) -> None:
        fields_by_block = {
            occ.block_id for candidate in candidates for occ in candidate.occurrences
        }
        blocks_by_id = {block.id: block for block in blocks}
        for block_id, entries in comment_by_block.items():
            if block_id in fields_by_block:
                continue
            block = blocks_by_id[block_id]
            for anchor, comment in entries:
                anchor_text = block.text[anchor.start : anchor.end].strip()
                if not anchor_text:
                    continue
                candidate = self._new_candidate(
                    block,
                    anchor.start,
                    anchor.end,
                    self._normal_label(anchor_text),
                    DetectionMethod.COMMENT,
                    0.44,
                )
                candidate.instructions.append(
                    Instruction(
                        text=comment, source=self._location(block, anchor.start, anchor.end)
                    )
                )
                candidate.evidence.append(
                    "A Word comment is attached to this text; confirm it is a filling instruction."
                )
                self._merge_or_append(candidates, by_label, candidate, allow_merge=False)

    def _new_candidate(
        self,
        block: DocumentBlock,
        start: int,
        end: int,
        label: str,
        method: DetectionMethod,
        confidence: float,
    ) -> FieldCandidate:
        field_type = self._infer_type(label)
        options = []
        if field_type is FieldType.CHOICE:
            pairs = (
                (("yes", "Có"), ("no", "Không"))
                if re.search(r"có\s*/\s*không", label, flags=re.IGNORECASE)
                else (("male", "Nam"), ("female", "Nữ"))
            )
            options = [
                ChoiceOption(value=value, label=option_label) for value, option_label in pairs
            ]
        rules = (
            FieldRules(currency=self._infer_currency(label, block.text[end : end + 24]))
            if field_type is FieldType.MONEY
            else FieldRules()
        )
        return FieldCandidate(
            id=str(uuid4()),
            label=label,
            type=field_type,
            occurrences=[self._location(block, start, end)],
            methods=[method],
            confidence=confidence,
            evidence=[f"Detected from {method.value.replace('_', ' ')}."],
            options=options,
            rules=rules,
        )

    def _location(self, block: DocumentBlock, start: int, end: int) -> SourceLocation:
        return SourceLocation(
            block_id=block.id,
            start=start,
            end=end,
            path=block.path,
            excerpt=block.text[max(0, start - 30) : min(len(block.text), end + 30)],
        )

    def _attach_comments(
        self, candidate: FieldCandidate, comments: Iterable[tuple[CommentAnchor, str]]
    ) -> None:
        occurrence = candidate.occurrences[0]
        for anchor, text in comments:
            if anchor.end >= occurrence.start and anchor.start <= occurrence.end:
                candidate.instructions.append(
                    Instruction(
                        text=text,
                        source=SourceLocation(
                            block_id=anchor.block_id,
                            start=anchor.start,
                            end=anchor.end,
                            path=occurrence.path,
                            excerpt=occurrence.excerpt,
                        ),
                    )
                )

    def _merge_or_append(
        self,
        candidates: list[FieldCandidate],
        by_label: dict[str, FieldCandidate],
        candidate: FieldCandidate,
        *,
        allow_merge: bool,
    ) -> None:
        normalized = candidate.label.casefold()
        existing = by_label.get(normalized)
        if allow_merge and existing and existing.type == candidate.type:
            existing.occurrences.extend(candidate.occurrences)
            existing.methods = list(dict.fromkeys([*existing.methods, *candidate.methods]))
            existing.instructions.extend(candidate.instructions)
            existing.confidence = max(existing.confidence, candidate.confidence)
            return
        candidates.append(candidate)
        if allow_merge:
            by_label[normalized] = candidate

    def _normal_label(self, raw: str) -> str:
        cleaned = re.sub(r"^\s*[-+•–—]\s+", "", raw)
        label = re.sub(r"\s+", " ", cleaned.strip().strip(":.-_")).strip()
        label = re.sub(r"\s*[\(\[]\s*$", "", label).strip()
        if label.startswith("(") and ")" not in label:
            label = label[1:].strip()
        return label[:255] or "Untitled field"

    def _label_before_blank(self, text: str, start: int) -> str | None:
        label, _ = self._extract_label_and_hint(text, start)
        return label

    def _extract_label_and_hint(self, text: str, start: int) -> tuple[str | None, str | None]:
        unit = re.match(r"…+\s?(giờ|phút)(?!\w)", text[start:])
        if unit:
            return self._normal_label(unit.group(1).capitalize()), None
        prefix = text[:start].rstrip()
        prefix = prefix.rstrip("\t ")
        prefix = re.sub(r"[:：\-–]\s*$", "", prefix)
        if not prefix:
            return None, None
        # A blank is a boundary: only the nearest label segment belongs to it.
        tail = re.split(r"[\n;\t]", prefix)[-1].strip()
        tail = re.sub(r"(?:[.…·]\s*){2,}$", "", tail).strip()
        previous_blanks = sorted(
            [*LABEL_BOUNDARY_RE.finditer(tail), *UNDERSCORE_RE.finditer(tail)],
            key=lambda m: m.end(),
        )
        if previous_blanks:
            tail = tail[previous_blanks[-1].end() :].lstrip(" ,/(").strip()
            tail = re.sub(r"^(?:giờ|phút)\b[\s,]*(?=\S)", "", tail)
        hint: str | None = None
        if ":" in tail or "：" in tail:
            colon_pos = max(tail.rfind(":"), tail.rfind("："))
            before_colon = tail[:colon_pos]
            after_colon = tail[colon_pos + 1 :]
            if re.fullmatch(r"\s*\([^()]+\)\s*", after_colon) and before_colon.strip():
                hint = after_colon.strip()[1:-1].strip() or None
                tail = before_colon.strip()
        if ":" in tail or "：" in tail:
            colon_pos = max(tail.rfind(":"), tail.rfind("："))
            tail = tail[colon_pos + 1 :].strip() or tail[:colon_pos].strip()
        # When numbered fields share a paragraph, keep the nearest numbered label.
        numbered = list(
            re.finditer(r"(?:^|\s)(\d{1,2})\.\s+([^:;\t]+?)(?=\s+\d{1,2}\.\s+|$)", tail)
        )
        if numbered:
            tail = f"{numbered[-1].group(1)}. {numbered[-1].group(2).strip()}"
        if not any(character.isalnum() for character in tail):
            return None, None
        if len(tail) > 120:
            return None, None
        return self._normal_label(tail), hint

    def _apply_parenthetical_hint(self, candidate: FieldCandidate, hint: str | None) -> None:
        if not hint:
            return
        candidate.instructions.append(Instruction(text=hint))
        options = self._choice_options_from_hint(hint)
        if options:
            candidate.type = FieldType.CHOICE
            candidate.options = options

    def _choice_options_from_hint(self, hint: str) -> list[ChoiceOption]:
        lowered = hint.casefold()
        disqualifiers = ("?", "…", "...", "ví dụ", "vd:", "ghi rõ", "ghi cụ thể")
        if any(token in lowered for token in disqualifiers):
            return []
        if not re.search(r"\b(?:hoặc|hay)\b", lowered):
            return []
        parts = [
            re.sub(r"\s+", " ", part).strip(" .,:;-")
            for part in re.split(r"\s*(?:,|;|\bhoặc\b|\bhay\b)\s*", hint, flags=re.IGNORECASE)
        ]
        parts = [part for part in parts if part]
        if not (2 <= len(parts) <= 6):
            return []
        if any(len(part) > 45 or len(part.split()) > 8 for part in parts):
            return []
        return [
            ChoiceOption(value=re.sub(r"\s+", "_", part.casefold()), label=part)
            for part in parts
        ]

    def _detect_short_structured_blanks(
        self,
        block: DocumentBlock,
        claimed: list[tuple[int, int]],
        dated: list[tuple[int, int]],
        candidates: list[FieldCandidate],
        comment_by_block: dict[str, list[tuple[CommentAnchor, str]]],
    ) -> None:
        existing_spans = [
            (occ.start, occ.end)
            for field in candidates
            for occ in field.occurrences
            if occ.block_id == block.id
        ]
        occupied = [*claimed, *dated, *existing_spans]

        for match in YEAR_RANGE_BLANK_RE.finditer(block.text):
            start, end = match.start(), match.end()
            if self._overlaps(start, end, occupied):
                continue
            label, hint = self._extract_label_and_hint(block.text, start)
            if label is None:
                continue
            candidate = self._new_candidate(
                block, start, end, label, DetectionMethod.DOTTED_LINE, 0.72
            )
            candidate.type = FieldType.SHORT_TEXT
            candidate.options = []
            candidate.evidence.append("Detected a year/term range placeholder.")
            self._apply_parenthetical_hint(candidate, hint)
            self._attach_comments(candidate, comment_by_block.get(block.id, []))
            candidates.append(candidate)
            occupied.append((start, end))

        for match in RATIO_BLANK_RE.finditer(block.text):
            start, end = match.start(), match.end()
            if self._overlaps(start, end, occupied):
                continue
            if not block.text[:start].rstrip().endswith((":", "：")):
                continue
            label, hint = self._extract_label_and_hint(block.text, start)
            if label is None:
                continue
            candidate = self._new_candidate(
                block, start, end, label, DetectionMethod.DOTTED_LINE, 0.68
            )
            candidate.type = FieldType.SHORT_TEXT
            candidate.options = []
            candidate.evidence.append("Detected a ratio placeholder (…/…).")
            self._apply_parenthetical_hint(candidate, hint)
            self._attach_comments(candidate, comment_by_block.get(block.id, []))
            candidates.append(candidate)
            occupied.append((start, end))

    def _heading_label_and_hint(self, block: DocumentBlock) -> tuple[str | None, str | None]:
        text = block.text.strip()
        if not text or ENDS_WITH_BLANK_RE.search(text):
            return None, None
        if text.endswith((":", "：")):
            raw = text[:-1].strip()
            hint: str | None = None
            paren_match = TRAILING_PAREN_RE.match(raw)
            if paren_match and paren_match.group(1).rstrip().endswith((":", "：")):
                raw = paren_match.group(1).rstrip()[:-1].strip()
                hint = paren_match.group(2).strip() or None
            if not any(ch.isalnum() for ch in raw) or len(raw) > 160:
                return None, None
            return self._normal_label(raw), hint
        paren_match = TRAILING_PAREN_RE.match(text)
        if paren_match and paren_match.group(1).rstrip().endswith((":", "：")):
            raw = paren_match.group(1).rstrip()[:-1].strip()
            hint = paren_match.group(2).strip() or None
            if not any(ch.isalnum() for ch in raw) or len(raw) > 160:
                return None, None
            return self._normal_label(raw), hint
        return None, None

    def _detect_below_heading_blanks(
        self,
        blocks: list[DocumentBlock],
        candidates: list[FieldCandidate],
        warnings: list[AnalysisWarning],
        comment_by_block: dict[str, list[tuple[CommentAnchor, str]]],
    ) -> None:
        containers: dict[str, list[DocumentBlock]] = defaultdict(list)
        for block in blocks:
            container_path = re.sub(r"/p:\d+$", "", block.id)
            containers[container_path].append(block)

        blocks_with_candidates = {
            occ.block_id for field in candidates for occ in field.occurrences
        }
        resolved_warning_blocks: set[str] = set()

        for container_blocks in containers.values():
            index = 0
            while index < len(container_blocks):
                block = container_blocks[index]
                if block.id in blocks_with_candidates:
                    index += 1
                    continue

                if BULLETED_DOTTED_LINE_RE.match(block.text):
                    run_end = index + 1
                    while (
                        run_end < len(container_blocks)
                        and container_blocks[run_end].id not in blocks_with_candidates
                        and BULLETED_DOTTED_LINE_RE.match(container_blocks[run_end].text)
                    ):
                        run_end += 1
                    if index > 0:
                        heading = container_blocks[index - 1]
                        label, hint = (
                            (None, None)
                            if heading.id in blocks_with_candidates
                            else self._heading_label_and_hint(heading)
                        )
                        if label:
                            run_blocks = container_blocks[index:run_end]
                            first = run_blocks[0]
                            bullet_match = BULLETED_DOTTED_LINE_RE.match(first.text)
                            if bullet_match is not None:
                                start = bullet_match.start(1)
                                end = bullet_match.start(2) + len(bullet_match.group(2).rstrip())
                                candidate = self._new_candidate(
                                    first,
                                    start,
                                    end,
                                    label,
                                    DetectionMethod.DOTTED_LINE,
                                    0.68,
                                )
                                candidate.type = FieldType.LONG_TEXT
                                candidate.options = []
                                if hint:
                                    candidate.instructions.append(Instruction(text=hint))
                                if len(run_blocks) > 1:
                                    candidate.evidence.append(
                                        f"Detected {len(run_blocks)} bulleted answer lines "
                                        f"under heading '{label}'."
                                    )
                                else:
                                    candidate.evidence.append(
                                        f"Detected bulleted answer line under heading '{label}'."
                                    )
                                self._attach_comments(
                                    candidate, comment_by_block.get(first.id, [])
                                )
                                candidates.append(candidate)
                                blocks_with_candidates.add(first.id)
                                resolved_warning_blocks.update(item.id for item in run_blocks)
                    index = run_end
                    continue

                if PURE_DOTTED_LINE_RE.match(block.text):
                    run_end = index + 1
                    while (
                        run_end < len(container_blocks)
                        and container_blocks[run_end].id not in blocks_with_candidates
                        and PURE_DOTTED_LINE_RE.match(container_blocks[run_end].text)
                    ):
                        run_end += 1
                    run_blocks = container_blocks[index:run_end]
                    first = run_blocks[0]
                    dots_match = DOTTED_RE.search(first.text)
                    if dots_match is None:
                        index = run_end
                        continue
                    dots_start, dots_end = dots_match.start(), self._trimmed_end(dots_match)

                    heading_label: str | None = None
                    heading_hint: str | None = None
                    if index > 0:
                        heading = container_blocks[index - 1]
                        if heading.id not in blocks_with_candidates:
                            heading_label, heading_hint = self._heading_label_and_hint(heading)

                    if heading_label:
                        candidate = self._new_candidate(
                            first,
                            dots_start,
                            dots_end,
                            heading_label,
                            DetectionMethod.DOTTED_LINE,
                            0.68,
                        )
                        if len(run_blocks) > 1 or (dots_end - dots_start) >= 60:
                            candidate.type = FieldType.LONG_TEXT
                            candidate.options = []
                            if heading_hint:
                                candidate.instructions.append(Instruction(text=heading_hint))
                        else:
                            self._apply_parenthetical_hint(candidate, heading_hint)
                        if len(run_blocks) > 1:
                            candidate.evidence.append(
                                f"Detected {len(run_blocks)} consecutive dotted answer lines "
                                f"under heading '{heading_label}'."
                            )
                        else:
                            candidate.evidence.append(
                                f"Detected dotted answer line under heading '{heading_label}'."
                            )
                        self._attach_comments(candidate, comment_by_block.get(first.id, []))
                        candidates.append(candidate)
                        blocks_with_candidates.add(first.id)
                        resolved_warning_blocks.update(item.id for item in run_blocks)
                    elif first.kind == "table_cell" and len(run_blocks) == 1:
                        sig_heading = next(
                            (
                                prev
                                for prev in reversed(container_blocks[:index])
                                if prev.text.strip() and not prev.text.strip().startswith("(")
                            ),
                            None,
                        )
                        next_block = (
                            container_blocks[run_end] if run_end < len(container_blocks) else None
                        )
                        has_sig_heading = sig_heading is not None and bool(
                            SIGNATORY_HEADING_RE.search(sig_heading.text)
                        )
                        has_sig_hint = next_block is not None and bool(
                            SIGNATORY_HINT_RE.match(next_block.text)
                        )
                        if has_sig_heading or has_sig_hint:
                            sig_label = (
                                self._normal_label(sig_heading.text)
                                if sig_heading is not None
                                else "Người ký"
                            )
                            candidate = self._new_candidate(
                                first,
                                dots_start,
                                dots_end,
                                sig_label,
                                DetectionMethod.DOTTED_LINE,
                                0.64,
                            )
                            candidate.type = FieldType.SHORT_TEXT
                            candidate.options = []
                            if has_sig_hint and next_block is not None:
                                sig_hint = next_block.text.strip().strip("()").strip()
                                if sig_hint:
                                    candidate.instructions.append(Instruction(text=sig_hint))
                            candidate.evidence.append(
                                "Detected dotted signatory line inside a signature block."
                            )
                            self._attach_comments(candidate, comment_by_block.get(first.id, []))
                            candidates.append(candidate)
                            blocks_with_candidates.add(first.id)
                            resolved_warning_blocks.add(first.id)

                    index = run_end
                    continue

                index += 1

        if resolved_warning_blocks:
            warnings[:] = [
                warning
                for warning in warnings
                if not (
                    warning.code == "ambiguous_blank"
                    and warning.block_id in resolved_warning_blocks
                )
            ]

        block_order = {block.id: pos for pos, block in enumerate(blocks)}
        candidates.sort(
            key=lambda field: (
                block_order.get(field.occurrences[0].block_id, len(blocks))
                if field.occurrences
                else len(blocks),
                field.occurrences[0].start if field.occurrences else 0,
            )
        )

    def _is_heading_placeholder(self, text: str, start: int, end: int, label: str) -> bool:
        """Skip a blank embedded in an all-caps heading with a parenthetical note."""
        suffix = text[end:]
        return label.isupper() and bool(re.match(r"\s*\.?\s*\(\d+\)\s*[A-ZÀ-ỸĐ\s]+", suffix))

    def _is_reference_dots(self, text: str, start: int, end: int) -> bool:
        left = text[:start].rstrip()
        right = text[end:].lstrip()
        # Count what is printed: one ellipsis character is three dots.
        short_dots = len(text[start:end].replace("…", "...")) <= 8
        numeric_reference = bool(re.match(r"\d+\s*\.", right) or re.search(r"\.\s*\d+$", left))
        return short_dots and numeric_reference

    def _partial_date_slot_label(self, text: str, start: int, end: int) -> str | None:
        prefix = text[:start]
        suffix = text[end:]
        if re.search(r"\bngày\s*$", prefix, flags=re.IGNORECASE) and re.match(
            r"^\s*tháng\b", suffix, flags=re.IGNORECASE
        ):
            return "Ngày"
        if re.search(r"\btháng\s*$", prefix, flags=re.IGNORECASE) and re.match(
            r"^\s*năm\b", suffix, flags=re.IGNORECASE
        ):
            return "Tháng"
        return None

    def _infer_type(self, label: str) -> FieldType:
        lower = label.casefold()
        if re.search(r"giới tính|có\s*/\s*không", lower):
            return FieldType.CHOICE
        if any(term in lower for term in DATE_TERMS):
            return FieldType.DATE
        if any(term in lower for term in MONEY_TERMS) or re.search(r"\b(?:usd|eur)\b|[$€]", lower):
            return FieldType.MONEY
        if any(term in lower for term in LONG_TERMS):
            return FieldType.LONG_TEXT
        if any(term in lower for term in NUMBER_TERMS):
            return FieldType.NUMBER
        return FieldType.SHORT_TEXT

    @staticmethod
    def _infer_currency(label: str, trailing: str) -> str:
        context = f"{label} {trailing}"
        if re.search(r"\busd\b|\$", context, flags=re.IGNORECASE):
            return "USD"
        if re.search(r"\beur\b|€", context, flags=re.IGNORECASE):
            return "EUR"
        return "VND"
