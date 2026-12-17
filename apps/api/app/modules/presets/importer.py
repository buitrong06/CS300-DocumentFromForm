"""Read a sample DOCX into a draft FormattingPreset (UC-A01) without any LLM call.

Every value is read from the file's own XML and is paired with the paragraph it came from,
so the creator can review it. Paragraph roles come from deterministic Vietnamese patterns
(`Căn cứ`, `Kính gửi`, `Nơi nhận`, ...) and position; anything uncertain is flagged instead of
guessed. Nothing is saved here.
"""

from __future__ import annotations

import hashlib
import re
import unicodedata
import zipfile
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import PurePath
from typing import Any, cast

from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph
from lxml import etree
from pydantic import BaseModel, ConfigDict

from app.modules.templates.preset_skeletons import DEFAULT_VARIANTS
from app.shared.docx_zip import validate_docx_zip


class PresetImportError(ValueError):
    """The uploaded file cannot be read as a DOCX sample."""


def _xml_int(value: Any, what: str = "giá trị") -> int:
    """Parse an OOXML integer attribute, tolerating values like "28.0"."""
    try:
        return int(float(value))
    except (TypeError, ValueError, OverflowError) as exc:
        raise PresetImportError(f"File DOCX có {what} không hợp lệ: {value!r}") from exc


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ImportFlag(StrictModel):
    path: str
    level: str  # "missing" | "uncertain" | "info"
    message: str


class PresetImportView(StrictModel):
    filename: str
    sha256: str
    suggested_name: str
    core: dict[str, Any]
    advanced: dict[str, Any]
    evidence: dict[str, Any]
    flags: list[ImportFlag]
    unsupported: list[str]
    detected_roles: list[str]
    missing_roles: list[str]


EMU_PER_MM = 36000
EXPECTED_ROLES = [
    "quoc_hieu",
    "tieu_ngu",
    "co_quan_ban_hanh",
    "so_ky_hieu",
    "dia_danh_ngay",
    "ten_loai",
    "trich_yeu",
    "can_cu",
    "body",
    "kinh_gui",
    "noi_nhan_label",
    "noi_nhan_item",
    "chuc_vu",
    "ho_ten",
]
ADVANCED_STYLE_ROLES = {"phu_luc_label"}
STATIC_UNSUPPORTED = [
    "Quy tắc chữ và dấu câu (text_rules, patterns) không đọc được từ một file DOCX; "
    "chọn preset gốc để kế thừa hoặc bổ sung sau.",
    "Chữ ký và dấu đỏ chồng lên trang (signing_overlays) chưa được renderer hỗ trợ.",
    "Tiêu chí ngữ nghĩa và mục tự kiểm tra (unruled) thuộc giai đoạn LLM; "
    "chỉ kế thừa từ preset gốc.",
    "Khung từng loại văn bản (document_types) lấy từ preset gốc hoặc bộ khung mặc định.",
]
PAPER_SIZES = {
    "A4": (210.0, 297.0),
    "A3": (297.0, 420.0),
    "A5": (148.0, 210.0),
    "Letter": (215.9, 279.4),
}


def fold(text: str) -> str:
    """Lowercase ASCII form used to match Vietnamese labels regardless of accents."""
    text = unicodedata.normalize("NFD", text.replace("đ", "d").replace("Đ", "D"))
    text = "".join(char for char in text if unicodedata.category(char) != "Mn")
    return re.sub(r"\s+", " ", text).strip().lower()


TYPE_NAMES = {fold(name) for name, _ in DEFAULT_VARIANTS.values()} | {
    "quyet dinh",
    "ten loai van ban",
    "nghi quyet",
    "ket luan",
    "bien ban",
    "giay moi",
}

DOAN_NATIONAL_HEADERS = (
    "doan tncs ho chi minh",
    "dang cong san viet nam",
    "hoi sinh vien viet nam",
)
SYMBOL_LINE = re.compile(r"^(\*\s*)+$")


@dataclass
class Item:
    paragraph: Paragraph
    container: str
    order: int
    text: str
    folded: str
    props: dict[str, Any]
    role: str | None = None
    confidence: float = 1.0
    reason: str = ""
    extra_roles: list[str] = field(default_factory=list)


@dataclass
class Defaults:
    size: float | None = None
    family: str | None = None


@dataclass
class Analysis:
    items: list[Item] = field(default_factory=list)
    tables: list[Table] = field(default_factory=list)
    flags: list[ImportFlag] = field(default_factory=list)
    unsupported: list[str] = field(default_factory=list)


def analyze_preset_docx(source: bytes, filename: str) -> PresetImportView:
    try:
        validate_docx_zip(source)
        document = Document(BytesIO(source))
    except Exception as exc:
        raise PresetImportError("The file is not a readable DOCX document") from exc
    if not document.sections:
        raise PresetImportError("The DOCX file has no page layout to read")

    analysis = Analysis()
    theme_fonts = _theme_fonts(source)
    defaults = _defaults(document, theme_fonts)
    theme_references = _theme_font_references(document)
    if defaults.family is None and theme_fonts:
        for theme_key in ("minorHAnsi", "majorHAnsi", "minorEastAsia", "majorEastAsia"):
            if theme_key in theme_references and theme_key in theme_fonts:
                defaults.family = theme_fonts[theme_key]
                break
    if theme_references and not theme_fonts:
        analysis.flags.append(
            ImportFlag(
                path="core.font.family",
                level="uncertain",
                message=(
                    "File tham chiếu phông qua theme nhưng không có theme1.xml; "
                    "phông mặc định không thể xác định chắc chắn."
                ),
            )
        )
        analysis.unsupported.append(
            "Phông khai báo qua theme nhưng thiếu theme1.xml; cần kiểm tra lại khi xuất bản."
        )
    elif theme_references:
        analysis.flags.append(
            ImportFlag(
                path="core.font.family",
                level="info",
                message=(
                    "Phông được resolve từ theme1.xml; hãy kiểm tra vì theme có thể phụ thuộc "
                    "vào bộ font của máy mở file."
                ),
            )
        )
    _collect(document, defaults, analysis)
    if not any(item.text for item in analysis.items):
        raise PresetImportError("The DOCX file has no text to read formatting from")

    section = document.sections[0]
    text_width_mm = (
        int(section.page_width or 0)
        - int(section.left_margin or 0)
        - int(section.right_margin or 0)
    ) / EMU_PER_MM
    _classify(analysis.items)
    _assign_structure(analysis.items)
    _assign_body(analysis.items, analysis.flags)

    evidence: dict[str, Any] = {
        "source": {
            "kind": "docx",
            "ref": {"section": filename},
            "locator": "file",
            "quote": "",
            "confidence": 1.0,
            "extracted_by": "rule",
            "review": "unreviewed",
            "sha256": hashlib.sha256(source).hexdigest(),
        }
    }
    page = _page(document, analysis, evidence)
    font = _font(analysis, defaults, evidence)
    styles, advanced_styles = _styles(analysis, evidence)
    advanced: dict[str, Any] = {}
    if advanced_styles:
        advanced["styles"] = advanced_styles
    decorations = _decorations(analysis, text_width_mm, evidence)
    if decorations:
        advanced["decorations"] = decorations
    layout = _layout(analysis)
    if layout:
        advanced["layout"] = layout
        evidence["advanced.layout"] = _doc_evidence("Bảng đầu trang/chân trang của file", 0.7)
    page_rules = _page_rules(document, analysis, evidence)
    if page_rules:
        advanced["page_rules"] = page_rules
    number_style = _number_style(analysis, evidence)
    if number_style:
        advanced["document_number"] = number_style
    _detect_unsupported(document, analysis)

    detected = sorted(
        {
            role
            for item in analysis.items
            for role in ([item.role] if item.role else []) + item.extra_roles
        }
    )
    missing = [role for role in EXPECTED_ROLES if role not in detected]
    for role in missing:
        analysis.flags.append(
            ImportFlag(
                path=f"core.styles.{role}",
                level="missing",
                message="Không tìm thấy trong file; dùng giá trị của preset gốc nếu chọn.",
            )
        )
    return PresetImportView(
        filename=filename,
        sha256=hashlib.sha256(source).hexdigest(),
        suggested_name=_suggested_name(filename),
        core={"page": page, "font": font, "styles": styles},
        advanced=advanced,
        evidence=evidence,
        flags=analysis.flags,
        unsupported=[*STATIC_UNSUPPORTED, *analysis.unsupported],
        detected_roles=detected,
        missing_roles=missing,
    )


def _suggested_name(filename: str) -> str:
    stem = PurePath(filename).stem.replace("_", " ").replace("-", " ")
    return re.sub(r"\s+", " ", stem).strip() or "Preset từ DOCX"


# ----- reading the file --------------------------------------------------------------


def _defaults(document: Any, theme_fonts: dict[str, str] | None = None) -> Defaults:
    defaults = Defaults()
    styles_element = document.styles.element
    size = styles_element.find(
        f"{qn('w:docDefaults')}/{qn('w:rPrDefault')}/{qn('w:rPr')}/{qn('w:sz')}"
    )
    if size is not None and size.get(qn("w:val")):
        defaults.size = _xml_int(size.get(qn("w:val")), "cỡ chữ mặc định") / 2
    fonts = styles_element.find(
        f"{qn('w:docDefaults')}/{qn('w:rPrDefault')}/{qn('w:rPr')}/{qn('w:rFonts')}"
    )
    if fonts is not None:
        defaults.family = fonts.get(qn("w:ascii")) or fonts.get(qn("w:hAnsi"))
        if defaults.family is None and theme_fonts:
            theme_key = fonts.get(qn("w:asciiTheme")) or fonts.get(qn("w:hAnsiTheme"))
            defaults.family = theme_fonts.get(theme_key or "")
    return defaults


def _theme_font_references(document: Any) -> set[str]:
    references: set[str] = set()
    for root in (document.element, document.styles.element):
        for element in root.iter():
            for attribute, value in element.attrib.items():
                if attribute.endswith("asciiTheme") or attribute.endswith("hAnsiTheme"):
                    references.add(value)
    return references


def _theme_fonts(source: bytes) -> dict[str, str]:
    try:
        with zipfile.ZipFile(BytesIO(source)) as archive:
            payload = archive.read("word/theme/theme1.xml")
        root = etree.fromstring(payload)
    except (KeyError, zipfile.BadZipFile, etree.XMLSyntaxError):
        return {}
    namespaces = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
    result: dict[str, str] = {}
    for key, path in (
        ("majorEastAsia", "a:themeElements/a:fontScheme/a:majorFont/a:ea"),
        ("majorHAnsi", "a:themeElements/a:fontScheme/a:majorFont/a:latin"),
        ("minorEastAsia", "a:themeElements/a:fontScheme/a:minorFont/a:ea"),
        ("minorHAnsi", "a:themeElements/a:fontScheme/a:minorFont/a:latin"),
    ):
        element = root.find(path, namespaces)
        if element is not None and element.get("typeface"):
            result[key] = element.get("typeface") or ""
    return result


def _collect(document: Any, defaults: Defaults, analysis: Analysis) -> None:
    order = 0
    table_number = 0
    for child in document.element.body.iterchildren():
        if child.tag == qn("w:p"):
            paragraph = Paragraph(child, document)
            items = _paragraph_items(paragraph, "body", order, defaults)
            analysis.items.extend(items)
            order += len(items)
        elif child.tag == qn("w:tbl"):
            table = Table(child, document)
            analysis.tables.append(table)
            seen: set[Any] = set()
            for row_number, row in enumerate(table.rows):
                for cell_number, cell in enumerate(row.cells):
                    if cell._tc in seen:
                        continue
                    seen.add(cell._tc)
                    container = f"t{table_number}r{row_number}c{cell_number}"
                    for paragraph in cell.paragraphs:
                        items = _paragraph_items(paragraph, container, order, defaults)
                        analysis.items.extend(items)
                        order += len(items)
            table_number += 1


def _paragraph_items(
    paragraph: Paragraph, container: str, order: int, defaults: Defaults
) -> list[Item]:
    item = _item(paragraph, container, order, defaults)
    if "\n" not in item.text:
        return [item]
    parts = [part.strip() for part in item.text.splitlines()]
    parts = [part for part in parts if part]
    if not parts:
        return [item]
    return [
        Item(
            paragraph=paragraph,
            container=container,
            order=order + index,
            text=part,
            folded=fold(part),
            props=item.props,
        )
        for index, part in enumerate(parts)
    ]


def _chain(style: Any) -> Iterator[Any]:
    while style is not None:
        yield style
        style = style.base_style


def _paragraph_value(paragraph: Paragraph, name: str) -> Any:
    value = getattr(paragraph.paragraph_format, name)
    if value is not None:
        return value
    for style in _chain(paragraph.style):
        value = getattr(style.paragraph_format, name)
        if value is not None:
            return value
    return None


def _alignment_value(paragraph: Paragraph) -> str | None:
    """Raw `w:jc` of the paragraph or its styles; python-docx rejects values such as `end`."""
    for owner in (paragraph, *_chain(paragraph.style)):
        element = owner._p if isinstance(owner, Paragraph) else owner.element
        jc = element.find(f"{qn('w:pPr')}/{qn('w:jc')}")
        value = jc.get(qn("w:val")) if jc is not None else None
        if value:
            return str(value)
    return None


def _run_value(run: Any, paragraph: Paragraph, name: str) -> Any:
    value = getattr(run.font, name)
    if value is not None:
        return value
    for style in (run.style, *_chain(paragraph.style)):
        if style is None:
            continue
        value = getattr(style.font, name)
        if value is not None:
            return value
    return None


def _majority(counter: Counter[Any]) -> Any:
    return counter.most_common(1)[0][0] if counter else None


def _item(paragraph: Paragraph, container: str, order: int, defaults: Defaults) -> Item:
    text = paragraph.text.strip()
    sizes: Counter[Any] = Counter()
    bold: Counter[Any] = Counter()
    italic: Counter[Any] = Counter()
    families: Counter[Any] = Counter()
    caps: Counter[Any] = Counter()
    for run in paragraph.runs:
        weight = len(run.text.strip())
        if not weight:
            continue
        size = _run_value(run, paragraph, "size")
        points = size.pt if size is not None else defaults.size
        if points is not None:
            sizes[round(points * 2) / 2] += weight
        bold[bool(_run_value(run, paragraph, "bold"))] += weight
        italic[bool(_run_value(run, paragraph, "italic"))] += weight
        caps[bool(_run_value(run, paragraph, "all_caps"))] += weight
        family = _run_value(run, paragraph, "name") or defaults.family
        if family:
            families[family] += weight
    letters = [char for char in text if char.isalpha()]
    typed_upper = bool(letters) and all(char.isupper() for char in letters)
    mixed = [
        name
        for name, counter in (("size", sizes), ("bold", bold), ("italic", italic))
        if len(counter) > 1
    ]
    alignment = _alignment_value(paragraph)
    line_spacing = _paragraph_value(paragraph, "line_spacing")
    first_line = _paragraph_value(paragraph, "first_line_indent")
    left = _paragraph_value(paragraph, "left_indent")
    right = _paragraph_value(paragraph, "right_indent")
    before = _paragraph_value(paragraph, "space_before")
    after = _paragraph_value(paragraph, "space_after")
    props: dict[str, Any] = {
        "size": _majority(sizes),
        "bold": bool(_majority(bold)),
        "italic": bool(_majority(italic)),
        "case": "upper" if typed_upper or _majority(caps) else "normal",
        "align": _alignment_name(alignment),
        "first_line_indent": round(max(int(first_line), 0) / EMU_PER_MM, 1) if first_line else 0,
        "space_before_pt": round(before.pt, 1) if before is not None else 0,
        "space_after_pt": round(after.pt, 1) if after is not None else 0,
        "line_spacing": line_spacing if isinstance(line_spacing, float) else None,
        "line_spacing_exact": line_spacing is not None and not isinstance(line_spacing, float),
        "left_indent_mm": int(left) / EMU_PER_MM if left else 0,
        "right_indent_mm": int(right) / EMU_PER_MM if right else 0,
        "family": _majority(families),
        "families": families,
        "mixed": mixed,
        "weight": sum(sizes.values()),
        "numbered": _is_numbered_paragraph(paragraph),
    }
    return Item(
        paragraph=paragraph,
        container=container,
        order=order,
        text=text,
        folded=fold(text),
        props=props,
    )


def _is_numbered_paragraph(paragraph: Paragraph) -> bool:
    if paragraph._p.find(f"{qn('w:pPr')}/{qn('w:numPr')}") is not None:
        return True
    style = getattr(paragraph, "style", None)
    visited: set[int] = set()
    while style is not None and id(style) not in visited:
        visited.add(id(style))
        element = getattr(style, "element", None)
        if element is not None and element.find(f"{qn('w:pPr')}/{qn('w:numPr')}") is not None:
            return True
        name = (getattr(style, "name", "") or "").casefold()
        if "list number" in name:
            return True
        style = getattr(style, "base_style", None)
    return False


def _alignment_name(alignment: str | None) -> str:
    if alignment is None:
        return "left"
    name = alignment.lower()
    if name in {"left", "start"}:
        return "left"
    if name in {"right", "end"}:
        return "right"
    if name == "center":
        return "center"
    return "justify" if name in {"both", "distribute"} or name.startswith("thai") else "left"


# ----- classifying paragraphs --------------------------------------------------------


def _set_role(item: Item, role: str, confidence: float, reason: str) -> None:
    item.role = role
    item.confidence = confidence
    item.reason = reason


def _classify(items: list[Item]) -> None:
    for item in items:
        if not item.text:
            continue
        folded = item.folded
        centered = item.props["align"] == "center"
        in_body = item.container == "body"
        if "cong hoa xa hoi chu nghia viet nam" in folded or (
            len(folded) < 60 and any(name in folded for name in DOAN_NATIONAL_HEADERS)
        ):
            _set_role(item, "quoc_hieu", 0.98, "Nội dung quốc hiệu")
        elif folded.startswith("doc lap") and "hanh phuc" in folded:
            _set_role(item, "tieu_ngu", 0.98, "Nội dung tiêu ngữ")
        elif re.match(r"^so\s*:", folded):
            _set_role(item, "so_ky_hieu", 0.9, "Bắt đầu bằng “Số:”")
        elif len(folded) < 90 and re.search(r"\bngay\b.*\bthang\b.*\bnam\b", folded):
            _set_role(item, "dia_danh_ngay", 0.8, "Có dạng “ngày … tháng … năm …”")
        elif folded.startswith("v/v"):
            _set_role(item, "trich_yeu_cong_van", 0.9, "Bắt đầu bằng “V/v”")
        elif folded.startswith("ve viec"):
            _set_role(item, "trich_yeu", 0.8, "Bắt đầu bằng “Về việc”")
        elif folded.startswith("can cu"):
            _set_role(item, "can_cu", 0.9, "Bắt đầu bằng “Căn cứ”")
        elif folded.startswith("theo de nghi"):
            _set_role(item, "can_cu", 0.7, "Dòng “Theo đề nghị của” cùng kiểu với Căn cứ")
        elif folded.startswith("kinh gui"):
            _set_role(item, "kinh_gui", 0.9, "Bắt đầu bằng “Kính gửi”")
        elif folded.startswith("noi nhan"):
            _set_role(item, "noi_nhan_label", 0.9, "Bắt đầu bằng “Nơi nhận”")
        elif re.sub(r"\d+$", "", folded).strip() in TYPE_NAMES and centered:
            _set_role(item, "ten_loai", 0.85, "Tên loại văn bản căn giữa")
        elif re.match(r"^dieu \d+", folded):
            _set_role(item, "dieu", 0.8, "Bắt đầu bằng “Điều N”")
        elif in_body and item.props["numbered"] and len(item.text) >= 20:
            _set_role(item, "dieu", 0.6, "Đoạn có đánh số tự động của Word")
        elif re.match(r"^phu luc\b", folded) and centered and len(folded) < 40:
            _set_role(item, "phu_luc_label", 0.8, "Nhãn phụ lục căn giữa")
        elif re.match(r"^(chuong|phan|muc) [0-9ivxlc]+", folded) and centered:
            _set_role(item, f"{folded.split()[0]}_label", 0.7, "Nhãn chương/phần/mục")
        elif in_body and re.match(r"^\d+\.\s", folded):
            _set_role(item, "khoan", 0.5, "Bắt đầu bằng số thứ tự “N.”")
        elif in_body and re.match(r"^[a-z]\)\s", folded):
            _set_role(item, "diem", 0.5, "Bắt đầu bằng “a)”")
    if not any(item.role == "quoc_hieu" for item in items):
        for item in items:
            if (
                item.text
                and re.match(r"^t\d+r0c1$", item.container)
                and item.props["bold"]
                and item.props["case"] == "upper"
                and item.role is None
            ):
                _set_role(item, "quoc_hieu", 0.6, "Dòng in hoa đậm ở ô phải hàng đầu")
                break


def _assign_structure(items: list[Item]) -> None:
    _assign_recipients(items)
    _assign_title_summary(items)
    _assign_issuer(items)
    _assign_signature(items)


def _assign_recipients(items: list[Item]) -> None:
    label: Item | None = None
    for item in items:
        if item.role == "noi_nhan_label":
            label = item
            continue
        if label is None or item.container != label.container or not item.text:
            continue
        if item.role is None and re.match(r"^(-|–|—|nhu\b|luu\b)", item.folded):
            _set_role(item, "noi_nhan_item", 0.8, "Dòng nơi nhận sau nhãn “Nơi nhận”")


def _assign_title_summary(items: list[Item]) -> None:
    title: Item | None = None
    for item in items:
        if item.role == "ten_loai":
            title = item
            continue
        if title is None or not item.text:
            continue
        if item.role is None and item.container == title.container:
            if item.props["align"] == "center":
                _set_role(item, "trich_yeu", 0.6, "Đoạn căn giữa ngay dưới tên loại văn bản")
        title = None


def _row_prefix(container: str) -> str | None:
    match = re.match(r"^(t\d+r\d+c)\d+$", container)
    return match.group(1) if match else None


def _assign_issuer(items: list[Item]) -> None:
    national = next((item for item in items if item.role == "quoc_hieu"), None)
    if national is None:
        return
    prefix = _row_prefix(national.container)
    if prefix is not None:
        candidates = [
            item
            for item in items
            if item.container.startswith(prefix)
            and item.container != national.container
            and item.role is None
            and item.text
            and item.props["case"] == "upper"
            and item.order < national.order + 20
        ]
    else:
        before = [item for item in items if item.order < national.order and item.text]
        candidates = [
            item for item in before[-2:] if item.role is None and item.props["case"] == "upper"
        ]
    if len(candidates) >= 2:
        _set_role(candidates[0], "co_quan_chu_quan", 0.7, "Dòng in hoa thứ nhất bên trái quốc hiệu")
        _set_role(candidates[1], "co_quan_ban_hanh", 0.7, "Dòng in hoa thứ hai bên trái quốc hiệu")
    elif candidates:
        _set_role(candidates[0], "co_quan_ban_hanh", 0.7, "Dòng in hoa bên trái quốc hiệu")


def _assign_signature(items: list[Item]) -> None:
    national = next((item for item in items if item.role == "quoc_hieu"), None)
    start = national.order if national else -1
    content = {"body", "dieu", "khoan", "diem", "can_cu", "trich_yeu", "noi_nhan_label"}
    start = max([start, *(item.order for item in items if item.role in content)])
    groups: dict[str, list[Item]] = {}
    for item in items:
        if item.order > start and item.text and item.role is None:
            groups.setdefault(item.container, []).append(item)
    labelled = {item.container for item in items if item.role == "noi_nhan_label"}
    chosen: list[Item] | None = None
    for container, group in groups.items():
        if container == "body":
            group = group[-4:]
        elif container in labelled:
            continue
        if len(group) < 2:
            continue
        if not all(item.props["align"] == "center" for item in group):
            continue
        if not any(item.props["case"] == "upper" for item in group):
            continue
        chosen = group
    if chosen is None:
        return
    for item in chosen:
        if re.match(r"^(tm|q|kt|tl|tuq)\.", item.folded):
            _set_role(item, "quyen_han", 0.8, "Bắt đầu bằng TM./KT./TL./TUQ.")
    remaining = [item for item in chosen if item.role is None]
    position = next((i for i, item in enumerate(remaining) if item.props["case"] == "upper"), None)
    if position is not None:
        _set_role(remaining[position], "chuc_vu", 0.7, "Dòng in hoa ở khối chữ ký")
        tail = remaining[position + 1 :]
        if tail and tail[-1].props["case"] != "upper":
            _set_role(tail[-1], "ho_ten", 0.7, "Dòng cuối của khối chữ ký")


def _assign_body(items: list[Item], flags: list[ImportFlag]) -> None:
    def signature(item: Item) -> tuple[Any, ...]:
        p = item.props
        return (
            p["size"],
            p["bold"],
            p["italic"],
            p["align"],
            p["first_line_indent"],
            p["space_after_pt"],
            p["line_spacing"],
        )

    candidates = [
        item
        for item in items
        if item.role is None
        and item.container == "body"
        and len(item.text) >= 40
        and item.props["align"] != "center"
        and item.props["case"] != "upper"
    ]
    if not candidates:
        # Clauses such as "Điều 1. ..." are the only long paragraphs: they also show the body style.
        for item in items:
            if item.role in {"dieu", "khoan", "diem"} and len(item.text) >= 40:
                item.extra_roles.append("body")
        return
    common = Counter(signature(item) for item in candidates).most_common(1)[0][0]
    group = [item for item in candidates if signature(item) == common]
    for item in group:
        _set_role(item, "body", 0.9 if len(group) >= 3 else 0.5, "Đoạn văn bản dài phổ biến nhất")
    if len(group) < 3:
        flags.append(
            ImportFlag(
                path="core.styles.body",
                level="uncertain",
                message=f"Chỉ có {len(group)} đoạn dài trong file để suy ra kiểu nội dung.",
            )
        )


# ----- building the preset blocks ----------------------------------------------------


def _doc_evidence(quote: str, confidence: float, locator: str = "file") -> dict[str, Any]:
    return {
        "kind": "docx",
        "ref": {"section": "DOCX mẫu"},
        "locator": locator,
        "quote": quote[:160],
        "confidence": confidence,
        "extracted_by": "rule",
        "review": "unreviewed",
    }


def _number(value: float) -> int | float:
    return int(value) if float(value).is_integer() else round(float(value), 2)


def _page(document: Any, analysis: Analysis, evidence: dict[str, Any]) -> dict[str, Any]:
    section = document.sections[0]
    width = int(section.page_width or 0) / EMU_PER_MM
    height = int(section.page_height or 0) / EMU_PER_MM
    short, long = sorted((width, height))
    size = next(
        (
            name
            for name, (w, h) in PAPER_SIZES.items()
            if abs(short - w) <= 2 and abs(long - h) <= 2
        ),
        "custom",
    )
    if size != "A4":
        analysis.flags.append(
            ImportFlag(
                path="core.page.size",
                level="uncertain",
                message=f"Khổ giấy {width:.0f}×{height:.0f} mm không phải A4; "
                "renderer hiện chỉ dựng khổ A4.",
            )
        )
    margins: dict[str, Any] = {}
    for key, attribute in (
        ("top", "top_margin"),
        ("bottom", "bottom_margin"),
        ("left", "left_margin"),
        ("right", "right_margin"),
    ):
        value = getattr(section, attribute)
        if value is None:
            analysis.flags.append(
                ImportFlag(
                    path=f"core.page.margin.{key}",
                    level="missing",
                    message="File không đặt lề này.",
                )
            )
        else:
            margins[key] = _number(round(int(value) / EMU_PER_MM, 1))
    evidence["core.page"] = _doc_evidence(
        f"{width:.0f}×{height:.0f} mm; lề {margins}", 1.0, "section 1"
    )
    return {
        "size": size,
        "orientation": "landscape" if width > height else "portrait",
        "margin": margins,
    }


def _font(analysis: Analysis, defaults: Defaults, evidence: dict[str, Any]) -> dict[str, Any]:
    families: Counter[str] = Counter()
    for item in analysis.items:
        for name, weight in cast(Counter[str], item.props["families"]).items():
            families[name] += weight
    family = _majority(families) or defaults.family
    if family is None:
        analysis.flags.append(
            ImportFlag(
                path="core.font.family", level="missing", message="Không đọc được phông chữ."
            )
        )
    elif len(families) > 1:
        total = sum(families.values())
        others = [
            name for name, weight in families.items() if name != family and weight / total > 0.1
        ]
        if others:
            analysis.flags.append(
                ImportFlag(
                    path="core.font.family",
                    level="uncertain",
                    message=f"File dùng nhiều phông ({', '.join([family, *others])}); "
                    "preset chỉ lưu phông chính.",
                )
            )
            analysis.unsupported.append("Nhiều phông chữ trong cùng văn bản: chỉ lưu phông chính.")
    evidence["core.font"] = _doc_evidence(str(family), 0.9, "runs")
    return {"family": family or "Times New Roman", "color": "000000"}


def _styles(analysis: Analysis, evidence: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    core: dict[str, Any] = {}
    advanced: dict[str, Any] = {}
    by_role: dict[str, list[Item]] = {}
    for item in analysis.items:
        for role in ([item.role] if item.role else []) + item.extra_roles:
            by_role.setdefault(role, []).append(item)
    for role, group in by_role.items():
        style = _style_of(role, group, analysis.flags)
        (advanced if role in ADVANCED_STYLE_ROLES else core)[role] = style
        top = max(group, key=lambda item: item.confidence)
        path = f"{'advanced' if role in ADVANCED_STYLE_ROLES else 'core'}.styles.{role}"
        evidence[path] = _doc_evidence(
            top.text, top.confidence, f"đoạn {top.order + 1}: {top.reason}"
        )
        if top.confidence < 0.7:
            analysis.flags.append(
                ImportFlag(
                    path=path,
                    level="uncertain",
                    message=f"Vai trò suy từ vị trí/mẫu chữ ({top.reason}); hãy kiểm tra.",
                )
            )
    return core, advanced


def _style_of(role: str, group: list[Item], flags: list[ImportFlag]) -> dict[str, Any]:
    def pick(name: str) -> Any:
        values = Counter(
            _hashable(item.props[name]) for item in group if item.props[name] is not None
        )
        if len(values) > 1:
            listing = ", ".join(f"{value} ({count} đoạn)" for value, count in values.most_common())
            flags.append(
                ImportFlag(
                    path=f"core.styles.{role}.{name}",
                    level="uncertain",
                    message=f"Giá trị không đồng nhất giữa các đoạn: {listing}.",
                )
            )
        return _majority(values)

    style: dict[str, Any] = {}
    size = pick("size")
    if size is not None:
        style["size"] = _number(size)
    style["case"] = pick("case") or "normal"
    if pick("bold"):
        style["bold"] = True
    if pick("italic"):
        style["italic"] = True
    style["align"] = pick("align") or "left"
    indent = pick("first_line_indent")
    if indent:
        style["first_line_indent"] = _number(indent)
    before = pick("space_before_pt")
    if before:
        style["space_before_pt"] = _number(before)
    after = pick("space_after_pt")
    if after:
        style["space_after_pt"] = _number(after)
    spacing = pick("line_spacing")
    if spacing is not None:
        style["line_spacing"] = _number(spacing)
    if role in {"quoc_hieu", "tieu_ngu"}:
        style["fixed_text"] = group[0].text
    if role == "co_quan_chu_quan":
        style["optional"] = True
    return style


def _hashable(value: Any) -> Any:
    return value if isinstance(value, (str, int, float, bool)) else str(value)


def _container_width_mm(container: str, analysis: Analysis, text_width_mm: float) -> float:
    match = re.match(r"^t(\d+)r\d+c(\d+)$", container)
    if match is None:
        return text_width_mm
    grid = analysis.tables[int(match.group(1))]._tbl.tblGrid
    columns = grid.findall(qn("w:gridCol")) if grid is not None else []
    index = int(match.group(2))
    width = columns[index].get(qn("w:w")) if index < len(columns) else None
    return _xml_int(width, "độ rộng cột") / 20 * 25.4 / 72 if width else text_width_mm


def _decorations(
    analysis: Analysis, text_width_mm: float, evidence: dict[str, Any]
) -> dict[str, Any]:
    result: dict[str, Any] = {}
    previous: Item | None = None
    for item in analysis.items:
        owner = item
        if not item.text and previous is not None and previous.container == item.container:
            # A thin empty paragraph under a line carries that line's rule.
            owner = previous
        if item.text:
            if (
                SYMBOL_LINE.match(item.text.strip())
                and previous is not None
                and previous.role
                and previous.container == item.container
            ):
                result.setdefault(previous.role, {})["symbol_below"] = {
                    "text": item.text.strip()
                }
                evidence[f"advanced.decorations.{previous.role}"] = _doc_evidence(
                    item.text, 0.7, f"đoạn {item.order + 1}: ký hiệu dưới dòng"
                )
                continue
            previous = item
        borders = item.paragraph._p.find(f"{qn('w:pPr')}/{qn('w:pBdr')}")
        if borders is None:
            continue
        for edge, key in (("bottom", "rule_below"), ("top", "rule_above")):
            element = borders.find(qn(f"w:{edge}"))
            if element is None or element.get(qn("w:val")) in {None, "nil", "none"}:
                continue
            if owner.role is None:
                analysis.unsupported.append(
                    f"Đường kẻ gần đoạn “{owner.text[:40]}” chưa gán được vai trò."
                )
                continue
            width = _container_width_mm(item.container, analysis, text_width_mm)
            indents = item.props["left_indent_mm"] + item.props["right_indent_mm"]
            length = max(0.1, min(1.0, 1 - indents / width)) if width else 1.0
            entry = result.setdefault(owner.role, {})
            if key not in entry:
                entry[key] = {"length": round(length, 2)}
                evidence[f"advanced.decorations.{owner.role}"] = _doc_evidence(
                    owner.text, 0.7, f"đoạn {owner.order + 1}: viền đoạn"
                )
                analysis.flags.append(
                    ImportFlag(
                        path=f"advanced.decorations.{owner.role}.{key}",
                        level="uncertain",
                        message="Độ dài đường kẻ ước tính từ lề đoạn so với độ rộng khung.",
                    )
                )
    return result


def _table_roles(analysis: Analysis, table_number: int) -> list[list[list[str]]]:
    rows: dict[int, dict[int, list[str]]] = {}
    for item in analysis.items:
        match = re.match(rf"^t{table_number}r(\d+)c(\d+)$", item.container)
        if match is None:
            continue
        cell = rows.setdefault(int(match.group(1)), {}).setdefault(int(match.group(2)), [])
        if item.role and (not cell or cell[-1] != item.role):
            cell.append(item.role)
    return [[rows[row][cell] for cell in sorted(rows[row])] for row in sorted(rows)]


def _table_columns(table: Table) -> list[float]:
    grid = table._tbl.tblGrid
    widths = [
        _xml_int(column.get(qn("w:w")) or 0, "độ rộng cột")
        for column in (grid.findall(qn("w:gridCol")) if grid is not None else [])
    ]
    total = sum(widths)
    return [round(width / total, 2) for width in widths] if total and len(widths) >= 2 else []


def _layout(analysis: Analysis) -> dict[str, Any]:
    layout: dict[str, Any] = {}
    for number, table in enumerate(analysis.tables):
        roles = {item.role for item in analysis.items if item.container.startswith(f"t{number}r")}
        columns = _table_columns(table)
        rows = _table_roles(analysis, number)
        if not columns:
            continue
        if "quoc_hieu" in roles and "header" not in layout:
            layout["header"] = {"type": "borderless_table", "columns": columns, "rows": rows}
        elif roles & {"noi_nhan_label", "chuc_vu", "ho_ten"} and "footer" not in layout:
            footer: dict[str, Any] = {"type": "borderless_table", "columns": columns, "rows": rows}
            gap = _signature_gap(analysis, number)
            if gap:
                footer["signature_space_lines"] = gap
            layout["footer"] = footer
    return layout


def _signature_gap(analysis: Analysis, table_number: int) -> int:
    cell = [item for item in analysis.items if item.container.startswith(f"t{table_number}r")]
    positions = [index for index, item in enumerate(cell) if item.role in {"chuc_vu", "ho_ten"}]
    if len(positions) < 2:
        return 0
    return sum(1 for item in cell[positions[0] + 1 : positions[-1]] if not item.text)


def _number_style(analysis: Analysis, evidence: dict[str, Any]) -> dict[str, str] | None:
    """Youth Union codes put the dash before the slash (`05-KH/ĐTN`); Decree 30 the reverse."""
    item = next((entry for entry in analysis.items if entry.role == "so_ky_hieu"), None)
    if item is None:
        return None
    code = re.sub(r"^\s*số\s*:?\s*", "", item.text, flags=re.IGNORECASE)
    dash, slash = code.find("-"), code.find("/")
    if dash < 0 or slash < 0 or dash > slash:
        return None
    evidence["advanced.document_number"] = _doc_evidence(
        item.text, 0.8, f"đoạn {item.order + 1}: dấu “-” đứng trước “/” trong số ký hiệu"
    )
    return {"style": "doan"}


def _page_rules(document: Any, analysis: Analysis, evidence: dict[str, Any]) -> dict[str, Any]:
    section = document.sections[0]
    located = [("header", p) for p in section.header.paragraphs] + [
        ("footer", p) for p in section.footer.paragraphs
    ]
    for where, paragraph in located:
        xml = paragraph._p.xml
        if "PAGE" not in xml or ("instrText" not in xml and "fldSimple" not in xml):
            continue
        alignment = _alignment_name(_alignment_value(paragraph))
        start = section._sectPr.find(qn("w:pgNumType"))
        first = (
            _xml_int(start.get(qn("w:start")), "số trang bắt đầu")
            if start is not None and start.get(qn("w:start"))
            else 1
        )
        label = "đầu trang" if where == "header" else "chân trang"
        evidence["advanced.page_rules"] = _doc_evidence(f"Số trang trong {label}", 0.9, where)
        return {
            "page_number": {
                "position": f"{where}_{'center' if alignment == 'justify' else alignment}",
                "start_at": first,
                "show_on_first_page": not section.different_first_page_header_footer,
            }
        }
    return {}


def _detect_unsupported(document: Any, analysis: Analysis) -> None:
    body = document.element.body
    counts = {
        "Hình ảnh hoặc đối tượng vẽ (chữ ký, dấu, logo, đường kẻ vẽ tay)": len(
            body.findall(f".//{qn('w:drawing')}")
        )
        + len(body.findall(f".//{qn('w:pict')}")),
        "Hộp văn bản (text box)": len(body.findall(f".//{qn('w:txbxContent')}")),
        "Bảng lồng trong bảng": len(body.findall(f".//{qn('w:tc')}/{qn('w:tbl')}")),
    }
    for label, count in counts.items():
        if count:
            analysis.unsupported.append(f"{label}: {count} đối tượng không được đọc.")
    numbered = sum(1 for item in analysis.items if item.props["numbered"])
    if numbered:
        analysis.unsupported.append(
            f"Danh sách đánh số tự động ({numbered} đoạn) được nhận diện; số bắt đầu cụ thể "
            "vẫn do Word tính khi mở file."
        )
    if len(document.sections) > 1:
        analysis.unsupported.append(
            f"File có {len(document.sections)} phần (section); chỉ đọc phần đầu."
        )
    if any(item.props["line_spacing_exact"] for item in analysis.items if item.text):
        analysis.unsupported.append(
            "Giãn dòng cố định (exact/at least) chưa được hỗ trợ; chỉ đọc giãn dòng theo bội số."
        )
    if any(item.props["mixed"] for item in analysis.items if item.role):
        analysis.flags.append(
            ImportFlag(
                path="core.styles",
                level="info",
                message="Một số đoạn trộn nhiều cỡ hoặc kiểu chữ; chỉ lưu giá trị chủ yếu.",
            )
        )
    legacy_families = {
        family
        for item in analysis.items
        for family in item.props["families"]
        if re.search(r"(?:^|[ ._-])(?:\.vn|vn|vni)(?:[ ._-]|$)", family, flags=re.IGNORECASE)
    }
    legacy_text = any(
        any(char in item.text for char in "µª§Þ¤") for item in analysis.items if item.text
    )
    if legacy_families or legacy_text:
        detail = ", ".join(sorted(legacy_families)) if legacy_families else "mã ký tự cũ"
        analysis.flags.append(
            ImportFlag(
                path="core.font.family",
                level="uncertain",
                message=(
                    f"Có dấu hiệu mã hóa/phông TCVN3 hoặc VNI ({detail}); "
                    "hãy kiểm tra tiếng Việt trước khi lưu preset."
                ),
            )
        )
