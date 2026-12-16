"""Draw a DOCX skeleton from a resolved preset plan (Decree 30/2020 formatting).

All numbers (page, fonts, sizes, indents, rule lengths) come from the preset's
`core` and `advanced` blocks; nothing here asks a model to guess formatting.
"""

from __future__ import annotations

import re
from dataclasses import replace
from io import BytesIO
from typing import Any, cast

from docx import Document
from docx.document import Document as WordDocument
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Emu, Mm, Pt, RGBColor
from docx.text.paragraph import Paragraph
from docx.text.run import Run

from app.modules.templates.preset_skeletons import (
    LINE_MODE_BOOKMARKS,
    FooterBlock,
    HeaderBlock,
    ParaBlock,
    ParaItem,
    Plan,
)

MARKER_RE = re.compile(r"\{\{[^{}]+\}\}")
# Preset slots use snake_case keys. Anything else stays as a visible {{marker}}.
MARKER_KEY_RE = re.compile(r"^[a-z][a-z0-9_]{0,40}$")
# Shown in place of {{field_key}}. The key itself is a hidden bookmark on this run.
_INLINE_BLANK = "…" * 4
_LINE_BLANK = "…" * 12
PPR_SUCCESSORS = (
    "w:shd", "w:tabs", "w:suppressAutoHyphens", "w:kinsoku", "w:wordWrap", "w:overflowPunct",
    "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN", "w:bidi", "w:adjustRightInd",
    "w:snapToGrid", "w:spacing", "w:ind", "w:contextualSpacing", "w:mirrorIndents",
    "w:suppressOverlap", "w:jc", "w:textDirection", "w:textAlignment", "w:textboxTightWrap",
    "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange",
)  # fmt: skip


def _as_mapping(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _number(value: object) -> float | None:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


class _Context:
    """Preset blocks plus the running state shared by every drawing helper."""

    def __init__(self, document: WordDocument, core: dict[str, Any], advanced: dict[str, Any]):
        self.document = document
        self.core = core
        self.advanced = advanced
        self.default_font = _as_mapping(core.get("font"))
        self.decorations = _as_mapping(advanced.get("decorations"))
        self.bookmark_id = 0
        section = cast(Any, document.sections[0])
        self.text_width_emu = int(section.page_width) - int(section.left_margin) - int(
            section.right_margin
        )

    def style(self, role: str, *, fit_national: bool = False) -> dict[str, Any]:
        core = _fit_national_header(self.core) if fit_national else self.core
        return _role_style(role, core, self.advanced)


def render_plan(plan: Plan, core: dict[str, Any], advanced: dict[str, Any]) -> bytes:
    document = Document()
    _apply_page_format(document, core)
    context = _Context(document, core, advanced)
    _apply_default_font(document, context.default_font)
    layout = _as_mapping(advanced.get("layout"))
    page_rules = _as_mapping(advanced.get("page_rules"))
    first_page_only = page_rules.get("first_page_only")
    address_blocks: list[ParaBlock] = []
    for block in plan.blocks:
        if (
            isinstance(block, ParaBlock)
            and block.items
            and all(item.role == "dia_chi_co_quan" for item in block.items)
            and isinstance(first_page_only, list)
            and "dia_chi_co_quan" in first_page_only
        ):
            address_blocks.append(block)
        elif isinstance(block, HeaderBlock):
            _draw_header(context, block, as_table=_is_table(layout.get("header")))
        elif isinstance(block, FooterBlock):
            _draw_footer(context, block, as_table=_is_table(layout.get("footer")))
        else:
            _draw_paragraphs(context, block)
    if address_blocks:
        _draw_first_page_address(context, address_blocks)
    if plan.page_number:
        _apply_page_number(document, context, page_rules)
    _apply_page_number_start(document)
    _apply_header_distance(document, context)
    stream = BytesIO()
    document.save(stream)
    return stream.getvalue()


def _draw_first_page_address(context: _Context, blocks: list[ParaBlock]) -> None:
    """Render the address footer into the first-page footer only (ND30 PL I, III.4)."""
    section = context.document.sections[0]
    section.different_first_page_header_footer = True
    footer = section.first_page_footer
    footer.is_linked_to_previous = False
    drew_rule = False
    for block in blocks:
        for item in block.items:
            paragraph = (
                footer.paragraphs[0]
                if not footer.paragraphs[0].text and not footer.paragraphs[0].runs
                else footer.add_paragraph()
            )
            _write_item(context, paragraph, item, width_emu=context.text_width_emu)
            if not drew_rule:
                if not _has_border(paragraph, "top"):
                    _set_border(paragraph, "top")
                drew_rule = True


def _apply_page_number_start(document: WordDocument) -> None:
    sect_pr = document.sections[0]._sectPr
    if sect_pr.find(qn("w:pgNumType")) is not None:
        return
    element = OxmlElement("w:pgNumType")
    element.set(qn("w:start"), "1")
    cols = sect_pr.find(qn("w:cols"))
    if cols is not None:
        cols.addprevious(element)
    else:
        sect_pr.append(element)


def _apply_header_distance(document: WordDocument, context: _Context) -> None:
    """Centre the page-number line vertically inside the top margin."""
    section = document.sections[0]
    size = _number(context.style("so_trang").get("size")) or 13
    top = int(section.top_margin or 0)
    distance = max(0, round(top / 2 - Pt(size * 1.2 / 2)))
    section.header_distance = Emu(distance)


def _is_table(layout: object) -> bool:
    return _as_mapping(layout).get("type") == "borderless_table"


# ----- blocks ---------------------------------------------------------------------


def _draw_header(context: _Context, block: HeaderBlock, *, as_table: bool) -> None:
    if not as_table:
        for row in block.rows:
            for cell in row:
                for item in cell:
                    paragraph = context.document.add_paragraph()
                    _write_item(context, paragraph, item, width_emu=context.text_width_emu)
        return
    table, widths = _add_borderless_table(context, len(block.rows), block.columns)
    for row_index, row in enumerate(block.rows):
        for cell_index, items in enumerate(row[: len(widths)]):
            cell = table.cell(row_index, cell_index)
            cell_width = widths[cell_index]
            fit_national = _needs_national_fit(context, items, cell_width)
            for item in items:
                paragraph = _cell_paragraph(cell)
                _write_item(
                    context,
                    paragraph,
                    item,
                    width_emu=cell_width,
                    fit_national=fit_national,
                    in_cell=cell,
                )


def _draw_footer(context: _Context, block: FooterBlock, *, as_table: bool) -> None:
    if not as_table:
        for item in (*block.left, *block.right):
            _write_footer_item(context, context.document.add_paragraph(), item, block)
        return
    table, widths = _add_borderless_table(context, 1, block.columns)
    for cell_index, items in enumerate((block.left, block.right)):
        cell = table.cell(0, cell_index)
        for item in items:
            _write_footer_item(
                context, _cell_paragraph(cell), item, block, width_emu=widths[cell_index]
            )


def _write_footer_item(
    context: _Context,
    paragraph: Paragraph,
    item: ParaItem,
    block: FooterBlock,
    *,
    width_emu: int | None = None,
) -> None:
    if item.role == "ho_ten":
        size = _number(context.style("ho_ten").get("size")) or 14
        item = replace(item, space_before_pt=block.signature_lines * size * 1.2)
    _write_item(context, paragraph, item, width_emu=width_emu or context.text_width_emu)


def _draw_paragraphs(context: _Context, block: ParaBlock) -> None:
    for index, item in enumerate(block.items):
        if index == 0 and block.space_before_one_line:
            size = _number(context.style(item.role).get("size")) or 14
            item = replace(item, space_before_pt=max(item.space_before_pt or 0, size * 1.2))
        _write_item(
            context,
            context.document.add_paragraph(),
            item,
            width_emu=context.text_width_emu,
        )


# ----- paragraphs -----------------------------------------------------------------


def _write_item(
    context: _Context,
    paragraph: Paragraph,
    item: ParaItem,
    *,
    width_emu: int,
    fit_national: bool = False,
    in_cell: Any = None,
) -> None:
    style = context.style(item.role, fit_national=fit_national)
    _apply_paragraph_style(paragraph, style)
    has_marker = bool(MARKER_RE.search(item.text))
    case = style.get("case")
    decoration = _as_mapping(context.decorations.get(item.role))
    rule = _as_mapping(decoration.get("rule_below"))
    if has_marker:
        # Paper forms show a dotted blank. The field key stays in a bookmark the
        # analyzer reads back, so filling still replaces this exact span.
        # A blank that sits above a rule is as long as that rule.
        inline_blank = _blank_matching_rule(style, rule, width_emu) if rule else None
        _write_marked_text(
            context,
            paragraph,
            item.text,
            style,
            caps=case == "upper",
            inline_blank=inline_blank,
        )
    else:
        run = paragraph.add_run(_apply_case(item.text, case))
        _apply_run_style(run, style, context.default_font)
    if item.left_indent_mm is not None:
        paragraph.paragraph_format.left_indent = Mm(item.left_indent_mm)
    if item.block_indent:
        indent = _number(style.get("first_line_indent"))
        if indent is not None:
            paragraph.paragraph_format.left_indent = Mm(indent)
            paragraph.paragraph_format.first_line_indent = Mm(0)
    if item.space_before_pt is not None:
        paragraph.paragraph_format.space_before = Pt(item.space_before_pt)
    if item.mode in LINE_MODE_BOOKMARKS:
        _add_bookmark(context, paragraph, LINE_MODE_BOOKMARKS[item.mode])
    if _as_mapping(decoration.get("rule_above")):
        _set_border(paragraph, "top")
    if rule:
        _add_rule_below(context, item, style, rule, width_emu, in_cell)
    symbol = _as_mapping(decoration.get("symbol_below"))
    if symbol:
        _add_symbol_below(context, symbol, style, in_cell)


def _blank_matching_rule(style: dict[str, Any], rule: dict[str, Any], width_emu: int) -> str:
    """Dotted run whose estimated width meets the rule drawn under a still-empty field."""
    ratio = _number(rule.get("length")) or 1.0
    ratio = min(max(ratio, 1 / 3), 1 / 2)
    line_emu = min(float(width_emu), width_emu * 0.6 * ratio)
    size = _number(style.get("size")) or 13
    if size <= 0:
        return _INLINE_BLANK
    # Times New Roman draws "…" at about one em, so count ems across the rule.
    count = max(len(_INLINE_BLANK), round(line_emu / 12700 / size))
    return "…" * count


def _write_marked_text(
    context: _Context,
    paragraph: Paragraph,
    text: str,
    style: dict[str, Any],
    *,
    caps: bool,
    inline_blank: str | None = None,
) -> None:
    cursor = 0
    for match in MARKER_RE.finditer(text):
        if match.start() > cursor:
            _add_styled_run(context, paragraph, text[cursor : match.start()], style, caps=caps)
        inner = match.group(0)[2:-2].strip()
        if MARKER_KEY_RE.fullmatch(inner):
            blank = (
                _LINE_BLANK
                if not (text[: match.start()].strip() or text[match.end() :].strip())
                else inline_blank or _INLINE_BLANK
            )
            run = _add_styled_run(context, paragraph, blank, style, caps=caps)
            _bookmark_run(context, run, inner)
        else:
            _add_styled_run(context, paragraph, match.group(0), style, caps=caps)
        cursor = match.end()
    if cursor < len(text):
        _add_styled_run(context, paragraph, text[cursor:], style, caps=caps)


def _add_styled_run(
    context: _Context,
    paragraph: Paragraph,
    text: str,
    style: dict[str, Any],
    *,
    caps: bool,
) -> Run:
    run = paragraph.add_run(text)
    _apply_run_style(run, style, context.default_font)
    if caps:
        run.font.all_caps = True
    return run


def _bookmark_run(context: _Context, run: Run, key: str) -> None:
    """Name the dotted run without showing the field key on the page."""
    context.bookmark_id += 1
    start = OxmlElement("w:bookmarkStart")
    start.set(qn("w:id"), str(context.bookmark_id))
    start.set(qn("w:name"), f"docfill_field_{key}_{context.bookmark_id}")
    end = OxmlElement("w:bookmarkEnd")
    end.set(qn("w:id"), str(context.bookmark_id))
    run._r.addprevious(start)
    run._r.addnext(end)


def _add_rule_below(
    context: _Context,
    item: ParaItem,
    style: dict[str, Any],
    rule: dict[str, Any],
    width_emu: int,
    in_cell: Any,
) -> None:
    """Draw a short rule as its own thin paragraph so wrapping text is never narrowed."""
    ratio = _number(rule.get("length")) or 1.0
    has_marker = bool(MARKER_RE.search(item.text))
    if has_marker:
        ratio = min(max(ratio, 1 / 3), 1 / 2)
    if has_marker:
        text_width = width_emu * 0.6  # the Field's text is unknown until it is filled
    else:
        size = _number(style.get("size")) or 13
        text_width = (
            _estimate_text_width_pt(
                item.text, size, bool(style.get("bold")), style.get("case") == "upper"
            )
            * 12700
        )
    line_width = min(float(width_emu), text_width * ratio)
    indent = Emu(max(0, round((width_emu - line_width) / 2)))
    spacer = in_cell.add_paragraph() if in_cell is not None else context.document.add_paragraph()
    spacer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    spacer_format = spacer.paragraph_format
    spacer_format.left_indent = indent
    spacer_format.right_indent = indent
    spacer_format.space_before = Pt(0)
    spacer_format.space_after = Pt(0)
    spacer_format.line_spacing = Pt(3)
    _set_border(spacer, "bottom")
    if has_marker:
        # The filler re-measures the filled line and resizes this rule (see DocxFiller).
        size = _number(style.get("size")) or 13
        extra = (
            f"_w{round(width_emu / 635)}_s{size:g}_b{int(bool(style.get('bold')))}"
            f"_u{int(style.get('case') == 'upper')}_r{round(ratio * 1000)}"
        )
        _add_bookmark(context, spacer, "docfill_rule", extra)


def _add_symbol_below(
    context: _Context, symbol: dict[str, Any], style: dict[str, Any], in_cell: Any
) -> None:
    text = symbol.get("text")
    if not isinstance(text, str) or not text.strip():
        return
    paragraph = in_cell.add_paragraph() if in_cell is not None else context.document.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    paragraph.paragraph_format.space_before = Pt(0)
    paragraph.paragraph_format.space_after = Pt(0)
    run = paragraph.add_run(text)
    symbol_style = {**style, "size": _number(symbol.get("size")) or _number(style.get("size"))}
    if isinstance(symbol.get("bold"), bool):
        symbol_style["bold"] = symbol["bold"]
    symbol_style["italic"] = False
    _apply_run_style(run, symbol_style, context.default_font)

NARROW_CAPITALS = frozenset("IÌÍỈĨỊJ")


def _estimate_text_width_pt(text: str, size: float, bold: bool, upper: bool) -> float:
    total = 0.0
    for char in text:
        if char == " ":
            total += 0.25
        elif char.isdigit():
            total += 0.5
        elif char.isalpha():
            capital = char.isupper() or upper
            if capital and char.upper() in NARROW_CAPITALS:
                total += 0.40 if bold else 0.36
            elif capital:
                total += 0.72 if bold else 0.67
            else:
                total += 0.52 if bold else 0.48
        else:
            total += 0.33
    return total * size


def _has_border(paragraph: Paragraph, edge: str) -> bool:
    properties = paragraph._p.pPr
    if properties is None:
        return False
    borders = properties.find(qn("w:pBdr"))
    return borders is not None and borders.find(qn(f"w:{edge}")) is not None


def _set_border(paragraph: Paragraph, edge: str) -> None:
    properties = paragraph._p.get_or_add_pPr()
    borders = properties.find(qn("w:pBdr"))
    if borders is None:
        borders = OxmlElement("w:pBdr")
        cast(Any, properties).insert_element_before(borders, *PPR_SUCCESSORS)
    border = OxmlElement(f"w:{edge}")
    border.set(qn("w:val"), "single")
    border.set(qn("w:sz"), "8")
    border.set(qn("w:space"), "1")
    border.set(qn("w:color"), "auto")
    borders.append(border)


def _add_bookmark(context: _Context, paragraph: Paragraph, name: str, extra: str = "") -> None:
    context.bookmark_id += 1
    start = OxmlElement("w:bookmarkStart")
    start.set(qn("w:id"), str(context.bookmark_id))
    start.set(qn("w:name"), f"{name}_{context.bookmark_id}{extra}")
    end = OxmlElement("w:bookmarkEnd")
    end.set(qn("w:id"), str(context.bookmark_id))
    element = paragraph._p
    position = 1 if element.pPr is not None else 0
    element.insert(position, start)
    element.append(end)


def _cell_paragraph(cell: Any) -> Paragraph:
    paragraph = cast(Paragraph, cell.paragraphs[0])
    if paragraph.text or paragraph.runs:
        paragraph = cast(Paragraph, cell.add_paragraph())
    return paragraph


# ----- page, tables, fonts --------------------------------------------------------


def _apply_page_number(document: WordDocument, context: _Context, rules: dict[str, Any]) -> None:
    page_number = _as_mapping(rules.get("page_number"))
    section = document.sections[0]
    if page_number.get("show_on_first_page") is False:
        section.different_first_page_header_footer = True
    paragraphs = [section.header.paragraphs[0]]
    show_first = page_number.get("show_on_first_page") is not False
    if section.different_first_page_header_footer and show_first:
        paragraphs.append(section.first_page_header.paragraphs[0])
    for paragraph in paragraphs:
        _write_page_number(paragraph, context, page_number)


def _write_page_number(
    paragraph: Paragraph, context: _Context, page_number: dict[str, Any]
) -> None:
    style = context.style("so_trang")
    _apply_paragraph_style(paragraph, style)
    paragraph.alignment = {
        "header_left": WD_ALIGN_PARAGRAPH.LEFT,
        "header_right": WD_ALIGN_PARAGRAPH.RIGHT,
    }.get(str(page_number.get("position")), WD_ALIGN_PARAGRAPH.CENTER)
    run = paragraph.add_run()
    _apply_run_style(run, style, context.default_font)
    for kind, text in (("begin", None), (None, "PAGE"), ("end", None)):
        if kind is not None:
            element = OxmlElement("w:fldChar")
            element.set(qn("w:fldCharType"), kind)
        else:
            element = OxmlElement("w:instrText")
            element.set(qn("xml:space"), "preserve")
            element.text = text
        run._r.append(element)


def _font_settings(core: dict[str, Any]) -> dict[str, Any]:
    return _as_mapping(core.get("font"))


def _needs_national_fit(context: _Context, items: list[ParaItem], width_emu: int) -> bool:
    """Step down national header sizes only when the configured font size would wrap."""
    for item in items:
        if item.role not in {"quoc_hieu", "tieu_ngu"} or MARKER_RE.search(item.text):
            continue
        style = context.style(item.role, fit_national=False)
        size = _number(style.get("size")) or 13
        estimated_emu = (
            _estimate_text_width_pt(
                item.text, size, bool(style.get("bold")), style.get("case") == "upper"
            )
            * 12700
        )
        if estimated_emu > width_emu:
            return True
    return False


def _fit_national_header(core: dict[str, Any]) -> dict[str, Any]:
    """Use the preset's smallest allowed national header sizes inside the header table.

    The header column is too narrow for the default size, which wraps the Quốc hiệu.
    """
    styles = dict(_as_mapping(core.get("styles")))
    for role in ("quoc_hieu", "tieu_ngu"):
        style = _as_mapping(styles.get(role))
        allowed = style.get("size_allowed")
        if not isinstance(allowed, list):
            continue
        sizes = [size for size in (_number(item) for item in allowed) if size is not None]
        if sizes:
            styles[role] = {**style, "size": min(sizes)}
    return {**core, "styles": styles}


def _apply_page_format(document: WordDocument, core: dict[str, Any]) -> None:
    page = _as_mapping(core.get("page"))
    section = document.sections[0]
    if page.get("size") == "A4":
        section.page_width = Mm(210)
        section.page_height = Mm(297)
    if page.get("orientation") == "landscape":
        section.orientation = WD_ORIENT.LANDSCAPE
        section.page_width = Mm(297)
        section.page_height = Mm(210)
    elif page.get("orientation") == "portrait":
        section.orientation = WD_ORIENT.PORTRAIT
    margins = _as_mapping(page.get("margin"))
    for key, attribute in (
        ("top", "top_margin"),
        ("bottom", "bottom_margin"),
        ("left", "left_margin"),
        ("right", "right_margin"),
    ):
        value = _number(margins.get(key))
        if value is not None:
            setattr(section, attribute, Mm(value))


def _add_borderless_table(
    context: _Context, rows: int, columns: object
) -> tuple[Any, list[int]]:
    column_count = len(columns) if isinstance(columns, list) and len(columns) >= 2 else 2
    table = context.document.add_table(rows=max(rows, 1), cols=column_count)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    ratios: list[float] = [1.0] * column_count
    if isinstance(columns, list) and len(columns) == column_count:
        parsed = [_number(value) for value in columns]
        if all(ratio is not None and ratio > 0 for ratio in parsed):
            ratios = [cast(float, ratio) for ratio in parsed]
    total_ratio = sum(ratios)
    widths = [round(context.text_width_emu * ratio / total_ratio) for ratio in ratios]
    for index, width in enumerate(widths):
        table.columns[index].width = Emu(width)
        for row in range(len(table.rows)):
            table.cell(row, index).width = Emu(width)
    table_properties = cast(Any, table._tbl).tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        border = OxmlElement(f"w:{edge}")
        border.set(qn("w:val"), "nil")
        borders.append(border)
    table_properties.append(borders)
    margins = OxmlElement("w:tblCellMar")
    for edge in ("left", "right"):
        margin = OxmlElement(f"w:{edge}")
        margin.set(qn("w:w"), "0")
        margin.set(qn("w:type"), "dxa")
        margins.append(margin)
    table_properties.append(margins)
    return table, widths


def _reset_doc_defaults(document: WordDocument, family: object) -> None:
    """Remove python-docx template defaults (after=8pt, 1.08 spacing, theme fonts)."""
    defaults = document.styles.element.find(qn("w:docDefaults"))
    if defaults is None:
        return
    paragraph_defaults = defaults.find(qn("w:pPrDefault"))
    if paragraph_defaults is not None:
        defaults.remove(paragraph_defaults)
    paragraph_defaults = OxmlElement("w:pPrDefault")
    properties = OxmlElement("w:pPr")
    spacing = OxmlElement("w:spacing")
    spacing.set(qn("w:after"), "0")
    spacing.set(qn("w:line"), "240")
    spacing.set(qn("w:lineRule"), "auto")
    properties.append(spacing)
    paragraph_defaults.append(properties)
    defaults.append(paragraph_defaults)
    fonts = defaults.find(qn("w:rPrDefault") + "/" + qn("w:rPr") + "/" + qn("w:rFonts"))
    if fonts is not None:
        for attribute in list(fonts.attrib):
            if "Theme" in attribute:
                del fonts.attrib[attribute]
        if isinstance(family, str) and family:
            for name in ("ascii", "hAnsi", "cs", "eastAsia"):
                fonts.set(qn(f"w:{name}"), family)


def _set_rfonts(r_pr: Any, family: str) -> None:
    fonts = r_pr.find(qn("w:rFonts"))
    if fonts is None:
        fonts = OxmlElement("w:rFonts")
        r_pr.insert(0, fonts)
    for attribute in list(fonts.attrib):
        if "Theme" in attribute:
            del fonts.attrib[attribute]
    for slot in ("ascii", "hAnsi", "cs", "eastAsia"):
        fonts.set(qn(f"w:{slot}"), family)


def _apply_default_font(document: WordDocument, settings: dict[str, Any]) -> None:
    _reset_doc_defaults(document, settings.get("family"))
    normal_style = cast(Any, document.styles["Normal"])
    normal = normal_style.font
    family = settings.get("family")
    if isinstance(family, str) and family:
        normal.name = family
        _set_rfonts(normal_style.element.get_or_add_rPr(), family)
    color = settings.get("color")
    if isinstance(color, str) and len(color) == 6:
        try:
            normal.color.rgb = RGBColor.from_string(color)
        except ValueError:
            pass


def _role_style(role: str, core: dict[str, Any], advanced: dict[str, Any]) -> dict[str, Any]:
    style: dict[str, Any] = {}
    for block in (_as_mapping(core.get("styles")), _as_mapping(advanced.get("styles"))):
        style.update(_as_mapping(block.get(role)))
    return style


def _apply_case(text: str, value: object) -> str:
    return text.upper() if value == "upper" else text


def _apply_paragraph_style(paragraph: Paragraph, style: dict[str, Any]) -> None:
    alignment_name = style.get("align")
    alignment = (
        {
            "left": WD_ALIGN_PARAGRAPH.LEFT,
            "center": WD_ALIGN_PARAGRAPH.CENTER,
            "right": WD_ALIGN_PARAGRAPH.RIGHT,
            "justify": WD_ALIGN_PARAGRAPH.JUSTIFY,
        }.get(alignment_name)
        if isinstance(alignment_name, str)
        else None
    )
    if alignment is not None:
        paragraph.alignment = alignment
    first_line_indent = _number(style.get("first_line_indent"))
    if first_line_indent is not None:
        paragraph.paragraph_format.first_line_indent = Mm(first_line_indent)
    for setting, attribute in (
        ("space_before_pt", "space_before"),
        ("space_after_pt", "space_after"),
    ):
        value = _number(style.get(setting))
        if value is not None:
            setattr(paragraph.paragraph_format, attribute, Pt(value))
    line_spacing = _number(style.get("line_spacing"))
    if line_spacing is not None:
        paragraph.paragraph_format.line_spacing = line_spacing


def _apply_run_style(run: Run, style: dict[str, Any], default_font: dict[str, Any]) -> None:
    font = run.font
    family = style.get("family", default_font.get("family"))
    if isinstance(family, str) and family:
        font.name = family
        _set_rfonts(run._r.get_or_add_rPr(), family)
    size = _number(style.get("size"))
    if size is not None:
        font.size = Pt(size)
    for setting in ("bold", "italic"):
        value = style.get(setting)
        if isinstance(value, bool):
            setattr(font, setting, value)
    color = style.get("color", default_font.get("color"))
    if isinstance(color, str) and len(color) == 6:
        try:
            font.color.rgb = RGBColor.from_string(color)
        except ValueError:
            pass
