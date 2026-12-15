"""Save a reviewed FormattingPreset (UC-A01 steps 5-6): validation, extension, naming."""

from __future__ import annotations

import copy
import re
import unicodedata
from typing import Any, TypeGuard

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.models import FormattingPreset
from app.modules.templates.composition import PresetTemplateComposition
from app.modules.templates.preset_skeletons import default_document_types

ALIGNMENTS = {"left", "center", "right", "justify"}
CASES = {"upper", "normal", "as_written"}
MARGIN_KEYS = ("top", "bottom", "left", "right")
DEFAULT_LAYOUT: dict[str, Any] = {
    "header": {"type": "borderless_table", "columns": [0.42, 0.58]},
    "footer": {"type": "borderless_table", "columns": [0.45, 0.55], "signature_space_lines": 4},
}


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CreatePresetRequest(StrictModel):
    name: str = Field(max_length=200)
    base_preset_id: int | None = None
    core: dict[str, Any]
    advanced: dict[str, Any] = Field(default_factory=dict)
    evidence: dict[str, Any] = Field(default_factory=dict)


class DraftPreviewRequest(StrictModel):
    base_preset_id: int | None = None
    core: dict[str, Any]
    advanced: dict[str, Any] = Field(default_factory=dict)
    document_type_key: str = Field(min_length=1, max_length=255)
    org_constants: dict[str, str] = Field(default_factory=dict)
    composition: PresetTemplateComposition | None = None


class PresetIssue(StrictModel):
    path: str
    message: str


class PresetRequestError(ValueError):
    """The reviewed preset cannot be saved; `issues` say what to correct (UC-A01 A3)."""

    def __init__(self, issues: list[PresetIssue], *, status_code: int = 422) -> None:
        super().__init__("; ".join(issue.message for issue in issues))
        self.issues = issues
        self.status_code = status_code


class Blocks(StrictModel):
    core: dict[str, Any]
    advanced: dict[str, Any]
    document_types: dict[str, Any]
    unruled: dict[str, Any]
    evidence: dict[str, Any]


def _mapping(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _is_number(value: object) -> TypeGuard[float]:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def validate_blocks(core: dict[str, Any], advanced: dict[str, Any]) -> list[PresetIssue]:
    """Check required values and ranges so the renderer never receives nonsense."""
    issues: list[PresetIssue] = []

    def bad(path: str, message: str) -> None:
        issues.append(PresetIssue(path=path, message=message))

    page = _mapping(core.get("page"))
    if page.get("size") != "A4":
        bad("core.page.size", "Khổ giấy phải là A4 (renderer hiện chỉ hỗ trợ A4).")
    if page.get("orientation") not in {"portrait", "landscape"}:
        bad("core.page.orientation", "Hướng giấy phải là portrait hoặc landscape.")
    margins = _mapping(page.get("margin"))
    for key in MARGIN_KEYS:
        value = margins.get(key)
        if not _is_number(value):
            bad(f"core.page.margin.{key}", "Thiếu lề hoặc lề không phải số (mm).")
        elif not 0 <= value <= 100:
            bad(f"core.page.margin.{key}", "Lề phải từ 0 đến 100 mm.")
    family = _mapping(core.get("font")).get("family")
    if not isinstance(family, str) or not family.strip():
        bad("core.font.family", "Thiếu phông chữ chính.")

    styles = _mapping(core.get("styles"))
    if not isinstance(styles.get("body"), dict):
        bad("core.styles.body", "Thiếu kiểu chữ nội dung (body).")
    for role, style in styles.items():
        if not isinstance(style, dict):
            bad(f"core.styles.{role}", "Kiểu chữ phải là một nhóm giá trị.")
            continue
        _validate_style(role, style, bad)
    for role, style in _mapping(advanced.get("styles")).items():
        if not isinstance(style, dict):
            bad(f"advanced.styles.{role}", "Kiểu chữ phải là một nhóm giá trị.")
            continue
        _validate_style(role, style, bad, "advanced.styles")
    for role, decoration in _mapping(advanced.get("decorations")).items():
        symbol = _mapping(decoration).get("symbol_below")
        if symbol is not None and not (
            isinstance(symbol, dict)
            and isinstance(symbol.get("text"), str)
            and symbol["text"].strip()
        ):
            bad(f"advanced.decorations.{role}.symbol_below", "Ký hiệu phải có văn bản.")
        for edge in ("rule_below", "rule_above"):
            rule = _mapping(decoration).get(edge)
            length = _mapping(rule).get("length")
            if (
                rule is not None
                and length != "full_width"
                and not (_is_number(length) and 0 < length <= 1)
            ):
                bad(f"advanced.decorations.{role}.{edge}", "Độ dài đường kẻ phải trong (0, 1].")
    return issues


def _validate_style(
    role: str, style: dict[str, Any], bad: Any, prefix: str = "core.styles"
) -> None:
    path = f"{prefix}.{role}"
    size = style.get("size")
    if not _is_number(size) or not 4 <= size <= 96:
        bad(f"{path}.size", "Cỡ chữ phải là số từ 4 đến 96 pt.")
    if "case" in style and style["case"] not in CASES:
        bad(f"{path}.case", "Kiểu chữ hoa phải là upper, normal hoặc as_written.")
    if "align" in style and style["align"] not in ALIGNMENTS:
        bad(f"{path}.align", "Căn lề phải là left, center, right hoặc justify.")
    for key in ("bold", "italic", "optional"):
        if key in style and not isinstance(style[key], bool):
            bad(f"{path}.{key}", "Giá trị phải là đúng/sai.")
    limits = {
        "first_line_indent": (0, 100),
        "space_before_pt": (0, 200),
        "space_after_pt": (0, 200),
        "line_spacing": (0.5, 3),
    }
    for key, (low, high) in limits.items():
        if key in style and (not _is_number(style[key]) or not low <= style[key] <= high):
            bad(f"{path}.{key}", f"Giá trị phải là số từ {low} đến {high}.")
    if "fixed_text" in style and not isinstance(style["fixed_text"], str):
        bad(f"{path}.fixed_text", "Văn bản cố định phải là chuỗi.")


def merge_blocks(
    base: FormattingPreset | None,
    core: dict[str, Any],
    advanced: dict[str, Any],
    evidence: dict[str, Any] | None = None,
) -> Blocks:
    """Overlay the reviewed values on the base preset; without a base use built-in skeletons."""
    base_core = copy.deepcopy(base.core or {}) if base else {}
    base_advanced = copy.deepcopy(base.advanced or {}) if base else {}
    merged_core = {
        **base_core,
        **{k: v for k, v in core.items() if k not in {"page", "font", "styles"}},
    }
    page = _mapping(core.get("page"))
    base_page = _mapping(base_core.get("page"))
    merged_core["page"] = {
        **base_page,
        **{k: v for k, v in page.items() if k != "margin"},
        "margin": {**_mapping(base_page.get("margin")), **_mapping(page.get("margin"))},
    }
    merged_core["font"] = {**_mapping(base_core.get("font")), **_mapping(core.get("font"))}
    merged_core["styles"] = _merge_roles(
        _mapping(base_core.get("styles")), _mapping(core.get("styles"))
    )

    merged_advanced = dict(base_advanced)
    for key, value in advanced.items():
        existing = merged_advanced.get(key)
        if key == "styles" and isinstance(existing, dict) and isinstance(value, dict):
            merged_advanced[key] = _merge_roles(existing, value)
        elif key == "layout" and isinstance(existing, dict) and isinstance(value, dict):
            merged_advanced[key] = _merge_layout(existing, value)
        else:
            merged_advanced[key] = (
                {**existing, **value}
                if isinstance(existing, dict) and isinstance(value, dict)
                else value
            )
    if base is None and "layout" not in merged_advanced:
        merged_advanced["layout"] = copy.deepcopy(DEFAULT_LAYOUT)
    return Blocks(
        core=merged_core,
        advanced=merged_advanced,
        document_types=copy.deepcopy(base.document_types) if base else default_document_types(),
        unruled=copy.deepcopy(base.unruled or {}) if base else {},
        evidence={**(copy.deepcopy(base.evidence or {}) if base else {}), **(evidence or {})},
    )


def _merge_roles(base: dict[str, Any], over: dict[str, Any]) -> dict[str, Any]:
    """Per-role, per-attribute merge so base attributes (size_allowed, ...) survive."""
    merged = copy.deepcopy(base)
    for role, style in over.items():
        current = merged.get(role)
        if isinstance(current, dict) and isinstance(style, dict):
            merged[role] = {**current, **style}
        else:
            merged[role] = style
    return merged


def _row_roles(rows: object) -> set[str]:
    found: set[str] = set()

    def walk(node: object) -> None:
        if isinstance(node, str):
            found.add(node)
        elif isinstance(node, (list, tuple)):
            for child in node:
                walk(child)

    walk(rows)
    return found


def _merge_layout(base: dict[str, Any], over: dict[str, Any]) -> dict[str, Any]:
    """Keep the base header rows when the imported rows are only a partial subset."""
    merged = {**base, **over}
    for section in ("header", "footer"):
        base_section, over_section = base.get(section), over.get(section)
        if not (isinstance(base_section, dict) and isinstance(over_section, dict)):
            continue
        combined = {**base_section, **over_section}
        base_rows, over_rows = base_section.get("rows"), over_section.get("rows")
        if (
            base_rows
            and over_rows is not None
            and _row_roles(over_rows) < _row_roles(base_rows)
        ):
            combined["rows"] = copy.deepcopy(base_rows)
        merged[section] = combined
    return merged


def slugify(name: str) -> str:
    text = unicodedata.normalize("NFD", name.replace("đ", "d").replace("Đ", "D"))
    text = "".join(char for char in text if unicodedata.category(char) != "Mn")
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60] or "preset"


def create_preset(
    db: Session, owner_id: int, request: CreatePresetRequest, base: FormattingPreset | None
) -> FormattingPreset:
    """Validate and persist a new published preset owned by the creator (append-only version 1)."""
    issues: list[PresetIssue] = []
    name = " ".join(request.name.split())
    if not name:
        issues.append(PresetIssue(path="name", message="Cần nhập tên preset."))
    blocks = merge_blocks(base, request.core, request.advanced, request.evidence)
    issues.extend(validate_blocks(blocks.core, blocks.advanced))
    if issues:
        raise PresetRequestError(issues)

    slug = f"{slugify(name)}-u{owner_id}"
    taken = db.scalar(
        select(FormattingPreset.id).where(
            FormattingPreset.status == "published",
            (
                (func.lower(FormattingPreset.name) == name.lower())
                & (
                    FormattingPreset.is_builtin.is_(True)
                    | (FormattingPreset.created_by == owner_id)
                )
            )
            | (FormattingPreset.slug == slug),
        )
    )
    if taken is None:
        taken = db.scalar(
            select(FormattingPreset.id).where(
                FormattingPreset.slug == slug, FormattingPreset.version == 1
            )
        )
    if taken is not None:
        raise PresetRequestError(
            [PresetIssue(path="name", message="Tên preset đã được dùng; hãy chọn tên khác.")],
            status_code=409,
        )
    preset = FormattingPreset(
        slug=slug,
        version=1,
        name=name,
        is_builtin=False,
        parent_preset_id=base.id if base else None,
        status="published",
        core=blocks.core,
        advanced=blocks.advanced,
        document_types=blocks.document_types,
        unruled=blocks.unruled,
        evidence=blocks.evidence,
        created_by=owner_id,
    )
    db.add(preset)
    db.flush()
    return preset
