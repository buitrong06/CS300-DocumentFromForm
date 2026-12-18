"""Mode A composition: the structured outline a preset template is built from.

An omitted composition leaves ``build_plan`` on the existing document-type plan.
A sent composition replaces the body and the toggled opening/closing blocks.
"""

from __future__ import annotations

import re
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

HEADING_STYLES = ("default", "none", "muc_la_ma", "dieu", "khoan")
HeadingStyle = Literal["default", "none", "muc_la_ma", "dieu", "khoan"]
ToggleMode = Literal["default", "absent", "fixed", "optional_field", "required_field"]
ComposerFieldType = Literal["long_text", "short_text", "money", "date", "number", "choice"]

# Slots the document skeleton already owns. A body field must not reuse them.
RESERVED_FIELD_KEYS = frozenset(
    {
        "so_ky_hieu",
        "ngay_ban_hanh",
        "dia_danh",
        "trich_yeu",
        "trich_yeu_cong_van",
        "tham_quyen_ban_hanh",
        "can_cu",
        "theo_de_nghi",
        "kinh_gui",
        "noi_nhan",
        "ho_ten",
        "dia_chi_co_quan",
        "so_thu_tu",
        "tieu_de",
        "chi_dan",
    }
)

_MARKER = re.compile(r"\{\{|\}\}")
_BLANK_RUN = re.compile(r"…+|(?:\.\s*){3,}|·{2,}|_{3,}")
DEFAULT_ROMAN = (
    "I",
    "II",
    "III",
    "IV",
    "V",
    "VI",
    "VII",
    "VIII",
    "IX",
    "X",
    "XI",
    "XII",
    "XIII",
    "XIV",
    "XV",
    "XVI",
    "XVII",
    "XVIII",
    "XIX",
    "XX",
)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class BlockToggleSpec(StrictModel):
    mode: ToggleMode = "default"
    fixed_lines: list[str] = Field(default_factory=list)


class BodyFieldItem(StrictModel):
    kind: Literal["field"]
    key: str = Field(pattern=r"^[a-z][a-z0-9_]{0,40}$")
    label: str = Field(min_length=1, max_length=255)
    field_type: ComposerFieldType = "long_text"
    required: bool = False
    prefix: str | None = Field(default=None, max_length=255)
    drop_if_empty: bool = False
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    instruction: str | None = Field(default=None, max_length=2000)
    options: list[str] = Field(default_factory=list)
    min_length: int | None = Field(default=None, ge=0)
    max_length: int | None = Field(default=None, ge=1)
    minimum: float | None = None
    maximum: float | None = None
    decimal_places: int | None = Field(default=None, ge=0, le=6)

    @model_validator(mode="after")
    def choice_has_options(self) -> BodyFieldItem:
        if self.field_type == "choice" and not [item for item in self.options if item.strip()]:
            raise ValueError("a choice field needs at least one option")
        if self.field_type == "money" and "currency" not in self.model_fields_set:
            self.currency = "VND"
        if (
            self.min_length is not None
            and self.max_length is not None
            and self.min_length > self.max_length
        ):
            raise ValueError("min_length cannot exceed max_length")
        if self.minimum is not None and self.maximum is not None and self.minimum > self.maximum:
            raise ValueError("minimum cannot exceed maximum")
        if self.field_type not in {"number", "money"} and any(
            value is not None for value in (self.minimum, self.maximum, self.decimal_places)
        ):
            raise ValueError("numeric rules require a number or money field")
        return self


class BodyFixedItem(StrictModel):
    kind: Literal["fixed"]
    text: str = Field(min_length=1, max_length=4000)


BodySectionItem = Annotated[BodyFieldItem | BodyFixedItem, Field(discriminator="kind")]


class BodySectionSpec(StrictModel):
    id: str = Field(pattern=r"^[a-z][a-z0-9_]{0,40}$")
    title: str = Field(default="", max_length=255)
    items: list[BodySectionItem] = Field(default_factory=list)


class PresetTemplateComposition(StrictModel):
    can_cu: BlockToggleSpec = Field(default_factory=BlockToggleSpec)
    kinh_gui: BlockToggleSpec = Field(default_factory=BlockToggleSpec)
    tham_quyen_ban_hanh: BlockToggleSpec = Field(default_factory=BlockToggleSpec)
    theo_de_nghi: BlockToggleSpec = Field(default_factory=BlockToggleSpec)
    noi_nhan_fixed: list[str] = Field(default_factory=list)
    noi_nhan_fillable: bool = True
    ho_ten_fixed: str | None = None
    heading_style: HeadingStyle = "default"
    body_sections: list[BodySectionSpec] = Field(default_factory=list)

    @model_validator(mode="after")
    def unique_section_and_field_keys(self) -> PresetTemplateComposition:
        section_ids = [section.id for section in self.body_sections]
        if len(section_ids) != len(set(section_ids)):
            raise ValueError("section ids must be unique")
        keys = [
            item.key
            for section in self.body_sections
            for item in section.items
            if isinstance(item, BodyFieldItem)
        ]
        if len(keys) != len(set(keys)):
            raise ValueError("field keys must be unique")
        reserved = sorted(set(keys) & RESERVED_FIELD_KEYS)
        if reserved:
            raise ValueError(
                "field keys are reserved by the document skeleton: " + ", ".join(reserved)
            )
        return self


def lock_org_constant(value: str) -> str:
    """Keep locked organisation text from becoming a ``{{marker}}``."""
    return _MARKER.sub(lambda match: "｛｛" if match.group(0) == "{{" else "｝｝", value)


def lock_fixed_text(value: str) -> str:
    """Keep fixed paragraphs from being detected as markers or blank fields."""
    return _BLANK_RUN.sub("⋯", lock_org_constant(value))


def composition_replaces_body(composition: PresetTemplateComposition | None) -> bool:
    """True when the caller sent an outline that should replace the legacy body slot."""
    if composition is None:
        return False
    return bool(composition.body_sections) or composition.heading_style != "default"


def starter_heading_style(key: str) -> HeadingStyle:
    if key == "quyet_dinh":
        return "dieu"
    if key in {
        "ke_hoach",
        "bao_cao",
        "thong_bao",
        "huong_dan",
        "chuong_trinh",
        "quy_che",
        "quy_dinh",
    }:
        return "muc_la_ma"
    if key in {"to_trinh", "cong_van"}:
        return "none"
    return "default"


def parse_body_sections(raw: object) -> list[BodySectionSpec]:
    """Read ``default_body_sections`` from a document-type entry. Invalid entries are skipped."""
    if not isinstance(raw, list):
        return []
    sections: list[BodySectionSpec] = []
    for item in raw:
        try:
            sections.append(BodySectionSpec.model_validate(item))
        except ValueError:
            continue
    return sections


def _mapping(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def heading_paragraph(
    style: HeadingStyle,
    index: int,
    title: str,
    advanced: dict[str, Any],
) -> tuple[str, str] | None:
    """Return ``(role, text)`` for one section heading, or None for prose without a title."""
    cleaned = title.strip()
    if style in {"default", "none"}:
        return ("body", lock_fixed_text(cleaned)) if cleaned else None
    numbering = _mapping(advanced.get("numbering"))
    formats = _mapping(numbering.get("formats"))
    sequences = _mapping(numbering.get("sequences"))
    roman_seq = sequences.get("roman")
    if isinstance(roman_seq, list) and index < len(roman_seq):
        roman = str(roman_seq[index])
    elif index < len(DEFAULT_ROMAN):
        roman = DEFAULT_ROMAN[index]
    else:
        roman = str(index + 1)
    arabic = str(index + 1)
    fallback = {"muc_la_ma": "{roman}. ", "dieu": "Điều {arabic}. ", "khoan": "{arabic}. "}[style]
    raw_pattern = formats.get(style)
    pattern = str(raw_pattern) if raw_pattern else fallback
    try:
        label = pattern.format(roman=roman, arabic=arabic)
    except (IndexError, KeyError, ValueError):
        label = fallback.format(roman=roman, arabic=arabic)
    text = f"{label}{cleaned}".strip()
    return style, lock_fixed_text(text)
