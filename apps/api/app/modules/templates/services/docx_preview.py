from __future__ import annotations

import math
import re
from collections import defaultdict
from html import escape
from zipfile import BadZipFile

from lxml import etree

from app.modules.templates.schemas import FormGeneration
from app.modules.templates.services.docx_analyzer import NS, W
from app.shared.docx_zip import read_safe_docx_parts

DOTTED_BLANK_RE = re.compile(r"(?:[.…·]\s*){8,}")
BULLETED_DOTTED_LINE_RE = re.compile(r"^\s*[-+•–—]\s*(?:[.…·]\s*){3,}\s*$")
SAFE_XML_PARSER = etree.XMLParser(resolve_entities=False, no_network=True)


def _parse_optional_ooxml_int(value: str | None) -> int | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    try:
        parsed = float(cleaned)
    except ValueError:
        return None
    if not math.isfinite(parsed):
        return None
    return round(parsed)


def _parse_ooxml_int(value: str | None, default: int) -> int:
    parsed = _parse_optional_ooxml_int(value)
    return default if parsed is None else parsed


def _is_rpr_toggle_enabled(
    properties: etree._Element | None,
    tag: str,
    off_values: set[str] | None = None,
) -> bool:
    if properties is None:
        return False
    element = properties.find(tag, NS)
    if element is None:
        return False
    raw = element.get(f"{{{W}}}val")
    if raw is None:
        return True
    disabled = off_values or {"0", "false", "off"}
    return raw.strip().casefold() not in disabled


def _format_list_counter(value: int, num_fmt: str) -> str:
    if num_fmt == "decimal":
        return str(value)
    if num_fmt in {"upperRoman", "lowerRoman"}:
        numerals = (
            (1000, "M"),
            (900, "CM"),
            (500, "D"),
            (400, "CD"),
            (100, "C"),
            (90, "XC"),
            (50, "L"),
            (40, "XL"),
            (10, "X"),
            (9, "IX"),
            (5, "V"),
            (4, "IV"),
            (1, "I"),
        )
        n = max(1, value)
        parts: list[str] = []
        for arabic, roman in numerals:
            while n >= arabic:
                parts.append(roman)
                n -= arabic
        out = "".join(parts)
        return out if num_fmt == "upperRoman" else out.lower()
    if num_fmt in {"upperLetter", "lowerLetter"}:
        n = max(1, value) - 1
        chars: list[str] = []
        while True:
            chars.append(chr(ord("A") + (n % 26)))
            n = n // 26 - 1
            if n < 0:
                break
        out = "".join(reversed(chars))
        return out if num_fmt == "upperLetter" else out.lower()
    return str(value)


def _table_is_borderless(table: etree._Element) -> bool:
    """True when every table edge is explicitly nil, as on preset header and footer frames."""
    borders = table.find("w:tblPr/w:tblBorders", NS)
    if borders is None:
        return False
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        node = borders.find(f"w:{edge}", NS)
        if node is None or node.get(f"{{{W}}}val") not in {"nil", "none"}:
            return False
    return True


class DocxPreviewError(ValueError):
    pass


class DocxPreviewRenderer:
    """Render the document's core OOXML layout into safe, readable preview HTML."""

    def __init__(self) -> None:
        self._long_text_field_ids: set[str] = set()
        self._area_heights: dict[str, int] = {}

    def render(self, source: bytes, generation: FormGeneration) -> str:
        # Use a per-call renderer instance so concurrent requests never share field metadata.
        return type(self)()._render(source, generation)

    def _render(self, source: bytes, generation: FormGeneration) -> str:
        numbering_root: etree._Element | None = None
        styles_root: etree._Element | None = None
        try:
            parts = read_safe_docx_parts(source)
            document = etree.fromstring(parts["word/document.xml"], SAFE_XML_PARSER)
            if "word/numbering.xml" in parts:
                numbering_root = etree.fromstring(parts["word/numbering.xml"], SAFE_XML_PARSER)
            if "word/styles.xml" in parts:
                styles_root = etree.fromstring(parts["word/styles.xml"], SAFE_XML_PARSER)
        except (KeyError, BadZipFile, etree.XMLSyntaxError) as exc:
            raise DocxPreviewError("The source DOCX cannot be rendered") from exc

        self._init_numbering(numbering_root, styles_root)

        highlights: dict[str, list[tuple[int, int, str, str]]] = defaultdict(list)
        long_text_field_ids: set[str] = set()
        known_field_ids: set[str] = set()
        for field in generation.candidates:
            if field.status.value == "rejected":
                continue
            known_field_ids.add(field.id)
            if field.type.value == "long_text":
                long_text_field_ids.add(field.id)
            for location in field.occurrences:
                highlights[location.block_id].append(
                    (location.start, location.end, field.label, field.id)
                )

        body = document.find("w:body", NS)
        if body is None:
            raise DocxPreviewError("The source DOCX has no document body")
        section = body.find("w:sectPr", NS)
        page_size = section.find("w:pgSz", NS) if section is not None else None
        page_width = _parse_ooxml_int(page_size.get(f"{{{W}}}w"), 11906) if page_size is not None else 11906
        page_height = _parse_ooxml_int(page_size.get(f"{{{W}}}h"), 16838) if page_size is not None else 16838
        margins = section.find("w:pgMar", NS) if section is not None else None
        page_style = f"width:{page_width / 15:.2f}px;min-height:{page_height / 15:.2f}px"
        left_margin = 0
        right_margin = 0
        if margins is not None:
            top_margin = _parse_ooxml_int(margins.get(f"{{{W}}}top"), 1134)
            right_margin = _parse_ooxml_int(margins.get(f"{{{W}}}right"), 1134)
            bottom_margin = _parse_ooxml_int(margins.get(f"{{{W}}}bottom"), 1134)
            left_margin = _parse_ooxml_int(margins.get(f"{{{W}}}left"), 1701)
            page_style += (
                f";padding:{top_margin / 15:.2f}px {right_margin / 15:.2f}px "
                f"{bottom_margin / 15:.2f}px {left_margin / 15:.2f}px"
            )
        # The page width is the CSS content box. Padding (the Word margins) sits outside it,
        # so a rule's side indents are measured against this width, not against width minus padding.
        self._content_width_px = page_width / 15
        area_heights: dict[str, int] = {}
        suppressed_paragraphs = self._add_unlabeled_dotted_blanks(
            body, "body", highlights, area_heights
        )
        self._known_field_ids = known_field_ids
        self._long_text_field_ids = long_text_field_ids
        self._area_heights = area_heights
        return f'<div class="docx-preview-page" style="{page_style}">{self._container_html(body, "body", highlights, suppressed_paragraphs)}</div>'

    def _add_unlabeled_dotted_blanks(
        self,
        container: etree._Element,
        path: str,
        highlights: dict[str, list[tuple[int, int, str, str]]],
        area_heights: dict[str, int],
    ) -> set[str]:
        """Render unlabelled dotted lines, grouping consecutive answer lines into one area."""
        suppressed: set[str] = set()
        paragraph_index = 0
        table_index = 0
        children = list(container)
        index = 0
        while index < len(children):
            child = children[index]
            if child.tag == f"{{{W}}}p":
                block_id = f"{path}/p:{paragraph_index}"
                text = self._paragraph_text(child)
                # A run of paragraphs made solely of dotted or bulleted-dotted lines is one large
                # multiline answer area in the source form, not many fields.
                area_end = index + 1
                area_paragraphs = [child]
                if re.fullmatch(r"[\s.…·]{8,}", text):
                    while (
                        area_end < len(children)
                        and children[area_end].tag == f"{{{W}}}p"
                        and not highlights.get(f"{path}/p:{paragraph_index + len(area_paragraphs)}")
                        and re.fullmatch(r"[\s.…·]{8,}", self._paragraph_text(children[area_end]))
                    ):
                        area_paragraphs.append(children[area_end])
                        area_end += 1
                elif highlights.get(block_id) and BULLETED_DOTTED_LINE_RE.match(text):
                    while (
                        area_end < len(children)
                        and children[area_end].tag == f"{{{W}}}p"
                        and not highlights.get(f"{path}/p:{paragraph_index + len(area_paragraphs)}")
                        and BULLETED_DOTTED_LINE_RE.match(self._paragraph_text(children[area_end]))
                    ):
                        area_paragraphs.append(children[area_end])
                        area_end += 1
                if len(area_paragraphs) > 1:
                    if highlights.get(block_id):
                        for _, _, _, field_id in highlights[block_id]:
                            area_heights[field_id] = len(area_paragraphs) * 38
                    else:
                        field_id = f"preview-area-{len(area_paragraphs)}"
                        match = DOTTED_BLANK_RE.search(text)
                        if match:
                            highlights[block_id].append(
                                (match.start(), match.end(), "Thông tin cần điền", field_id)
                            )
                    for offset in range(1, len(area_paragraphs)):
                        suppressed.add(f"{path}/p:{paragraph_index + offset}")
                    paragraph_index += len(area_paragraphs)
                    index = area_end
                    continue

                paragraph_index += 1
                paragraph_text = text
                occupied = [(start, end) for start, end, _, _ in highlights.get(block_id, [])]
                for match_index, match in enumerate(DOTTED_BLANK_RE.finditer(paragraph_text)):
                    if any(start < match.end() and end > match.start() for start, end in occupied):
                        continue
                    highlights[block_id].append(
                        (
                            match.start(),
                            match.end(),
                            "Thông tin cần điền",
                            f"preview-blank-{paragraph_index}-{match_index}",
                        )
                    )
            elif child.tag == f"{{{W}}}tbl":
                table_path = f"{path}/tbl:{table_index}"
                table_index += 1
                for row_index, row in enumerate(child.findall("w:tr", NS)):
                    for cell_index, cell in enumerate(row.findall("w:tc", NS)):
                        suppressed.update(
                            self._add_unlabeled_dotted_blanks(
                                cell,
                                f"{table_path}/r:{row_index}/c:{cell_index}",
                                highlights,
                                area_heights,
                            )
                        )
            index += 1
        return suppressed

    def _paragraph_text(self, paragraph: etree._Element) -> str:
        parts: list[str] = []
        for node in paragraph.iter():
            if node.tag == f"{{{W}}}pict" or any(
                parent.tag == f"{{{W}}}pict" for parent in node.iterancestors()
            ):
                continue
            if node.tag == f"{{{W}}}t":
                parts.append(node.text or "")
            elif node.tag == f"{{{W}}}tab":
                parts.append("\t")
            elif node.tag in {f"{{{W}}}br", f"{{{W}}}cr"}:
                parts.append("\n")
            elif node.tag == f"{{{W}}}sym":
                parts.append(self._symbol_text(node))
        return "".join(parts)

    def _symbol_text(self, node: etree._Element) -> str:
        font = node.get(f"{{{W}}}font", "").casefold()
        value = node.get(f"{{{W}}}char", "")
        if font.startswith("wingdings") and value.upper() == "F0A3":
            return "☐"
        try:
            return chr(int(value, 16))
        except (TypeError, ValueError):
            return "\ufffc"

    def _container_html(
        self,
        container: etree._Element,
        path: str,
        highlights: dict[str, list[tuple[int, int, str, str]]],
        suppressed: set[str],
    ) -> str:
        parts: list[str] = []
        paragraph_index = 0
        table_index = 0
        for child in container:
            if child.tag == f"{{{W}}}p":
                block_id = f"{path}/p:{paragraph_index}"
                paragraph_index += 1
                if block_id not in suppressed:
                    parts.append(
                        self._paragraph_html(child, block_id, highlights.get(block_id, []))
                    )
            elif child.tag == f"{{{W}}}tbl":
                table_path = f"{path}/tbl:{table_index}"
                table_index += 1
                parts.append(self._table_html(child, table_path, highlights, suppressed))
        return "".join(parts)

    def _table_html(
        self,
        table: etree._Element,
        table_path: str,
        highlights: dict[str, list[tuple[int, int, str, str]]],
        suppressed: set[str],
    ) -> str:
        grid = table.findall("w:tblGrid/w:gridCol", NS)
        grid_widths = [_parse_ooxml_int(col.get(f"{{{W}}}w"), 0) for col in grid]
        table_width = sum(grid_widths)
        rows: list[str] = []
        for row_index, row in enumerate(table.findall("w:tr", NS)):
            cells: list[str] = []
            column_index = 0
            row_cells = row.findall("w:tc", NS)
            cell_index = 0
            while cell_index < len(row_cells):
                cell = row_cells[cell_index]
                cell_path = f"{table_path}/r:{row_index}/c:{cell_index}"
                span_node = cell.find("w:tcPr/w:gridSpan", NS)
                colspan = max(1, _parse_ooxml_int(span_node.get(f"{{{W}}}val"), 1)) if span_node is not None else 1
                field = next(
                    (
                        item
                        for key, entries in highlights.items()
                        if key.startswith(f"{cell_path}/p:")
                        for item in entries
                        if re.search(
                            r"(?:CMND|CCCD|định danh cá nhân)", item[2], flags=re.IGNORECASE
                        )
                    ),
                    None,
                )
                previous_text = (
                    self._paragraph_text(row_cells[cell_index - 1]) if cell_index else ""
                )
                digit_group = 1
                if field and re.search(
                    r"(?:CMND|CCCD|định danh cá nhân)", previous_text, flags=re.IGNORECASE
                ):
                    while (
                        cell_index + digit_group < len(row_cells)
                        and not self._container_text(row_cells[cell_index + digit_group]).strip()
                    ):
                        digit_group += 1
                    if digit_group < 6:
                        digit_group = 1
                else:
                    digit_group = 1
                if digit_group > 1:
                    colspan = digit_group
                cell_width = (
                    sum(grid_widths[column_index : column_index + colspan]) if grid_widths else 0
                )
                cell_style = (
                    f' style="width:{cell_width / table_width * 100:.3f}%"'
                    if table_width and cell_width
                    else ""
                )
                content = self._container_html(cell, cell_path, highlights, suppressed)
                cell_class = ""
                if digit_group > 1 and field:
                    one_cell_width_pt = (grid_widths[column_index] / 20) if grid_widths else 24
                    content = content.replace(
                        'class="docx-form-field"',
                        'class="docx-form-field docx-form-field-number-cells"',
                        1,
                    )
                    content = re.sub(
                        r'style="width:\d+px"',
                        f'style="width:100%;height:24px;--slot-width:{one_cell_width_pt:.3f}pt"',
                        content,
                        count=1,
                    )
                    cell_class = ' class="docx-number-grid-group"'
                cells.append(f'<td colspan="{colspan}"{cell_class}{cell_style}>{content}</td>')
                column_index += colspan
                cell_index += colspan
            rows.append(f"<tr>{''.join(cells)}</tr>")
        properties = table.find("w:tblPr", NS)
        width_node = properties.find("w:tblW", NS) if properties is not None else None
        width = width_node.get(f"{{{W}}}w") if width_node is not None else None
        width_type = width_node.get(f"{{{W}}}type") if width_node is not None else None
        table_style = ' style="table-layout:fixed"'
        parsed_width = _parse_optional_ooxml_int(width)
        if not (parsed_width and width_type == "dxa"):
            # Preset frames store a real column grid and leave tblW on auto.
            parsed_width = table_width or None
        if parsed_width:
            table_style = f' style="table-layout:fixed;width:{parsed_width / 15:.2f}px"'
        table_class = "docx-preview-table"
        if _table_is_borderless(table):
            table_class += " docx-preview-table-plain"
        return (
            f'<table class="{table_class}"{table_style}><tbody>{"".join(rows)}</tbody></table>'
        )

    def _container_text(self, container: etree._Element) -> str:
        return "".join(
            self._paragraph_text(paragraph) for paragraph in container.findall(".//w:p", NS)
        )

    def _paragraph_html(
        self, paragraph: etree._Element, block_id: str, highlights: list[tuple[int, int, str, str]]
    ) -> str:
        alignment = paragraph.find("w:pPr/w:jc", NS)
        align = alignment.get(f"{{{W}}}val") if alignment is not None else "left"
        css_align = {"center": "center", "right": "right", "both": "justify"}.get(
            align or "", "left"
        )
        paragraph_style = f"text-align:{css_align}"
        parent = paragraph.getparent()
        in_cell = parent is not None and parent.tag == f"{{{W}}}tc"
        self._paragraph_text_len = len(self._paragraph_text(paragraph))
        self._rule_width_px = None if in_cell else self._following_rule_width_px(paragraph)
        ppr = paragraph.find("w:pPr", NS)
        spacing = ppr.find("w:spacing", NS) if ppr is not None else None
        if spacing is not None:
            before = _parse_optional_ooxml_int(spacing.get(f"{{{W}}}before"))
            after = _parse_optional_ooxml_int(spacing.get(f"{{{W}}}after"))
            if before is not None:
                paragraph_style += f";margin-top:{before / 15:.2f}px"
            if after is not None:
                paragraph_style += f";margin-bottom:{after / 15:.2f}px"
            line = _parse_optional_ooxml_int(spacing.get(f"{{{W}}}line"))
            if line is not None and spacing.get(f"{{{W}}}lineRule") == "exact":
                paragraph_style += f";line-height:{line / 15:.2f}px"
        indent = ppr.find("w:ind", NS) if ppr is not None else None
        if indent is not None:
            left = _parse_optional_ooxml_int(
                indent.get(f"{{{W}}}left") or indent.get(f"{{{W}}}start")
            )
            first = _parse_optional_ooxml_int(indent.get(f"{{{W}}}firstLine"))
            if left is not None:
                paragraph_style += f";margin-left:{left / 15:.2f}px"
            if first is not None:
                paragraph_style += f";text-indent:{first / 15:.2f}px"
            right = _parse_optional_ooxml_int(
                indent.get(f"{{{W}}}right") or indent.get(f"{{{W}}}end")
            )
            if right is not None:
                paragraph_style += f";margin-right:{right / 15:.2f}px"
        borders = ppr.find("w:pBdr", NS) if ppr is not None else None
        if borders is not None:
            for edge in ("top", "bottom"):
                border = borders.find(f"w:{edge}", NS)
                if border is not None and border.get(f"{{{W}}}val") not in {None, "nil", "none"}:
                    paragraph_style += f";border-{edge}:1px solid #000"
        text_offset = 0
        runs: list[str] = []
        list_prefix = self._list_prefix(ppr)
        if list_prefix:
            runs.append(f'<span class="docx-list-prefix">{escape(list_prefix)} </span>')
        floating: list[str] = []
        rendered_controls: set[tuple[int, int, str]] = set()
        has_vml_entry = bool(paragraph.findall(".//v:rect", NS))
        if not has_vml_entry:
            for start, end, label, field_id in highlights:
                if start == end == 0:
                    runs.append(self._form_control(label, field_id))
                    rendered_controls.add((start, end, field_id))
        for child in paragraph:
            rendered, text_offset, overlays = self._paragraph_child(
                child, text_offset, highlights, rendered_controls
            )
            runs.append(rendered)
            floating.extend(overlays)
        vml_rects = paragraph.findall(".//v:rect", NS)
        vml_field = next(
            (
                item
                for item in highlights
                if item[0] == item[1] == text_offset
                and (item[0], item[1], item[3]) not in rendered_controls
            ),
            None,
        )
        if vml_rects and vml_field:
            floating.append(self._vml_cell_control(vml_rects, vml_field[2], vml_field[3]))
            rendered_controls.add((vml_field[0], vml_field[1], vml_field[3]))
        for start, end, label, field_id in highlights:
            if (
                start == end == text_offset
                and (start, end, field_id) not in rendered_controls
                and not vml_rects
            ):
                runs.append(self._form_control(label, field_id))
                rendered_controls.add((start, end, field_id))
        if floating:
            paragraph_style += ";position:relative"
        rule_width = getattr(self, "_rule_width_px", None)
        if rule_width and any("docx-form-field-on-rule" in part for part in runs):
            runs = [
                f'<span class="docx-preview-rule-line" style="width:{rule_width:.2f}px">'
                f'{"".join(runs)}</span>'
            ]
        if not runs:
            empty_fields = [item for item in highlights if item[0] == item[1] == 0]
            runs.append(
                self._form_control(empty_fields[0][2], empty_fields[0][3])
                if empty_fields
                else "&nbsp;"
            )
        return (
            f'<p class="docx-preview-paragraph" style="{paragraph_style}">'
            f'{"".join(runs)}{"".join(floating)}</p>'
        )

    def _following_rule_width_px(self, paragraph: etree._Element) -> float | None:
        """Width of a centered rule drawn on the next empty paragraph, in preview pixels."""
        nxt = paragraph.getnext()
        if nxt is None or nxt.tag != f"{{{W}}}p" or self._paragraph_text(nxt).strip():
            return None
        ppr = nxt.find("w:pPr", NS)
        if ppr is None:
            return None
        border = ppr.find("w:pBdr/w:bottom", NS)
        if border is None or border.get(f"{{{W}}}val") in {None, "nil", "none"}:
            return None
        indent = ppr.find("w:ind", NS)
        left = right = 0
        if indent is not None:
            left = _parse_optional_ooxml_int(
                indent.get(f"{{{W}}}left") or indent.get(f"{{{W}}}start")
            ) or 0
            right = _parse_optional_ooxml_int(
                indent.get(f"{{{W}}}right") or indent.get(f"{{{W}}}end")
            ) or 0
        content = getattr(self, "_content_width_px", 0)
        width = content - (left + right) / 15
        if width < 78:
            return None
        return width

    def _paragraph_child(
        self,
        node: etree._Element,
        offset: int,
        highlights: list[tuple[int, int, str, str]],
        rendered_controls: set[tuple[int, int, str]],
    ) -> tuple[str, int, list[str]]:
        if node.tag == f"{{{W}}}r":
            pict = node.find(".//w:pict", NS)
            if pict is not None:
                textboxes = pict.findall(".//w:txbxContent", NS)
                floating_overlays: list[str] = []
                content_length = 0
                for textbox in textboxes:
                    shape = pict.find(".//v:shape", {**NS, "v": "urn:schemas-microsoft-com:vml"})
                    shape_style = shape.get("style", "") if shape is not None else ""
                    style = self._vml_position_style(shape_style)
                    inner_parts: list[str] = []
                    inner_offset = offset + content_length
                    for inner_paragraph in textbox.findall("w:p", NS):
                        inner, inner_offset = self._textbox_paragraph(
                            inner_paragraph, inner_offset, highlights, rendered_controls
                        )
                        inner_parts.append(inner)
                    content_length += inner_offset - (offset + content_length)
                    floating_overlays.append(
                        f'<div class="docx-preview-floating" style="{style}">{"".join(inner_parts)}</div>'
                    )
                return "", offset + content_length, floating_overlays
            run_html, next_offset = self._run_html(node, offset, highlights, rendered_controls)
            return run_html, next_offset, []
        if node.tag == f"{{{W}}}tab":
            return "&emsp;", offset + 1, []
        if node.tag in {f"{{{W}}}br", f"{{{W}}}cr"}:
            return "<br>", offset + 1, []
        rendered_parts: list[str] = []
        nested_overlays: list[str] = []
        for child in node:
            part, offset, child_overlays = self._paragraph_child(
                child, offset, highlights, rendered_controls
            )
            rendered_parts.append(part)
            nested_overlays.extend(child_overlays)
        return "".join(rendered_parts), offset, nested_overlays

    def _textbox_paragraph(
        self,
        paragraph: etree._Element,
        offset: int,
        highlights: list[tuple[int, int, str, str]],
        rendered_controls: set[tuple[int, int, str]],
    ) -> tuple[str, int]:
        alignment = paragraph.find("w:pPr/w:jc", NS)
        align = alignment.get(f"{{{W}}}val") if alignment is not None else "left"
        css_align = {"center": "center", "right": "right", "both": "justify"}.get(
            align or "", "left"
        )
        parts: list[str] = []
        for run in paragraph.findall("w:r", NS):
            rendered, offset = self._run_html(run, offset, highlights, rendered_controls)
            parts.append(rendered)
        return (
            f'<p class="docx-preview-paragraph" style="text-align:{css_align}">{"".join(parts)}</p>',
            offset,
        )

    def _vml_position_style(self, source: str) -> str:
        style = ["position:absolute", "z-index:2", "overflow:hidden"]
        for key in ("margin-left", "margin-top", "width", "height"):
            match = re.search(rf"(?:^|;){key}:\s*(-?[0-9.]+)(pt|px|in|cm)", source)
            if match:
                value, unit = match.groups()
                style.append(f"{key}:{value}{unit}")
        return ";".join(style)

    def _init_numbering(
        self,
        numbering_root: etree._Element | None,
        styles_root: etree._Element | None,
    ) -> None:
        self._num_levels: dict[str, dict[str, tuple[str, str, int]]] = {}
        self._style_numpr: dict[str, tuple[str, str]] = {}
        self._list_counters: dict[tuple[str, str], int] = {}

        if styles_root is not None:
            raw_styles: dict[str, tuple[str | None, str | None, str | None]] = {}
            for style in styles_root.findall("w:style", NS):
                style_id = style.get(f"{{{W}}}styleId")
                if not style_id:
                    continue
                based_on_el = style.find("w:basedOn", NS)
                based_on = based_on_el.get(f"{{{W}}}val") if based_on_el is not None else None
                num_pr = style.find("w:pPr/w:numPr", NS)
                num_id = None
                ilvl = None
                if num_pr is not None:
                    num_el = num_pr.find("w:numId", NS)
                    lvl_el = num_pr.find("w:ilvl", NS)
                    num_id = num_el.get(f"{{{W}}}val") if num_el is not None else None
                    ilvl = lvl_el.get(f"{{{W}}}val") if lvl_el is not None else None
                raw_styles[style_id] = (num_id, ilvl, based_on)

            for style_id in raw_styles:
                cur: str | None = style_id
                seen: set[str] = set()
                while cur and cur not in seen and cur in raw_styles:
                    seen.add(cur)
                    num_id, ilvl, based_on = raw_styles[cur]
                    if num_id:
                        self._style_numpr[style_id] = (num_id, ilvl or "0")
                        break
                    cur = based_on

        if numbering_root is None:
            return
        abstracts: dict[str, dict[str, tuple[str, str, int]]] = {}
        for abstract in numbering_root.findall("w:abstractNum", NS):
            aid = abstract.get(f"{{{W}}}abstractNumId")
            if not aid:
                continue
            levels: dict[str, tuple[str, str, int]] = {}
            for lvl in abstract.findall("w:lvl", NS):
                ilvl = lvl.get(f"{{{W}}}ilvl") or "0"
                fmt_el = lvl.find("w:numFmt", NS)
                txt_el = lvl.find("w:lvlText", NS)
                start_el = lvl.find("w:start", NS)
                num_fmt = (fmt_el.get(f"{{{W}}}val") if fmt_el is not None else None) or "decimal"
                lvl_text = (txt_el.get(f"{{{W}}}val") if txt_el is not None else None) or "%1."
                start = _parse_ooxml_int(
                    start_el.get(f"{{{W}}}val") if start_el is not None else None, 1
                )
                levels[ilvl] = (num_fmt, lvl_text, start)
            abstracts[aid] = levels

        for num in numbering_root.findall("w:num", NS):
            num_id = num.get(f"{{{W}}}numId")
            aid_el = num.find("w:abstractNumId", NS)
            aid = aid_el.get(f"{{{W}}}val") if aid_el is not None else None
            if not num_id or not aid or aid not in abstracts:
                continue
            resolved = dict(abstracts[aid])
            for override in num.findall("w:lvlOverride", NS):
                ilvl = override.get(f"{{{W}}}ilvl") or "0"
                start_ov = override.find("w:startOverride", NS)
                if start_ov is not None and ilvl in resolved:
                    fmt, txt, _ = resolved[ilvl]
                    resolved[ilvl] = (
                        fmt,
                        txt,
                        _parse_ooxml_int(start_ov.get(f"{{{W}}}val"), 1),
                    )
            self._num_levels[num_id] = resolved

    def _list_prefix(self, ppr: etree._Element | None) -> str:
        if ppr is None:
            return ""
        num_id: str | None = None
        ilvl = "0"
        num_pr = ppr.find("w:numPr", NS)
        if num_pr is not None:
            num_el = num_pr.find("w:numId", NS)
            lvl_el = num_pr.find("w:ilvl", NS)
            num_id = num_el.get(f"{{{W}}}val") if num_el is not None else None
            if lvl_el is not None and lvl_el.get(f"{{{W}}}val") is not None:
                ilvl = lvl_el.get(f"{{{W}}}val") or "0"
        if num_id is None:
            style_el = ppr.find("w:pStyle", NS)
            style_id = style_el.get(f"{{{W}}}val") if style_el is not None else None
            if style_id and style_id in self._style_numpr:
                num_id, ilvl = self._style_numpr[style_id]
        if not num_id or num_id == "0":
            return ""
        levels = self._num_levels.get(num_id)
        if not levels or ilvl not in levels:
            return ""
        num_fmt, lvl_text, start = levels[ilvl]
        key = (num_id, ilvl)
        current = (
            self._list_counters[key] + 1 if key in self._list_counters else start
        )
        self._list_counters[key] = current
        try:
            cur_int = int(ilvl)
        except ValueError:
            cur_int = 0
        for other_num, other_lvl in list(self._list_counters):
            if other_num == num_id:
                try:
                    if int(other_lvl) > cur_int:
                        del self._list_counters[(other_num, other_lvl)]
                except ValueError:
                    pass
        if num_fmt == "none":
            return ""
        if num_fmt == "bullet":
            if lvl_text in {"-", "–", "•", "o", "▪"}:
                return lvl_text
            return "•"
        rendered = lvl_text
        for lvl_idx in range(cur_int + 1):
            lvl_key = str(lvl_idx)
            if lvl_key in levels:
                fmt_i, _, start_i = levels[lvl_key]
                val_i = self._list_counters.get((num_id, lvl_key), start_i)
                rendered = rendered.replace(
                    f"%{lvl_idx + 1}", _format_list_counter(val_i, fmt_i)
                )
        return rendered

    def _run_html(
        self,
        run: etree._Element,
        offset: int,
        highlights: list[tuple[int, int, str, str]],
        rendered_controls: set[tuple[int, int, str]],
    ) -> tuple[str, int]:
        properties = run.find("w:rPr", NS)
        bold = _is_rpr_toggle_enabled(properties, "w:b")
        italic = _is_rpr_toggle_enabled(properties, "w:i")
        underline = _is_rpr_toggle_enabled(properties, "w:u", {"none", "0", "false", "off"})
        styles = []
        if properties is not None:
            size = properties.find("w:sz", NS)
            color = properties.find("w:color", NS)
            raw_size = _parse_optional_ooxml_int(size.get(f"{{{W}}}val")) if size is not None else None
            if raw_size is not None:
                styles.append(f"font-size:{raw_size / 2:g}pt")
            raw_color = color.get(f"{{{W}}}val") if color is not None else None
            if isinstance(raw_color, str) and re.fullmatch(r"[0-9a-fA-F]{6}", raw_color):
                styles.append(f"color:#{raw_color}")
            caps = properties.find("w:caps", NS)
            if caps is not None and caps.get(f"{{{W}}}val") not in {"0", "false", "off"}:
                styles.append("text-transform:uppercase")
        values: list[str] = []
        for node in run.iter():
            if node.tag == f"{{{W}}}t":
                source = node.text or ""
                values.append(self._highlight_text(source, offset, highlights, rendered_controls))
                offset += len(source)
            elif node.tag == f"{{{W}}}tab":
                has_empty_field_here = any(
                    start == end == offset and (start, end, field_id) in rendered_controls
                    for start, end, _, field_id in highlights
                )
                if not has_empty_field_here:
                    values.append(self._highlight_text("\t", offset, highlights, rendered_controls))
                offset += 1
            elif node.tag in {f"{{{W}}}br", f"{{{W}}}cr"}:
                values.append("<br>")
                offset += 1
            elif node.tag == f"{{{W}}}sym":
                source = self._symbol_text(node)
                values.append(self._highlight_text(source, offset, highlights, rendered_controls))
                offset += len(source)
        content = "".join(values)
        if bold:
            content = f"<strong>{content}</strong>"
        if italic:
            content = f"<em>{content}</em>"
        if underline:
            content = f"<u>{content}</u>"
        if styles:
            content = f'<span style="{";".join(styles)}">{content}</span>'
        return content, offset

    def _highlight_text(
        self,
        text: str,
        offset: int,
        highlights: list[tuple[int, int, str, str]],
        rendered_controls: set[tuple[int, int, str]],
    ) -> str:
        parts: list[str] = []
        position = 0
        for start, end, label, field_id in sorted(highlights):
            if start == end:
                if start < offset or start >= offset + len(text):
                    continue
            elif end <= offset or start >= offset + len(text):
                continue
            local_start = max(0, start - offset)
            local_end = min(len(text), end - offset)
            if local_start < position:
                continue
            parts.append(escape(text[position:local_start]))
            if (start, end, field_id) not in rendered_controls:
                source_fragment = text[local_start:local_end]
                if source_fragment in {"□", "☐", "☑", "☒", "▢", "■"} and end - start > 1:
                    parts.append(self._character_cell_control(label, field_id, end - start))
                elif source_fragment in {"□", "☐", "☑", "☒", "▢", "■"}:
                    parts.append(self._checkbox_control(label, field_id))
                else:
                    parts.append(self._form_control(label, field_id, source_length=end - start))
                rendered_controls.add((start, end, field_id))
            position = local_end
        parts.append(escape(text[position:]))
        return "".join(parts)

    def _form_control(self, label: str, field_id: str, *, source_length: int = 0) -> str:
        area_height = getattr(self, "_area_heights", {}).get(field_id)
        if area_height and (
            field_id in getattr(self, "_long_text_field_ids", set())
            or field_id not in getattr(self, "_known_field_ids", set())
        ):
            return (
                f'<textarea class="docx-form-field docx-form-field-area" data-field-id="{escape(field_id)}" '
                f'aria-label="{escape(label)}" title="{escape(label)}" style="height:{area_height}px"></textarea>'
            )
        area = re.fullmatch(r"preview-area-(\d+)", field_id)
        if area:
            height = int(area.group(1)) * 38
            return (
                f'<textarea class="docx-form-field docx-form-field-area docx-form-field-unlabeled" '
                f'data-field-id="{escape(field_id)}" placeholder="Chưa gắn trường" '
                f'aria-label="{escape(label)}" title="{escape(label)}" style="height:{height}px"></textarea>'
            )
        if field_id in getattr(self, "_long_text_field_ids", set()):
            return (
                f'<textarea class="docx-form-field docx-form-field-area" data-field-id="{escape(field_id)}" '
                f'aria-label="{escape(label)}" title="{escape(label)}" style="height:120px"></textarea>'
            )
        # A blank that is the whole paragraph (signer name, issuing authority) spans
        # the column. An inline blank sitting above a rule uses that rule's width.
        full_line = source_length > 0 and source_length == getattr(self, "_paragraph_text_len", -1)
        on_rule = not full_line and getattr(self, "_rule_width_px", None)
        number_value = bool(
            re.search(r"(?:CMND|CCCD|định danh cá nhân|số điện thoại)", label, flags=re.IGNORECASE)
        )
        if full_line:
            classes = "docx-form-field docx-form-field-line"
            style = ""
        elif on_rule:
            classes = "docx-form-field docx-form-field-on-rule"
            style = ""
        else:
            # Keep the source line's approximate width so the control reads like a
            # blank in the original document instead of repeating its label inside it.
            width = min(280, max(78, (source_length or len(label)) * 7))
            classes = "docx-form-field"
            style = f' style="width:{width}px"'
        return (
            f'<input class="{classes}" type="text" data-field-id="{escape(field_id)}" '
            f"{'inputmode="numeric" maxlength="12" ' if number_value else ''}"
            f'aria-label="{escape(label)}" title="{escape(label)}"{style}>'
        )

    def _checkbox_control(self, label: str, field_id: str) -> str:
        return (
            f'<input class="docx-form-checkbox" type="checkbox" data-field-id="{escape(field_id)}" '
            f'aria-label="{escape(label)}" title="{escape(label)}">'
        )

    def _character_cell_control(self, label: str, field_id: str, count: int) -> str:
        width = min(560, max(110, count * 22))
        return (
            f'<input class="docx-form-field docx-form-field-character-cells" type="text" data-field-id="{escape(field_id)}" '
            f'maxlength="{count}" aria-label="{escape(label)}" title="{escape(label)}" '
            f'style="width:{width}px;--slot-width:22px">'
        )

    def _vml_cell_control(self, shapes: list[etree._Element], label: str, field_id: str) -> str:
        def dimension(shape: etree._Element, key: str, fallback: float) -> float:
            match = re.search(rf"(?:^|;){key}:\s*(-?[0-9.]+)(pt|px|in|cm)", shape.get("style", ""))
            if not match:
                return fallback
            value, unit = match.groups()
            scale = {"pt": 1.0, "px": 0.75, "in": 72.0, "cm": 28.3465}[unit]
            return float(value) * scale

        lefts = [dimension(shape, "margin-left", 0) for shape in shapes]
        tops = [dimension(shape, "margin-top", 0) for shape in shapes]
        widths = [dimension(shape, "width", 24) for shape in shapes]
        heights = [dimension(shape, "height", 17.25) for shape in shapes]
        left, top = min(lefts), min(tops)
        right = max(x + width for x, width in zip(lefts, widths))
        bottom = max(y + height for y, height in zip(tops, heights))
        width, height = right - left, bottom - top
        style = f"position:absolute;z-index:3;left:{left:g}pt;top:{top:g}pt;width:{width:g}pt;height:{height:g}pt;--slot-width:{min(widths):g}pt"
        return (
            f'<input class="docx-form-field docx-form-field-number-cells" type="text" data-field-id="{escape(field_id)}" '
            f'inputmode="numeric" maxlength="{len(shapes)}" aria-label="{escape(label)}" title="{escape(label)}" '
            f'style="{style}">'
        )
