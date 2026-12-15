"""Read-only views that explain a FormattingPreset to the user before a template is made."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.core.models import FormattingPreset
from app.modules.templates.composition import (
    BodySectionSpec,
    PresetTemplateComposition,
    parse_body_sections,
    starter_heading_style,
)
from app.modules.templates.preset_skeletons import (
    ORG_CONSTANTS,
    ROLE_LABELS,
    FooterBlock,
    HeaderBlock,
    OrgConstantSpec,
    ParaItem,
    Plan,
    authority_prefixes,
    build_plan,
    preset_type_keys,
)
from app.modules.validation.format_rules import describe_format


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class StyleView(StrictModel):
    role: str
    label: str
    tier: str
    properties: dict[str, Any]


class DescribedRuleView(StrictModel):
    role: str
    label: str
    description: str


class FieldView(StrictModel):
    key: str
    label: str
    type: str
    required: bool
    min_length: int | None
    format_description: str | None
    instruction: str | None


class OutlineItemView(StrictModel):
    role: str
    label: str
    text: str


class OrgConstantView(StrictModel):
    key: str
    label: str
    required: bool
    placeholder: str
    help: str
    allowed_prefixes: list[str] = Field(default_factory=list)


class DocumentTypeView(StrictModel):
    key: str
    name: str
    ten_loai: str | None
    abbr: str | None
    kind: str
    outline: list[OutlineItemView]
    fields: list[FieldView]
    org_constants: list[OrgConstantView]
    noi_nhan_defaults: list[str]
    supports_no_parent_agency: bool
    default_heading_style: str = "default"
    default_body_sections: list[BodySectionSpec] = Field(default_factory=list)


class SemanticCriterionView(StrictModel):
    id: str
    applies_to: list[str]
    check_at: str
    criterion: str


class ManualCheckView(StrictModel):
    id: str
    note: str


class PresetDetailView(StrictModel):
    id: int
    slug: str
    name: str
    version: int
    is_builtin: bool
    page: dict[str, Any]
    font: dict[str, Any]
    styles: list[StyleView]
    decorations: list[DescribedRuleView]
    format_rules: list[DescribedRuleView]
    document_types: list[DocumentTypeView]
    semantic_criteria: list[SemanticCriterionView]
    manual_checks: list[ManualCheckView]


class PresetPreviewRequest(StrictModel):
    document_type_key: str = Field(min_length=1, max_length=255)
    org_constants: dict[str, str] = Field(default_factory=dict)
    composition: PresetTemplateComposition | None = None


class PresetPreviewView(StrictModel):
    document_type_key: str
    html: str
    fields: list[FieldView]


RULE_TEXT = {
    "label": "nhãn “{}”",
    "prefix": "tiền tố “{}”",
    "line_end": "cuối mỗi dòng “{}”",
    "last_line_end": "dòng cuối “{}”",
    "document_end": "hết văn bản ghi “{}”",
    "item_prefix": "đầu mỗi mục “{}”",
    "item_end": "cuối mỗi mục “{}”",
    "last_item_end": "mục cuối “{}”",
    "last_item_pattern": "mục cuối theo mẫu “{}”",
    "single_recipient": "một nơi nhận: {}",
    "multi_recipient": "nhiều nơi nhận",
    "allowed_prefixes": "chỉ dùng {}",
    "allowed_values": "chỉ nhận {}",
    "examples": "ví dụ {}",
    "mixed_case": "chữ hoa/thường hỗn hợp",
    "label_case": "nhãn {}",
    "symbol_case": "ký hiệu {}",
    "same_line": "cùng dòng",
    "title_required_for": "bắt buộc có tiêu đề cho {}",
    "upper": "viết hoa",
    "normal": "viết thường",
}


def _mapping(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _role_label(role: str) -> str:
    return ROLE_LABELS.get(role, role.replace("_", " ").capitalize())


def _describe(value: object) -> str:
    if isinstance(value, dict):
        parts = []
        for key, item in value.items():
            template = RULE_TEXT.get(str(key))
            text = _describe(item)
            if template is None:
                parts.append(f"{key}: {text}")
            elif "{}" in template:
                parts.append(template.format(text))
            else:
                parts.append(
                    template if not isinstance(item, (dict, list)) else f"{template} ({text})"
                )
        return "; ".join(parts)
    if isinstance(value, list):
        return ", ".join(_describe(item) for item in value)
    if isinstance(value, bool):
        return "có" if value else "không"
    return RULE_TEXT.get(str(value), str(value))


def _style_views(core: dict[str, Any], advanced: dict[str, Any]) -> list[StyleView]:
    views: list[StyleView] = []
    for tier, block in (("core", core), ("advanced", advanced)):
        for role, properties in _mapping(block.get("styles")).items():
            if isinstance(properties, dict):
                views.append(
                    StyleView(
                        role=role, label=_role_label(role), tier=tier, properties=dict(properties)
                    )
                )
    return views


def _decoration_views(advanced: dict[str, Any]) -> list[DescribedRuleView]:
    views: list[DescribedRuleView] = []
    for role, decoration in _mapping(advanced.get("decorations")).items():
        data = _mapping(decoration)
        parts: list[str] = []
        below = _mapping(data.get("rule_below"))
        if below:
            length = below.get("length")
            parts.append(
                f"đường kẻ dưới, dài {round(float(length) * 100)}% dòng chữ"
                if isinstance(length, (int, float))
                else "đường kẻ dưới"
            )
        above = _mapping(data.get("rule_above"))
        if above:
            parts.append("đường kẻ trên, suốt chiều rộng trang")
        if data.get("frame"):
            parts.append("khung viền")
        if data.get("color"):
            parts.append(f"màu {data['color']}")
        symbol = _mapping(data.get("symbol_below"))
        symbol_text = symbol.get("text")
        if isinstance(symbol_text, str) and symbol_text.strip():
            parts.append(f"ký hiệu dưới “{symbol_text.strip()}”")
        if parts:
            views.append(
                DescribedRuleView(role=role, label=_role_label(role), description="; ".join(parts))
            )
    return views


def _format_rule_views(advanced: dict[str, Any]) -> list[DescribedRuleView]:
    views: list[DescribedRuleView] = []
    for role, rules in _mapping(advanced.get("text_rules")).items():
        description = _describe(rules)
        if description:
            views.append(
                DescribedRuleView(role=role, label=_role_label(role), description=description)
            )
    for role, pattern in _mapping(advanced.get("patterns")).items():
        if isinstance(pattern, dict):
            texts = [f"{key}: {value}" for key, value in pattern.items() if isinstance(value, str)]
            description = "; ".join(texts)
        else:
            description = str(pattern)
        if description:
            views.append(
                DescribedRuleView(
                    role=role,
                    label=f"{_role_label(role)} (mẫu chuỗi)",
                    description=description,
                )
            )
    return views


def field_views(plan: Plan) -> list[FieldView]:
    return [
        FieldView(
            key=spec.key,
            label=spec.label,
            type=spec.type.value,
            required=spec.required,
            min_length=spec.min_length,
            format_description=describe_format(spec.format),
            instruction=spec.instruction,
        )
        for spec in plan.fields
    ]


def _outline(plan: Plan) -> list[OutlineItemView]:
    items: list[ParaItem] = []
    for block in plan.blocks:
        if isinstance(block, HeaderBlock):
            items.extend(item for row in block.rows for cell in row for item in cell)
        elif isinstance(block, FooterBlock):
            items.extend((*block.left, *block.right))
        else:
            items.extend(block.items)
    return [
        OutlineItemView(role=item.role, label=_role_label(item.role), text=item.text)
        for item in items
    ]


def _org_constants(kind: str, advanced: dict[str, Any]) -> list[OrgConstantView]:
    prefixes = authority_prefixes(advanced)
    views: list[OrgConstantView] = []
    for spec in ORG_CONSTANTS:
        if kind not in spec.kinds:
            continue
        view = _constant_view(spec)
        if spec.key == "signer_authority":
            view = view.model_copy(update={"allowed_prefixes": prefixes})
        views.append(view)
    return views


def _constant_view(spec: OrgConstantSpec) -> OrgConstantView:
    return OrgConstantView(
        key=spec.key,
        label=spec.label,
        required=spec.required,
        placeholder=spec.placeholder,
        help=spec.help,
    )


def _type_entry(document_types: dict[str, Any], key: str) -> dict[str, Any]:
    for candidate_key, value in document_types.items():
        data = _mapping(value)
        variants = _mapping(data.get("variants"))
        if key in variants:
            shared = {item_key: item for item_key, item in data.items() if item_key != "variants"}
            return {**shared, **_mapping(variants[key])}
        if candidate_key == key:
            return data
    return {}


def document_type_view(preset: FormattingPreset, key: str) -> DocumentTypeView:
    plan = build_plan(
        key,
        {},
        core=preset.core,
        advanced=preset.advanced,
        document_types=preset.document_types,
    )
    resolved = plan.resolved
    has_header = any(isinstance(block, HeaderBlock) for block in plan.blocks)
    return DocumentTypeView(
        key=key,
        name=resolved.name,
        ten_loai=None if resolved.kind in {"cong_van", "phu_luc"} else resolved.ten_loai,
        abbr=resolved.abbr,
        kind=resolved.kind,
        outline=_outline(plan),
        fields=field_views(plan),
        org_constants=_org_constants(resolved.kind, preset.advanced) if has_header else [],
        noi_nhan_defaults=resolved.noi_nhan_defaults,
        supports_no_parent_agency=has_header,
        default_heading_style=starter_heading_style(key),
        default_body_sections=parse_body_sections(
            _type_entry(preset.document_types, key).get("default_body_sections")
        ),
    )


def preset_detail_view(preset: FormattingPreset) -> PresetDetailView:
    core, advanced = preset.core, preset.advanced
    unruled = _mapping(preset.unruled)
    criteria = [
        SemanticCriterionView(
            id=str(item.get("id", "")),
            applies_to=[str(role) for role in item.get("applies_to", [])],
            check_at=str(item.get("check_at", "draft")),
            criterion=str(item.get("criterion", "")),
        )
        for item in unruled.get("semantic_criteria", [])
        if isinstance(item, dict)
    ]
    manual = [
        ManualCheckView(id=str(item.get("id", "")), note=str(item.get("note", "")))
        for item in unruled.get("manual_checks", [])
        if isinstance(item, dict)
    ]
    return PresetDetailView(
        id=preset.id,
        slug=preset.slug,
        name=preset.name,
        version=preset.version,
        is_builtin=preset.is_builtin,
        page=_mapping(core.get("page")),
        font=_mapping(core.get("font")),
        styles=_style_views(core, advanced),
        decorations=_decoration_views(advanced),
        format_rules=_format_rule_views(advanced),
        document_types=[
            document_type_view(preset, key) for key in preset_type_keys(preset.document_types)
        ],
        semantic_criteria=criteria,
        manual_checks=manual,
    )
