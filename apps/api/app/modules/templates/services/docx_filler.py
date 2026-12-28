from __future__ import annotations

import re
from collections import defaultdict
from copy import deepcopy
from datetime import date
from decimal import Decimal, InvalidOperation
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from lxml import etree

from app.modules.drafts.rich_text import (
    RichTextDocument,
    RichTextError,
    RichTextRun,
    rich_text_to_plain_text,
    rich_text_to_word_runs,
    validate_rich_text,
)
from app.modules.templates.preset_renderer import _estimate_text_width_pt
from app.modules.templates.schemas import (
    CandidateStatus,
    DetectionMethod,
    FieldCandidate,
    FieldType,
    FillRequest,
    FormGeneration,
)
from app.modules.templates.services.docx_analyzer import NS, W
from app.shared.docx_zip import read_safe_docx_parts

LINE_MODE_BOOKMARKS = {"docfill_each": "each", "docfill_label": "label", "docfill_drop": "drop"}
RULE_BOOKMARK_RE = re.compile(
    r"^docfill_rule_\d+_w(\d+)_s([0-9.]+)_b([01])_u([01])_r(\d+)$"
)
BULLET_NORM_PREFIXES = ("• ", "– ", "— ", "· ", "* ")
IND_SUCCESSORS = {
    f"{{{W}}}{tag}"
    for tag in (
        "contextualSpacing",
        "mirrorIndents",
        "suppressOverlap",
        "jc",
        "textDirection",
        "textAlignment",
        "textboxTightWrap",
        "outlineLvl",
        "divId",
        "cnfStyle",
        "rPr",
        "sectPr",
        "pPrChange",
    )
}
SAFE_XML_PARSER = etree.XMLParser(resolve_entities=False, no_network=True)
ISO_DATE_RE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
PURE_DOTTED_PARAGRAPH_RE = re.compile(r"[\s.…·]{8,}")
BULLETED_DOTTED_PARAGRAPH_RE = re.compile(r"^(\s*)([-+•–—])(\s*)(?:[.…·]\s*){3,}\s*$")
EXISTING_ITEM_PREFIX_RE = re.compile(r"^(?:[-+•–—]\s|\d+[.)]\s)")
LIST_LINE_RE = re.compile(r"^(?:•\s|\d+\.\s)")
SUB_HEADING_RE = re.compile(r"^\d+(?:\.\d+)+\.?\s")
TRAILING_CURRENCY_RE = re.compile(
    r"^\s*(?:vn[dđ]|đồng|đ\b|usd|eur|\$|€)", flags=re.IGNORECASE
)


class DocxFillError(ValueError):
    pass


def format_date_value(value: str) -> str:
    """Write a stored ISO date as dd/mm/yyyy; leave any other text untouched."""
    if not ISO_DATE_RE.fullmatch(value):
        return value
    try:
        return date.fromisoformat(value).strftime("%d/%m/%Y")
    except ValueError:
        return value


def _months_to_pad(month_pad: str) -> set[int]:
    """`all` pads every month; a list such as `1,2` pads those months; blank is ND30."""
    if month_pad == "all":
        return set(range(1, 13))
    if not month_pad:
        return {1, 2}
    months: set[int] = set()
    for part in month_pad.split(","):
        token = part.strip()
        if token.isdigit():
            month = int(token)
            if 1 <= month <= 12:
                months.add(month)
    return months or {1, 2}


def format_vn_long_date(value: str, month_pad: str = "") -> str:
    """Write an ISO date as "ngày 05 tháng 3 năm 2026" (Decree 30 PL I, II.4.b).

    `month_pad` comes from `advanced.patterns.dia_danh_ngay` (`all` or `1,2,3`).
    An empty argument keeps the ND30 rule: zero-pad months 1 and 2 only.
    """
    if not ISO_DATE_RE.fullmatch(value):
        return value
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        return value
    padded = _months_to_pad(month_pad)
    month = f"{parsed.month:02d}" if parsed.month in padded else str(parsed.month)
    return f"ngày {parsed.day:02d} tháng {month} năm {parsed.year}"


def format_money_value(value: str, currency: str | None) -> str:
    """Format a stored numeric money value with Vietnamese separators and optional currency."""
    cleaned = value.strip()
    if not cleaned:
        return ""
    try:
        amount = Decimal(cleaned)
    except InvalidOperation:
        return value
    if not amount.is_finite():
        return value
    sign = "-" if amount < 0 else ""
    plain = f"{abs(amount):f}"
    if "." in plain:
        whole, frac = plain.split(".", 1)
        frac = frac.rstrip("0")
    else:
        whole, frac = plain, ""
    grouped = f"{int(whole):,}".replace(",", ".")
    formatted = f"{sign}{grouped},{frac}" if frac else f"{sign}{grouped}"
    unit = (currency or "").strip()
    return f"{formatted} {unit}" if unit else formatted


class DocxFiller:
    """Replaces accepted field source ranges while retaining surrounding Word runs."""

    def fill(
        self,
        source: bytes,
        generation: FormGeneration,
        request: FillRequest,
        *,
        allow_missing_required: bool = False,
        required_field_keys: frozenset[str] | None = None,
    ) -> bytes:
        accepted = [
            field for field in generation.candidates if field.status is CandidateStatus.ACCEPTED
        ]
        self._validate_values(
            accepted,
            request,
            allow_missing_required=allow_missing_required,
            required_field_keys=required_field_keys,
        )
        try:
            parts = read_safe_docx_parts(source)
        except Exception as exc:
            raise DocxFillError("The original DOCX is unavailable or unreadable") from exc

        roots: dict[str, etree._Element] = {}
        for name, payload in parts.items():
            if (
                name == "word/document.xml"
                or (name.startswith("word/header") and name.endswith(".xml"))
                or (name.startswith("word/footer") and name.endswith(".xml"))
                or (name.startswith("word/footnotes") and name.endswith(".xml"))
                or (name.startswith("word/endnotes") and name.endswith(".xml"))
            ):
                roots[name] = etree.fromstring(payload, SAFE_XML_PARSER)

        paragraphs = self._index_paragraphs(roots)
        replacements: dict[str, list[tuple[int, int, str | list[RichTextRun]]]] = defaultdict(list)
        multiline_dotted_blocks: set[str] = set()
        raw_long_text_by_block: dict[str, str] = {}
        for field in accepted:
            raw_value = request.values.get(field.id, "")
            value: str | list[RichTextRun] = raw_value
            if DetectionMethod.CHECKBOX in field.methods:
                assert isinstance(value, str)
                selected_raw = value.strip().casefold()
                true_values = {"checked", "true", "yes", "1", "đã chọn", "có"}
                if len(field.occurrences) > 1 and len(field.options) >= len(field.occurrences):
                    # A group is answered by option name; "có" is a choice, not "checked".
                    selected_index = next(
                        (
                            index
                            for index, option in enumerate(field.options)
                            if selected_raw
                            in {option.value.casefold(), option.label.casefold()}
                        ),
                        None,
                    )
                    for index, occurrence in enumerate(field.occurrences):
                        replacements[occurrence.block_id].append(
                            (
                                occurrence.start,
                                occurrence.end,
                                "☒" if selected_index == index else "☐",
                            )
                        )
                    continue
                is_selected = selected_raw in true_values
                value = "☒" if is_selected else "☐"
            elif field.type is FieldType.DATE:
                assert isinstance(value, str)
                kind, _, argument = (field.rules.format or "").partition(":")
                formatted_date = (
                    format_vn_long_date(value, argument)
                    if kind == "vn_long_date"
                    else format_date_value(value)
                )
                for occurrence in field.occurrences:
                    occurrence_value = formatted_date
                    if (
                        kind == "vn_long_date"
                        and occurrence_value.casefold().startswith("ngày ")
                    ):
                        paragraph = paragraphs.get(occurrence.block_id)
                        preceding = (
                            self._plain_paragraph_text(paragraph)[: occurrence.start]
                            if paragraph is not None
                            else ""
                        )
                        if re.search(r"\bngày\s*$", preceding, flags=re.IGNORECASE):
                            occurrence_value = occurrence_value[5:]
                    replacements[occurrence.block_id].append(
                        (occurrence.start, occurrence.end, occurrence_value)
                    )
                continue
            elif field.type is FieldType.MONEY:
                assert isinstance(value, str)
                for occurrence in field.occurrences:
                    paragraph = paragraphs.get(occurrence.block_id)
                    trailing = (
                        self._plain_paragraph_text(paragraph)[occurrence.end :]
                        if paragraph is not None
                        else ""
                    )
                    currency = (
                        None if TRAILING_CURRENCY_RE.match(trailing) else field.rules.currency
                    )
                    formatted_money = format_money_value(value, currency)
                    replacements[occurrence.block_id].append(
                        (occurrence.start, occurrence.end, formatted_money)
                    )
                continue
            elif (
                field.type is FieldType.LONG_TEXT
                and isinstance(value, str)
                and value.lstrip().startswith(("{", "["))
            ):
                try:
                    value = rich_text_to_word_runs(validate_rich_text(value))
                except RichTextError as exc:
                    raise DocxFillError(f"{field.label}: {exc}") from exc
            for occurrence in field.occurrences:
                replacements[occurrence.block_id].append((occurrence.start, occurrence.end, value))
                if field.type is FieldType.LONG_TEXT:
                    multiline_dotted_blocks.add(occurrence.block_id)
                    raw_long_text_by_block[occurrence.block_id] = raw_value

        replaced_paragraphs: set[etree._Element] = set()
        dotted_anchors: list[tuple[etree._Element, re.Pattern[str]]] = []
        for block_id, spans in replacements.items():
            paragraph = paragraphs.get(block_id)
            if paragraph is None:
                raise DocxFillError(
                    f"Field source {block_id} is no longer available in the template"
                )
            replaced_paragraphs.add(paragraph)
            line_mode = self._line_mode(paragraph)
            if line_mode is not None and len(spans) == 1:
                self._fill_by_lines(
                    paragraph, line_mode, spans[0], raw_long_text_by_block.get(block_id)
                )
                continue
            original_text = self._plain_paragraph_text(paragraph)
            bullet_match = (
                BULLETED_DOTTED_PARAGRAPH_RE.match(original_text)
                if block_id in multiline_dotted_blocks and len(spans) == 1
                else None
            )
            if bullet_match is not None:
                rich_doc = validate_rich_text(raw_long_text_by_block[block_id])
                last_paragraph = self._fill_bulleted_list_paragraph(
                    paragraph,
                    rich_doc,
                    leading_ws=bullet_match.group(1),
                    bullet_prefix=f"{bullet_match.group(2)}{bullet_match.group(3) or ' '}",
                )
                dotted_anchors.append((last_paragraph, BULLETED_DOTTED_PARAGRAPH_RE))
                continue
            if block_id in multiline_dotted_blocks and PURE_DOTTED_PARAGRAPH_RE.fullmatch(
                original_text
            ):
                list_doc = self._list_document(raw_long_text_by_block[block_id])
                if list_doc is not None and len(spans) == 1:
                    self._indent_like_previous(paragraph)
                    last_paragraph = self._fill_bulleted_list_paragraph(
                        paragraph, list_doc, leading_ws="", bullet_prefix="- "
                    )
                    dotted_anchors.append((last_paragraph, PURE_DOTTED_PARAGRAPH_RE))
                    continue
                dotted_anchors.append((paragraph, PURE_DOTTED_PARAGRAPH_RE))
            self._apply_replacements(paragraph, spans)

        for paragraph, pattern in dotted_anchors:
            self._remove_trailing_dotted_continuations(paragraph, replaced_paragraphs, pattern)

        for name, root in roots.items():
            self._resize_dynamic_rules(root)
            self._strip_docfill_bookmarks(root)
            parts[name] = etree.tostring(
                root, xml_declaration=True, encoding="UTF-8", standalone=True
            )
        self._strip_word_comments(parts)
        return self._archive(parts)

    def _line_mode(self, paragraph: etree._Element) -> str | None:
        for mark in paragraph.findall("w:bookmarkStart", NS):
            name = mark.get(f"{{{W}}}name", "")
            # Generated names are unique: docfill_<mode>_<n> (legacy: docfill_<mode>).
            base = re.sub(r"_\d+$", "", name)
            mode = LINE_MODE_BOOKMARKS.get(base)
            if mode is not None:
                return mode
        return None

    def _resize_dynamic_rules(self, root: etree._Element) -> None:
        """Recompute short rule_below indents after {{trich_yeu}} / {{chi_dan}} is filled."""
        for mark in list(root.iter(f"{{{W}}}bookmarkStart")):
            match = RULE_BOOKMARK_RE.match(mark.get(f"{{{W}}}name", ""))
            if match is None:
                continue
            spacer = next(mark.iterancestors(f"{{{W}}}p"), None)
            if spacer is None:
                continue
            prev = spacer.getprevious()
            while prev is not None and prev.tag != f"{{{W}}}p":
                prev = prev.getprevious()
            spacer_parent = spacer.getparent()
            if prev is None:
                if spacer_parent is not None:
                    spacer_parent.remove(spacer)
                continue
            filled_text = self._plain_paragraph_text(prev).strip()
            if not filled_text:
                if spacer_parent is not None:
                    spacer_parent.remove(spacer)
                continue
            width_dxa = int(match.group(1))
            size_pt = float(match.group(2))
            bold = match.group(3) == "1"
            upper = match.group(4) == "1"
            ratio = int(match.group(5)) / 1000.0
            est_dxa = min(
                float(width_dxa),
                _estimate_text_width_pt(filled_text, size_pt, bold, upper) * 20.0,
            )
            line_dxa = min(float(width_dxa), max(240.0, est_dxa * ratio))
            indent_dxa = str(max(0, round((width_dxa - line_dxa) / 2)))
            ind = spacer.find("w:pPr/w:ind", NS)
            if ind is not None:
                ind.set(f"{{{W}}}left", indent_dxa)
                ind.set(f"{{{W}}}right", indent_dxa)

    @staticmethod
    def _strip_docfill_bookmarks(root: etree._Element) -> None:
        """Remove leftover generated line-mode bookmarks (and their ends) from the output."""
        ids = set()
        for mark in root.iter(f"{{{W}}}bookmarkStart"):
            if mark.get(f"{{{W}}}name", "").startswith("docfill_"):
                ids.add(mark.get(f"{{{W}}}id"))
                parent = mark.getparent()
                if parent is not None:
                    parent.remove(mark)
        for end in list(root.iter(f"{{{W}}}bookmarkEnd")):
            if end.get(f"{{{W}}}id") in ids:
                parent = end.getparent()
                if parent is not None:
                    parent.remove(end)

    def _value_lines(
        self, value: str | list[RichTextRun], raw_long_text: str | None
    ) -> list[list[RichTextRun]]:
        if raw_long_text is not None:
            document = validate_rich_text(raw_long_text)
            return [
                self._trim_line(list(line))
                for line in document.lines
                if "".join(run.text for run in line).strip()
            ]
        text = value if isinstance(value, str) else "".join(run.text for run in value)
        return [[RichTextRun(text.strip())]] if text.strip() else []

    def _trim_line(self, line: list[RichTextRun]) -> list[RichTextRun]:
        runs = list(line)
        while runs:
            stripped = runs[0].text.lstrip()
            if stripped:
                runs[0] = RichTextRun(stripped, runs[0].bold, runs[0].italic)
                break
            runs.pop(0)
        while runs:
            stripped = runs[-1].text.rstrip()
            if stripped:
                runs[-1] = RichTextRun(stripped, runs[-1].bold, runs[-1].italic)
                break
            runs.pop()
        return runs

    @staticmethod
    def _normalize_admin_dash(line: list[RichTextRun]) -> list[RichTextRun]:
        if not line:
            return line
        first = line[0]
        for marker in BULLET_NORM_PREFIXES:
            if first.text.startswith(marker):
                rest = first.text[len(marker) :].lstrip()
                return [RichTextRun(f"- {rest}", first.bold, first.italic), *line[1:]]
        return line

    def _colon_indent_offset_dxa(self, paragraph: etree._Element, label_prefix: str) -> int:
        colon_at = label_prefix.find(":")
        before_colon = label_prefix[:colon_at] if colon_at >= 0 else label_prefix.rstrip()
        if not before_colon:
            return 0
        size_el = paragraph.find(".//w:rPr/w:sz", NS)
        raw_sz = size_el.get(f"{{{W}}}val") if size_el is not None else None
        try:
            size_pt = float(raw_sz) / 2.0 if raw_sz else 14.0
        except ValueError:
            size_pt = 14.0
        bold = paragraph.find(".//w:rPr/w:b", NS) is not None
        upper = paragraph.find(".//w:rPr/w:caps", NS) is not None
        return max(0, round(_estimate_text_width_pt(before_colon, size_pt, bold, upper) * 20))

    @staticmethod
    def _add_left_indent_dxa(paragraph: etree._Element, extra_dxa: int) -> None:
        if extra_dxa <= 0:
            return
        ppr = paragraph.find("w:pPr", NS)
        if ppr is None:
            ppr = etree.Element(f"{{{W}}}pPr")
            paragraph.insert(0, ppr)
        ind = ppr.find("w:ind", NS)
        if ind is None:
            ind = etree.Element(f"{{{W}}}ind")
            pos = len(ppr)
            for idx, child in enumerate(ppr):
                if child.tag in IND_SUCCESSORS:
                    pos = idx
                    break
            ppr.insert(pos, ind)
        raw_left = ind.get(f"{{{W}}}left") or ind.get(f"{{{W}}}start") or "0"
        try:
            base_left = round(float(raw_left))
        except ValueError:
            base_left = 0
        if f"{{{W}}}start" in ind.attrib:
            del ind.attrib[f"{{{W}}}start"]
        ind.set(f"{{{W}}}left", str(base_left + extra_dxa))
        ind.set(f"{{{W}}}firstLine", "0")

    def _fill_by_lines(
        self,
        paragraph: etree._Element,
        mode: str,
        span: tuple[int, int, str | list[RichTextRun]],
        raw_long_text: str | None,
    ) -> None:
        """Expand one generated marker paragraph into one paragraph per value line.

        each:  the whole paragraph (prefix included) repeats for every line.
        label: one line stays on the label's line; several lines become a list below it.
        drop:  the paragraph disappears when the value is empty.
        """
        start, end, value = span
        lines = [line for line in self._value_lines(value, raw_long_text) if line]
        parent = paragraph.getparent()
        for mark in (
            *paragraph.findall("w:bookmarkStart", NS),
            *paragraph.findall("w:bookmarkEnd", NS),
        ):
            paragraph.remove(mark)
        if not lines:
            if parent is not None:
                parent.remove(paragraph)
            return
        original_text = self._plain_paragraph_text(paragraph)
        if (mode == "each" and start == 0) or (mode == "label" and len(lines) > 1):
            lines = [self._normalize_admin_dash(line) for line in lines]
        template = deepcopy(paragraph)
        targets: list[tuple[etree._Element, int, int, list[RichTextRun]]] = []
        if mode == "label" and len(lines) > 1:
            label_prefix = original_text[:start]
            colon_offset_dxa = self._colon_indent_offset_dxa(paragraph, label_prefix)
            trim_start = len(label_prefix.rstrip(" "))
            self._apply_replacements(paragraph, [(trim_start, len(original_text), "")])
            for index, line in enumerate(lines):
                item_para = deepcopy(template)
                self._add_left_indent_dxa(item_para, colon_offset_dxa)
                replace_end = end if index == len(lines) - 1 else len(original_text)
                targets.append((item_para, 0, replace_end, line))
        else:
            targets.append((paragraph, start, end, lines[0]))
            for line in lines[1:]:
                targets.append((deepcopy(template), start, end, line))
        insert_at = parent.index(paragraph) + 1 if parent is not None else 0
        for target, replace_from, replace_to, line in targets:
            if target is not paragraph and parent is not None:
                parent.insert(insert_at, target)
                insert_at += 1
            self._apply_replacements(target, [(replace_from, replace_to, line)])

    def output_filename(self, filename: str) -> str:
        return f"{Path(filename).stem or 'document'}-filled.docx"

    def _validate_values(
        self,
        fields: list[FieldCandidate],
        request: FillRequest,
        *,
        allow_missing_required: bool,
        required_field_keys: frozenset[str] | None = None,
    ) -> None:
        known = {field.id for field in fields}
        unexpected = set(request.values) - known
        if unexpected:
            raise DocxFillError("The request contains values for fields that are not accepted")
        if allow_missing_required:
            return
        missing = [
            field.label
            for field in fields
            if field.rules.required
            and (required_field_keys is None or field.id in required_field_keys)
            and not self._has_content(field, request.values.get(field.id, ""))
        ]
        if missing:
            raise DocxFillError(f"Required fields are missing: {', '.join(missing)}")

    def _has_content(self, field: FieldCandidate, value: str) -> bool:
        if field.type is FieldType.LONG_TEXT and value.lstrip().startswith(("{", "[")):
            try:
                return bool(rich_text_to_plain_text(validate_rich_text(value)).strip())
            except RichTextError as exc:
                raise DocxFillError(f"{field.label}: {exc}") from exc
        return bool(value.strip())

    def _index_paragraphs(self, roots: dict[str, etree._Element]) -> dict[str, etree._Element]:
        indexed: dict[str, etree._Element] = {}
        body_root = roots.get("word/document.xml")
        if body_root is not None:
            body = body_root.find("w:body", NS)
            if body is not None:
                self._index_container(body, "body", indexed)
        for name, root in roots.items():
            if name.startswith("word/header"):
                self._index_container(root, f"header:{name.rsplit('/', 1)[-1]}", indexed)
            elif name.startswith("word/footer"):
                self._index_container(root, f"footer:{name.rsplit('/', 1)[-1]}", indexed)
            elif name.startswith("word/footnotes"):
                for note in root.findall("w:footnote", NS):
                    note_id = note.get(f"{{{W}}}id", "unknown")
                    path = f"note:{name.rsplit('/', 1)[-1]}/id:{note_id}"
                    self._index_container(note, path, indexed)
            elif name.startswith("word/endnotes"):
                for note in root.findall("w:endnote", NS):
                    note_id = note.get(f"{{{W}}}id", "unknown")
                    path = f"note:{name.rsplit('/', 1)[-1]}/id:{note_id}"
                    self._index_container(note, path, indexed)
        return indexed

    def _index_container(
        self, container: etree._Element, path: str, indexed: dict[str, etree._Element]
    ) -> None:
        paragraph_index = 0
        table_index = 0
        for child in container:
            if child.tag == f"{{{W}}}p":
                indexed[f"{path}/p:{paragraph_index}"] = child
                paragraph_index += 1
            elif child.tag == f"{{{W}}}tbl":
                table_path = f"{path}/tbl:{table_index}"
                table_index += 1
                for row_index, row in enumerate(child.findall("w:tr", NS)):
                    for cell_index, cell in enumerate(row.findall("w:tc", NS)):
                        self._index_container(
                            cell, f"{table_path}/r:{row_index}/c:{cell_index}", indexed
                        )

    def _apply_replacements(
        self,
        paragraph: etree._Element,
        spans: list[tuple[int, int, str | list[RichTextRun]]],
    ) -> None:
        nodes, text_length = self._text_nodes(paragraph)
        if not nodes:
            for start, end, value in sorted(spans, key=lambda span: span[0]):
                if start < 0 or end < start or end > text_length:
                    raise DocxFillError(
                        "The field range cannot be mapped to an empty Word paragraph"
                    )
                template_run = self._empty_paragraph_template_run(paragraph)
                if isinstance(value, list):
                    justified = self._is_justified_paragraph(paragraph)
                    for run in self._rich_text_runs(template_run, value, justified=justified):
                        paragraph.append(run)
                else:
                    paragraph.append(self._plain_text_run(template_run, value))
            return
        prior_start = text_length + 1
        for start, end, value in sorted(spans, key=lambda span: span[0], reverse=True):
            if start < 0 or end < start or end > text_length or end > prior_start:
                raise DocxFillError(
                    "The field ranges overlap or no longer match the source document"
                )
            self._replace_range(nodes, start, end, value)
            prior_start = start

    def _empty_paragraph_template_run(self, paragraph: etree._Element) -> etree._Element:
        existing_run = paragraph.find("w:r", NS)
        if existing_run is not None:
            return existing_run
        run = etree.Element(f"{{{W}}}r")
        para_rpr = paragraph.find("w:pPr/w:rPr", NS)
        if para_rpr is not None:
            run.append(deepcopy(para_rpr))
        return run

    def _fallback_target(
        self, nodes: list[tuple[etree._Element, int, int]], start: int, end: int
    ) -> tuple[etree._Element, int]:
        if start == end:
            for node, node_start, node_end in nodes:
                if node_start <= start <= node_end:
                    return node, start - node_start
        previous = next(
            (
                (node, len(node.text or ""))
                for node, _, node_end in reversed(nodes)
                if node_end <= start
            ),
            None,
        )
        if previous is not None:
            return previous
        following = next(
            ((node, 0) for node, node_start, _ in nodes if node_start >= end), None
        )
        if following is not None:
            return following
        raise DocxFillError("The field range cannot be mapped to Word text runs")

    def _text_nodes(
        self, paragraph: etree._Element
    ) -> tuple[list[tuple[etree._Element, int, int]], int]:
        nodes: list[tuple[etree._Element, int, int]] = []
        offset = 0
        for element in paragraph.iter():
            if element.tag == f"{{{W}}}t":
                text = element.text or ""
                nodes.append((element, offset, offset + len(text)))
                offset += len(text)
            elif element.tag == f"{{{W}}}sym":
                nodes.append((element, offset, offset + 1))
                offset += 1
            elif element.tag == f"{{{W}}}tab":
                offset += 1
            elif element.tag in {f"{{{W}}}br", f"{{{W}}}cr"}:
                offset += 1
        return nodes, offset

    def _replace_range(
        self,
        nodes: list[tuple[etree._Element, int, int]],
        start: int,
        end: int,
        value: str | list[RichTextRun],
    ) -> None:
        if isinstance(value, list):
            self._replace_rich_text_range(nodes, start, end, value)
            return
        value = self._pad_adjacent_spacing(nodes, start, end, value)
        touched = [
            (node, node_start, node_end)
            for node, node_start, node_end in nodes
            if node_start < end and node_end > start
        ]
        if start == end or not touched:
            target, offset = self._fallback_target(nodes, start, end)
            source = target.text or ""
            self._set_text(target, source[:offset] + value + source[offset:])
            return
        first, first_start, _ = touched[0]
        last, _, last_end = touched[-1]
        first_text = first.text or ""
        last_text = last.text or ""
        prefix = first_text[: max(0, start - first_start)]
        suffix = (
            last_text[max(0, end - (last_end - len(last_text))) :]
            if last is not first
            else first_text[end - first_start :]
        )
        self._set_text(first, prefix + value + suffix if first is last else prefix + value)
        if first is not last:
            for node, _, _ in touched[1:-1]:
                self._set_text(node, "")
            self._set_text(last, suffix)

    def _replace_rich_text_range(
        self,
        nodes: list[tuple[etree._Element, int, int]],
        start: int,
        end: int,
        value: list[RichTextRun],
    ) -> None:
        touched = [
            (node, node_start, node_end)
            for node, node_start, node_end in nodes
            if node_start < end and node_end > start
        ]
        if start == end or not touched:
            first, offset = self._fallback_target(nodes, start, end)
            last = first
            text = first.text or ""
            prefix, suffix = text[:offset], text[offset:]
        else:
            first, first_start, _ = touched[0]
            last, _, last_end = touched[-1]
            first_text = first.text or ""
            last_text = last.text or ""
            prefix = first_text[: max(0, start - first_start)]
            suffix = (
                last_text[max(0, end - (last_end - len(last_text))) :]
                if last is not first
                else first_text[end - first_start :]
            )
        first_run = first.getparent()
        if first_run is None:
            raise DocxFillError("The field range cannot be mapped to a Word run")
        self._set_text(first, prefix)
        if first is not last:
            for node, _, _ in touched[1:-1]:
                self._set_text(node, "")
            self._set_text(last, suffix)

        parent = first_run.getparent()
        if parent is None:
            raise DocxFillError("The field range cannot be inserted into the Word document")
        insertion_index = parent.index(first_run) + 1
        justified = self._is_justified(first_run)
        for run in self._rich_text_runs(first_run, value, justified=justified):
            parent.insert(insertion_index, run)
            insertion_index += 1
        if first is last and suffix:
            parent.insert(insertion_index, self._plain_text_run(first_run, suffix))

    def _is_justified(self, run: etree._Element) -> bool:
        paragraph = next(run.iterancestors(f"{{{W}}}p"), None)
        return self._is_justified_paragraph(paragraph) if paragraph is not None else False

    def _is_justified_paragraph(self, paragraph: etree._Element) -> bool:
        alignment = paragraph.find("w:pPr/w:jc", NS)
        return alignment is not None and alignment.get(f"{{{W}}}val") == "both"

    def _rich_text_runs(
        self, template_run: etree._Element, values: list[RichTextRun], *, justified: bool
    ) -> list[etree._Element]:
        rendered: list[etree._Element] = []
        for value in values:
            pieces = value.text.split("\n")
            for index, piece in enumerate(pieces):
                if not piece and index == 0 and len(pieces) > 1:
                    continue
                run = self._styled_text_run(template_run, value)
                if index:
                    if justified:
                        # A tab before the break keeps Word from stretching that line.
                        etree.SubElement(run, f"{{{W}}}tab")
                    etree.SubElement(run, f"{{{W}}}br")
                if piece:
                    text = etree.SubElement(run, f"{{{W}}}t")
                    self._set_text(text, piece)
                rendered.append(run)
        return rendered

    def _plain_text_run(self, template_run: etree._Element, value: str) -> etree._Element:
        run = etree.Element(f"{{{W}}}r")
        properties = template_run.find("w:rPr", NS)
        if properties is not None:
            run.append(deepcopy(properties))
        text = etree.SubElement(run, f"{{{W}}}t")
        self._set_text(text, value)
        return run

    def _styled_text_run(self, template_run: etree._Element, value: RichTextRun) -> etree._Element:
        run = self._plain_text_run(template_run, "")
        properties = run.find("w:rPr", NS)
        if properties is None:
            properties = etree.Element(f"{{{W}}}rPr")
            run.insert(0, properties)
        if value.bold:
            self._enable_toggle(properties, "b")
        if value.italic:
            self._enable_toggle(properties, "i")
        text = run.find("w:t", NS)
        if text is not None:
            run.remove(text)
        return run

    def _enable_toggle(self, properties: etree._Element, name: str) -> None:
        """Switch on a run toggle at its CT_RPr schema position (Word rejects bad order)."""
        element = properties.find(f"w:{name}", NS)
        if element is not None:
            if f"{{{W}}}val" in element.attrib:
                del element.attrib[f"{{{W}}}val"]
            return
        preceding = {"b": ("rStyle", "rFonts"), "i": ("rStyle", "rFonts", "b", "bCs")}[name]
        position = 0
        for index, child in enumerate(properties):
            if child.tag in {f"{{{W}}}{tag}" for tag in preceding}:
                position = index + 1
        properties.insert(position, etree.Element(f"{{{W}}}{name}"))

    def _set_text(self, node: etree._Element, value: str) -> None:
        if node.tag == f"{{{W}}}sym":
            node.tag = f"{{{W}}}t"
            node.attrib.clear()
        node.text = value
        space = "{http://www.w3.org/XML/1998/namespace}space"
        if value[:1].isspace() or value[-1:].isspace():
            node.set(space, "preserve")
        elif space in node.attrib:
            del node.attrib[space]

    def _fill_bulleted_list_paragraph(
        self,
        paragraph: etree._Element,
        document: RichTextDocument,
        *,
        leading_ws: str,
        bullet_prefix: str,
    ) -> etree._Element:
        template_ppr = paragraph.find("w:pPr", NS)
        first_run = paragraph.find("w:r", NS)
        template_run = (
            deepcopy(first_run) if first_run is not None else etree.Element(f"{{{W}}}r")
        )
        non_empty_lines = [
            line for line in document.lines if "".join(run.text for run in line).strip()
        ]

        # Clear existing runs/content in the anchor paragraph while preserving its w:pPr.
        for child in list(paragraph):
            if child.tag != f"{{{W}}}pPr":
                paragraph.remove(child)
        if not non_empty_lines:
            return paragraph

        parent = paragraph.getparent()
        insert_pos = parent.index(paragraph) + 1 if parent is not None else 0
        last_paragraph = paragraph

        # Next to a list, a plain line is a sub-heading or note and keeps no dash.
        has_list = any(
            LIST_LINE_RE.match("".join(run.text for run in line)) for line in non_empty_lines
        )

        for line_index, line in enumerate(non_empty_lines):
            text_value = "".join(run.text for run in line)
            plain = not LIST_LINE_RE.match(text_value) and (
                has_list or SUB_HEADING_RE.match(text_value) is not None
            )
            normalized_runs = self._normalize_bullet_line(
                line, leading_ws=leading_ws, bullet_prefix="" if plain else bullet_prefix
            )
            if line_index == 0:
                target = paragraph
            else:
                target = etree.Element(f"{{{W}}}p")
                if template_ppr is not None:
                    target.append(deepcopy(template_ppr))
                if parent is not None:
                    parent.insert(insert_pos, target)
                    insert_pos += 1
            for item in normalized_runs:
                if not item.text:
                    continue
                run = self._styled_text_run(template_run, item)
                text = etree.SubElement(run, f"{{{W}}}t")
                self._set_text(text, item.text)
                target.append(run)
            last_paragraph = target
        return last_paragraph

    def _list_document(self, raw: str) -> RichTextDocument | None:
        """The rich text of a long_text value, only when it contains a list."""
        if not raw.lstrip().startswith(("{", "[")):
            return None
        document = validate_rich_text(raw)
        for line in document.lines:
            if LIST_LINE_RE.match("".join(run.text for run in line)):
                return document
        return None

    def _indent_like_previous(self, paragraph: etree._Element) -> None:
        """Give an unindented blank line the first-line indent of the text above it."""
        if paragraph.find("w:pPr/w:ind", NS) is not None:
            return
        for sibling in paragraph.itersiblings(f"{{{W}}}p", preceding=True):
            if not self._plain_paragraph_text(sibling).strip():
                continue
            indent = sibling.find("w:pPr/w:ind", NS)
            if indent is None or indent.get(f"{{{W}}}firstLine") is None:
                return
            properties = paragraph.find("w:pPr", NS)
            if properties is None:
                properties = etree.Element(f"{{{W}}}pPr")
                paragraph.insert(0, properties)
            position = next(
                (i for i, child in enumerate(properties) if child.tag in IND_SUCCESSORS),
                len(properties),
            )
            properties.insert(position, deepcopy(indent))
            return

    def _normalize_bullet_line(
        self,
        line: tuple[RichTextRun, ...],
        *,
        leading_ws: str,
        bullet_prefix: str,
    ) -> list[RichTextRun]:
        runs = list(line)
        full_text = "".join(run.text for run in runs)
        if full_text.startswith("• ") and runs and runs[0].text.startswith("• "):
            first = runs[0]
            runs[0] = RichTextRun(
                text=bullet_prefix + first.text[2:],
                bold=first.bold,
                italic=first.italic,
            )
        elif not EXISTING_ITEM_PREFIX_RE.match(full_text):
            runs.insert(0, RichTextRun(text=bullet_prefix))
        if leading_ws:
            runs.insert(0, RichTextRun(text=leading_ws))
        return runs

    def _pad_adjacent_spacing(
        self,
        nodes: list[tuple[etree._Element, int, int]],
        start: int,
        end: int,
        value: str,
    ) -> str:
        if not value or value in {"☒", "☐"}:
            return value
        before = self._char_before(nodes, start)
        after = self._char_after(nodes, end)
        if (
            before is not None
            and not value[0].isspace()
            and not (before.isdigit() and value[0].isdigit())
            and (before.isalpha() or before in {":", "："})
            and (value[0].isalnum() or value[0] in {"(", '"', "“"})
        ):
            value = " " + value
        if (
            after is not None
            and not value[-1].isspace()
            and after.isalpha()
            and value[-1].isalnum()
        ):
            value = value + " "
        return value

    def _char_before(
        self, nodes: list[tuple[etree._Element, int, int]], position: int
    ) -> str | None:
        if position <= 0:
            return None
        for node, node_start, node_end in nodes:
            if node_start < position <= node_end:
                if node.tag != f"{{{W}}}t":
                    return None
                text = node.text or ""
                idx = position - node_start - 1
                return text[idx] if 0 <= idx < len(text) else None
        return None

    def _char_after(
        self, nodes: list[tuple[etree._Element, int, int]], position: int
    ) -> str | None:
        for node, node_start, node_end in nodes:
            if node_start <= position < node_end:
                if node.tag != f"{{{W}}}t":
                    return None
                text = node.text or ""
                idx = position - node_start
                return text[idx] if 0 <= idx < len(text) else None
        return None

    def _plain_paragraph_text(self, paragraph: etree._Element) -> str:
        parts: list[str] = []
        for element in paragraph.iter():
            if element.tag == f"{{{W}}}t":
                parts.append(element.text or "")
            elif element.tag == f"{{{W}}}tab":
                parts.append("\t")
        return "".join(parts)

    def _remove_trailing_dotted_continuations(
        self,
        paragraph: etree._Element,
        replaced_paragraphs: set[etree._Element],
        pattern: re.Pattern[str],
    ) -> None:
        parent = paragraph.getparent()
        if parent is None:
            return
        sibling = paragraph.getnext()
        while sibling is not None and sibling.tag == f"{{{W}}}p":
            next_sibling = sibling.getnext()
            if sibling in replaced_paragraphs:
                break
            if not pattern.fullmatch(self._plain_paragraph_text(sibling)):
                break
            parent.remove(sibling)
            sibling = next_sibling

    def _archive(self, parts: dict[str, bytes]) -> bytes:
        stream = BytesIO()
        with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
            for name, payload in parts.items():
                archive.writestr(name, payload)
        return stream.getvalue()

    @staticmethod
    def _strip_word_comments(parts: dict[str, bytes]) -> None:
        """Remove authoring comments and all OOXML references from exported DOCX files."""
        comment_parts = {
            "word/comments.xml",
            "word/commentsExtended.xml",
            "word/commentsIds.xml",
            "word/people.xml",
        }
        for name in list(parts):
            if name in comment_parts:
                del parts[name]
                continue
            payload = parts[name]
            if name == "[Content_Types].xml":
                try:
                    root = etree.fromstring(payload, SAFE_XML_PARSER)
                    for override in list(root):
                        if not isinstance(override.tag, str):
                            continue
                        part_name = override.get("PartName") or ""
                        if any(
                            part_name.endswith(f"/{part.split('/', 1)[1]}")
                            for part in comment_parts
                        ):
                            root.remove(override)
                    parts[name] = etree.tostring(
                        root, xml_declaration=True, encoding="UTF-8", standalone=True
                    )
                except etree.XMLSyntaxError:
                    pass
                continue
            if name.endswith(".rels"):
                try:
                    root = etree.fromstring(payload, SAFE_XML_PARSER)
                    for relationship in list(root):
                        if not isinstance(relationship.tag, str):
                            continue
                        relationship_type = (relationship.get("Type") or "").casefold()
                        # By type only: a hyperlink or image may have "comment" in its target.
                        if any(token in relationship_type for token in ("/comments", "/people")):
                            root.remove(relationship)
                    parts[name] = etree.tostring(
                        root, xml_declaration=True, encoding="UTF-8", standalone=True
                    )
                except etree.XMLSyntaxError:
                    pass
                continue
            if not (name.startswith("word/") and name.endswith(".xml")):
                continue
            try:
                root = etree.fromstring(payload, SAFE_XML_PARSER)
            except etree.XMLSyntaxError:
                continue
            for element in list(root.iter("*")):
                local_name = etree.QName(element).localname
                if local_name in {"commentReference", "commentRangeStart", "commentRangeEnd"}:
                    parent = element.getparent()
                    if parent is not None:
                        parent.remove(element)
            parts[name] = etree.tostring(
                root, xml_declaration=True, encoding="UTF-8", standalone=True
            )
