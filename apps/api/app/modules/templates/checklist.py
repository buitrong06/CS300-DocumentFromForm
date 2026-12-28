"""UC-A04 Verification Checklist: split instructions, validate rules, and approve."""

from __future__ import annotations

import math
import re
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any, Literal, cast

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.core.models import DocumentTemplate, FormattingPreset, TemplateField
from app.modules.templates.lifecycle import (
    _draft_semantic_criteria,
    fields_for_template,
    owned_template,
)
from app.modules.validation.format_rules import is_supported_format_rule

ChecklistRuleType = Literal[
    "min_length",
    "max_length",
    "minimum",
    "maximum",
    "decimal_places",
    "min_date",
    "max_date",
    "format",
]

ALLOWED_RULES_BY_TYPE: dict[str, frozenset[str]] = {
    "short_text": frozenset({"min_length", "max_length", "format"}),
    "long_text": frozenset({"min_length", "max_length", "format"}),
    "number": frozenset({"minimum", "maximum", "decimal_places"}),
    "amount_of_money": frozenset({"minimum", "maximum", "decimal_places"}),
    "date": frozenset({"min_date", "max_date"}),
    "choice": frozenset(),
}

CHECKLIST_RULE_KEYS = frozenset(
    {
        "min_length",
        "max_length",
        "minimum",
        "maximum",
        "decimal_places",
        "min_date",
        "max_date",
        "format",
    }
)

_LIST_PREFIX_RE = re.compile(r"^\s*(?:[-•*–—]+|\d+[.)]|[a-zA-Z]\))\s+")
_SENTENCE_SPLIT_RE = re.compile(r"(?<!\d)\.\s+(?=[A-ZÀ-Ỹa-zà-ỹ])")
_REQUIRED_ONLY_RE = re.compile(
    r"^(?:trường\s+này\s+)?(?:bắt\s+buộc(?:\s+(?:nhập|điền|chọn))?|"
    r"không\s+được\s+(?:để\s+)?trống|phải\s+(?:nhập|điền)|required|mandatory)\.?$",
    re.IGNORECASE,
)

_LEN_RANGE_RE = re.compile(
    r"(?:từ|from)\s+(\d+)\s*(?:đến|tới|-|–|to)\s*(\d+)\s*(?:ký\s*tự|ki\s*tu|characters?|chars?)",
    re.IGNORECASE,
)
_LEN_MIN_RE = re.compile(
    r"(?:tối\s*thiểu|ít\s*nhất|>=|lớn\s*hơn\s*hoặc\s*bằng|at\s*least|min(?:imum)?)"
    r"\s*(\d+)\s*(?:ký\s*tự|ki\s*tu|characters?|chars?)",
    re.IGNORECASE,
)
_LEN_MAX_RE = re.compile(
    r"(?:tối\s*đa|không\s*(?:vượt\s*)?quá|<=|nhỏ\s*hơn\s*hoặc\s*bằng|dưới|at\s*most|max(?:imum)?)"
    r"\s*(\d+)\s*(?:ký\s*tự|ki\s*tu|characters?|chars?)",
    re.IGNORECASE,
)
_UPPERCASE_RE = re.compile(r"(?:viết\s*hoa|in\s*hoa)\s*(?:toàn\s*bộ|hết|tất\s*cả)", re.IGNORECASE)
_ENDS_DOT_RE = re.compile(r'kết\s*thúc\s*bằng\s*(?:dấu\s*chấm|["“\']?\.["”\']?)', re.IGNORECASE)

_NUM_TOKEN = r"[-+]?\d+(?:[.,]\d+)*"
_SCALES = {
    "nghìn": 1_000,
    "ngàn": 1_000,
    "triệu": 1_000_000,
    "tr": 1_000_000,
    "tỷ": 1_000_000_000,
    "tỉ": 1_000_000_000,
}
_SCALE_WORD = rf"(?:{'|'.join(_SCALES)})\b"
_AMOUNT = rf"({_NUM_TOKEN})(?![\d.,]*\d)(?:\s*({_SCALE_WORD}))?"
# "1 tỷ 200 triệu", "5 nghìn tỷ", "2 triệu rưỡi": more than one number or scale word.
# "10 chữ số", "20 ký tự": the number counts digits or characters, it is not the value.
_NOT_A_PLAIN_AMOUNT_RE = re.compile(
    rf"\s*(?:\d|{_SCALE_WORD}|rưỡi|chữ\s*số|số\s*thập\s*phân|decimal|ký\s*tự|ki\s*tu|char)",
    re.IGNORECASE,
)
_NUM_RANGE_RE = re.compile(
    rf"(?:từ|from)\s+{_AMOUNT}\s*(?:đến|tới|-|–|to)\s+{_AMOUNT}",
    re.IGNORECASE,
)
_NUM_MIN_RE = re.compile(
    rf"(?:tối\s*thiểu|ít\s*nhất|>=|lớn\s*hơn\s*hoặc\s*bằng|at\s*least|min(?:imum)?)\s*{_AMOUNT}",
    re.IGNORECASE,
)
_NUM_MAX_RE = re.compile(
    rf"(?:tối\s*đa|không\s*(?:vượt\s*)?quá|<=|nhỏ\s*hơn\s*hoặc\s*bằng|at\s*most|max(?:imum)?)"
    rf"\s*{_AMOUNT}",
    re.IGNORECASE,
)
_NON_NEGATIVE_RE = re.compile(r"\b(?:không\s*âm|số\s*không\s*âm)\b", re.IGNORECASE)
_DECIMAL_PLACES_RE = re.compile(
    r"(?:tối\s*đa|<=)?\s*(\d+)\s*(?:chữ\s*số\s*thập\s*phân|số\s*thập\s*phân|decimal\s*places?)",
    re.IGNORECASE,
)
_INTEGER_RE = re.compile(r"\b(?:số\s*nguyên|integer)\b", re.IGNORECASE)

_DATE_TOKEN = r"(\d{1,4}[-/]\d{1,2}[-/]\d{1,4})"
_DATE_MIN_RE = re.compile(
    rf"(?:kể\s*từ\s*ngày|từ\s*ngày|sau\s*ngày|không\s*trước\s*ngày|>=|from)\s*{_DATE_TOKEN}",
    re.IGNORECASE,
)
_DATE_MAX_RE = re.compile(
    rf"(?:đến\s*ngày|trước\s*ngày|không\s*sau\s*ngày|chậm\s*nhất(?:\s*ngày)?|<=|until|before)"
    rf"\s*{_DATE_TOKEN}",
    re.IGNORECASE,
)


class ChecklistIssue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field_key: str
    code: str
    message: str


class ChecklistValidationError(ValueError):
    def __init__(self, issues: list[ChecklistIssue]) -> None:
        self.issues = issues
        super().__init__(issues[0].message if issues else "Checklist validation failed")


class ChecklistStateError(ValueError):
    def __init__(self, status_code: int, detail: str) -> None:
        self.status_code = status_code
        self.detail = detail
        super().__init__(detail)


class AutomaticRuleItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rule_type: str = Field(min_length=1, max_length=64)
    value: int | float | str
    source_text: str | None = None


class SemanticCriterionItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=120)
    criterion: str = Field(min_length=1, max_length=2_000)
    check_at: Literal["draft"] = "draft"
    source: Literal["instruction", "preset", "manual"] = "manual"


class FieldChecklistState(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field_key: str
    label: str
    field_type: str
    is_required: bool
    instructions: str | None
    automatic_rules: list[AutomaticRuleItem] = Field(default_factory=list)
    semantic_criteria: list[SemanticCriterionItem] = Field(default_factory=list)
    skipped_required_clauses: list[str] = Field(default_factory=list)


class TemplateChecklistView(BaseModel):
    model_config = ConfigDict(extra="forbid")

    template_id: int
    status: Literal["draft", "published", "archived"]
    checklist_approved: bool
    fields: list[FieldChecklistState]


class UpdateChecklistField(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field_key: str = Field(min_length=1, max_length=255)
    automatic_rules: list[AutomaticRuleItem] = Field(default_factory=list)
    semantic_criteria: list[SemanticCriterionItem] = Field(default_factory=list)


class ApproveChecklistRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    fields: list[UpdateChecklistField]
    approve: bool = True


def _parse_vn_number(raw: str) -> int | float | None:
    cleaned = raw.strip()
    # Vietnamese thousands grouping like 50.000.000 or 1.500 (dot + 3 digits).
    if re.fullmatch(r"[-+]?\d{1,3}(?:\.\d{3})+", cleaned):
        cleaned = cleaned.replace(".", "")
    elif "," in cleaned and "." not in cleaned:
        if re.fullmatch(r"[-+]?\d{1,3}(?:,\d{3})+", cleaned):
            cleaned = cleaned.replace(",", "")
        else:
            cleaned = cleaned.replace(",", ".")
    elif "." in cleaned and "," in cleaned:
        cleaned = cleaned.replace(".", "").replace(",", ".")
    try:
        dec = Decimal(cleaned)
    except InvalidOperation:
        return None
    if not dec.is_finite():
        return None
    return int(dec) if dec == dec.to_integral_value() else float(dec)


def _parse_amount(number: str, scale: str | None) -> int | float | None:
    value = _parse_vn_number(number)
    if value is None or scale is None:
        return value
    scaled = Decimal(str(value)) * _SCALES[scale.casefold()]
    return int(scaled) if scaled == scaled.to_integral_value() else float(scaled)


def _extract_amount_bounds(clause: str) -> list[tuple[str, int | float]]:
    """Read minimum/maximum amounts; an amount that is not fully understood gives no bound."""

    def is_plain(match: re.Match[str]) -> bool:
        return _NOT_A_PLAIN_AMOUNT_RE.match(clause, match.end()) is None

    rng = _NUM_RANGE_RE.search(clause)
    if rng is not None:
        if not is_plain(rng):
            return []
        low_number, low_scale, high_number, high_scale = rng.groups()
        low, high = _parse_amount(low_number, low_scale), _parse_amount(high_number, high_scale)
        if low_scale is None and high_scale is not None and low is not None and abs(low) < 1_000:
            low = _parse_amount(low_number, high_scale)  # "từ 1 đến 5 triệu"
        bounds = [("minimum", low), ("maximum", high)]
    else:
        bounds = [
            (rule_type, _parse_amount(*match.groups()))
            for rule_type, pattern in (("minimum", _NUM_MIN_RE), ("maximum", _NUM_MAX_RE))
            if (match := pattern.search(clause)) is not None and is_plain(match)
        ]
    return [(rule_type, value) for rule_type, value in bounds if value is not None]


def _parse_date_token(raw: str) -> str | None:
    parts = re.split(r"[-/]", raw.strip())
    if len(parts) != 3:
        return None
    try:
        a, b, c = (int(p) for p in parts)
        parsed = date(a, b, c) if len(parts[0]) == 4 else date(c, b, a)
    except ValueError:
        return None
    return parsed.isoformat()


def split_instruction_clauses(instructions: str | None) -> list[str]:
    """Split field instructions into individual requirement clauses."""
    if not instructions or not instructions.strip():
        return []
    clauses: list[str] = []
    for raw_line in instructions.splitlines():
        line = _LIST_PREFIX_RE.sub("", raw_line).strip()
        if not line:
            continue
        for semi_part in line.split(";"):
            part = semi_part.strip()
            if not part:
                continue
            for sentence in _SENTENCE_SPLIT_RE.split(part):
                cleaned = sentence.strip().rstrip(";").strip()
                if cleaned:
                    clauses.append(cleaned)
    return clauses


def _extract_rules_from_clause(field_type: str, clause: str) -> list[AutomaticRuleItem]:
    found: list[AutomaticRuleItem] = []
    if field_type in {"short_text", "long_text"}:
        rng = _LEN_RANGE_RE.search(clause)
        if rng:
            found.append(
                AutomaticRuleItem(
                    rule_type="min_length", value=int(rng.group(1)), source_text=clause
                )
            )
            found.append(
                AutomaticRuleItem(
                    rule_type="max_length", value=int(rng.group(2)), source_text=clause
                )
            )
        else:
            mn = _LEN_MIN_RE.search(clause)
            if mn:
                found.append(
                    AutomaticRuleItem(
                        rule_type="min_length", value=int(mn.group(1)), source_text=clause
                    )
                )
            mx = _LEN_MAX_RE.search(clause)
            if mx:
                found.append(
                    AutomaticRuleItem(
                        rule_type="max_length", value=int(mx.group(1)), source_text=clause
                    )
                )
        if _UPPERCASE_RE.search(clause):
            found.append(
                AutomaticRuleItem(rule_type="format", value="uppercase", source_text=clause)
            )
        elif _ENDS_DOT_RE.search(clause):
            found.append(
                AutomaticRuleItem(rule_type="format", value="ends:.", source_text=clause)
            )
    elif field_type in {"number", "amount_of_money"}:
        for rule_type, amount in _extract_amount_bounds(clause):
            found.append(AutomaticRuleItem(rule_type=rule_type, value=amount, source_text=clause))
        if not found and _NON_NEGATIVE_RE.search(clause):
            found.append(AutomaticRuleItem(rule_type="minimum", value=0, source_text=clause))
        dec = _DECIMAL_PLACES_RE.search(clause)
        if dec:
            found.append(
                AutomaticRuleItem(
                    rule_type="decimal_places", value=int(dec.group(1)), source_text=clause
                )
            )
        elif _INTEGER_RE.search(clause):
            found.append(
                AutomaticRuleItem(rule_type="decimal_places", value=0, source_text=clause)
            )
    elif field_type == "date":
        mn_d = _DATE_MIN_RE.search(clause)
        if mn_d:
            iso = _parse_date_token(mn_d.group(1))
            if iso:
                found.append(AutomaticRuleItem(rule_type="min_date", value=iso, source_text=clause))
        mx_d = _DATE_MAX_RE.search(clause)
        if mx_d:
            iso = _parse_date_token(mx_d.group(1))
            if iso:
                found.append(AutomaticRuleItem(rule_type="max_date", value=iso, source_text=clause))
    return found


def _parts_without_rule(field_type: str, clause: str) -> list[str]:
    """Return the comma-separated parts of a clause that its automatic rules do not cover."""
    parts = [part.strip() for part in re.split(r",\s+", clause) if part.strip()]
    rules_by_part = {part: _extract_rules_from_clause(field_type, part) for part in parts}
    covered = {(r.rule_type, r.value) for rules in rules_by_part.values() for r in rules}
    whole = {(r.rule_type, r.value) for r in _extract_rules_from_clause(field_type, clause)}
    if covered != whole:  # the rule needs the full clause, so the clause cannot be split
        return []
    return [
        part
        for part, rules in rules_by_part.items()
        if not rules and not _REQUIRED_ONLY_RE.match(part)
    ]


def _is_display_only_rule(raw: dict[str, Any]) -> bool:
    """Display hints (currency, vn_long_date) live in automatic_rules for DOCX rendering only."""
    rule_type = raw.get("rule_type")
    if rule_type == "currency":
        return True
    if rule_type == "format":
        value = raw.get("value")
        return isinstance(value, str) and value.partition(":")[0] == "vn_long_date"
    return False


def _existing_rules(field: TemplateField) -> list[AutomaticRuleItem]:
    items: list[AutomaticRuleItem] = []
    for raw in field.automatic_rules:
        if not isinstance(raw, dict) or _is_display_only_rule(raw):
            continue
        rule_type = raw.get("rule_type")
        value = raw.get("value")
        if (
            isinstance(rule_type, str)
            and rule_type in CHECKLIST_RULE_KEYS
            and isinstance(value, (int, float, str))
            and not isinstance(value, bool)
        ):
            items.append(AutomaticRuleItem(rule_type=rule_type, value=value))
    return items


def _existing_criteria(field: TemplateField) -> list[SemanticCriterionItem]:
    items: list[SemanticCriterionItem] = []
    for idx, raw in enumerate(field.semantic_criteria, start=1):
        if not isinstance(raw, dict):
            continue
        text = raw.get("criterion") or raw.get("description")
        if not isinstance(text, str) or not text.strip():
            continue
        cid = str(raw.get("id") or f"criterion_{idx}").strip()
        src = raw.get("source")
        source: Literal["instruction", "preset", "manual"] = (
            src if src in {"instruction", "preset", "manual"} else "manual"
        )
        items.append(SemanticCriterionItem(id=cid, criterion=text.strip(), source=source))
    return items


def _field_state(field: TemplateField) -> FieldChecklistState:
    return FieldChecklistState(
        field_key=field.field_key,
        label=field.label,
        field_type=field.field_type,
        is_required=field.is_required,
        instructions=field.instructions,
        automatic_rules=_existing_rules(field),
        semantic_criteria=_existing_criteria(field),
    )


def propose_field_checklist(
    field: TemplateField,
    *,
    preset_unruled: dict[str, Any] | None = None,
) -> FieldChecklistState:
    """Split field instructions into proposed automatic rules and semantic criteria."""
    rules_by_type: dict[str, AutomaticRuleItem] = {
        item.rule_type: item for item in _existing_rules(field)
    }
    criteria = list(_existing_criteria(field))
    seen_criteria = {item.criterion.casefold() for item in criteria}
    used_ids = {item.id for item in criteria}
    skipped_required: list[str] = []
    from_instructions: set[str] = set()

    def next_criterion_id(prefix: str) -> str:
        idx = 1
        while f"{prefix}_{idx}" in used_ids:
            idx += 1
        cid = f"{prefix}_{idx}"
        used_ids.add(cid)
        return cid

    for clause in split_instruction_clauses(field.instructions):
        if _REQUIRED_ONLY_RE.match(clause):
            skipped_required.append(clause)
            continue
        extracted = _extract_rules_from_clause(field.field_type, clause)
        for rule in extracted:
            # The first clause wins, but the current instruction replaces a previously saved rule.
            if rule.rule_type not in from_instructions:
                from_instructions.add(rule.rule_type)
                rules_by_type[rule.rule_type] = rule
        qualitative = _parts_without_rule(field.field_type, clause) if extracted else [clause]
        for text in qualitative:
            if text.casefold() in seen_criteria:
                continue
            seen_criteria.add(text.casefold())
            criteria.append(
                SemanticCriterionItem(
                    id=next_criterion_id("instr"),
                    criterion=text,
                    source="instruction",
                )
            )

    if preset_unruled:
        for raw in _draft_semantic_criteria(preset_unruled, field.field_key):
            text = str(raw.get("criterion") or raw.get("description") or "").strip()
            if not text or text.casefold() in seen_criteria:
                continue
            cid = str(raw.get("id") or "").strip() or next_criterion_id("preset")
            if cid in used_ids:
                cid = next_criterion_id(cid)
            else:
                used_ids.add(cid)
            seen_criteria.add(text.casefold())
            criteria.append(SemanticCriterionItem(id=cid, criterion=text, source="preset"))

    return FieldChecklistState(
        field_key=field.field_key,
        label=field.label,
        field_type=field.field_type,
        is_required=field.is_required,
        instructions=field.instructions,
        automatic_rules=list(rules_by_type.values()),
        semantic_criteria=criteria,
        skipped_required_clauses=skipped_required,
    )


def validate_checklist_update(
    fields_by_key: dict[str, TemplateField],
    updates: list[UpdateChecklistField],
) -> None:
    """Validate rule compatibility, value bounds, and contradictions (UC-A04 step 4 / A2)."""
    issues: list[ChecklistIssue] = []
    seen_fields: set[str] = set()

    for entry in updates:
        if entry.field_key in seen_fields:
            issues.append(
                ChecklistIssue(
                    field_key=entry.field_key,
                    code="duplicate_field",
                    message=f"Trường '{entry.field_key}' bị lặp trong danh mục kiểm tra.",
                )
            )
            continue
        seen_fields.add(entry.field_key)
        field = fields_by_key.get(entry.field_key)
        if field is None:
            issues.append(
                ChecklistIssue(
                    field_key=entry.field_key,
                    code="unknown_field",
                    message=f"Trường '{entry.field_key}' không tồn tại trong mẫu biểu.",
                )
            )
            continue

        allowed = ALLOWED_RULES_BY_TYPE.get(field.field_type, frozenset())
        values_by_type: dict[str, Any] = {}
        for rule in entry.automatic_rules:
            rt = rule.rule_type
            if rt == "required":
                issues.append(
                    ChecklistIssue(
                        field_key=field.field_key,
                        code="required_not_in_checklist",
                        message=(
                            f"{field.label}: cờ bắt buộc được cấu hình ở UC-A03, "
                            "không thuộc danh mục kiểm tra."
                        ),
                    )
                )
                continue
            if rt not in allowed:
                issues.append(
                    ChecklistIssue(
                        field_key=field.field_key,
                        code="incompatible_rule",
                        message=(
                            f"{field.label}: quy tắc '{rt}' không áp dụng cho kiểu "
                            f"{field.field_type}."
                        ),
                    )
                )
                continue
            if rt in values_by_type:
                issues.append(
                    ChecklistIssue(
                        field_key=field.field_key,
                        code="duplicate_rule",
                        message=f"{field.label}: quy tắc '{rt}' bị trùng lặp.",
                    )
                )
                continue

            parsed_val = _validate_single_rule_value(field, rt, rule.value, issues)
            if parsed_val is not None:
                values_by_type[rt] = parsed_val

        # Cross-rule contradiction checks (UC-A04 A2).
        if (
            "min_length" in values_by_type
            and "max_length" in values_by_type
            and values_by_type["min_length"] > values_by_type["max_length"]
        ):
            issues.append(
                ChecklistIssue(
                    field_key=field.field_key,
                    code="conflicting_length",
                    message=(
                        f"{field.label}: số ký tự tối thiểu ({values_by_type['min_length']}) "
                        f"không được lớn hơn tối đa ({values_by_type['max_length']})."
                    ),
                )
            )
        if (
            "minimum" in values_by_type
            and "maximum" in values_by_type
            and values_by_type["minimum"] > values_by_type["maximum"]
        ):
            issues.append(
                ChecklistIssue(
                    field_key=field.field_key,
                    code="conflicting_range",
                    message=(
                        f"{field.label}: giá trị nhỏ nhất ({values_by_type['minimum']}) "
                        f"không được lớn hơn giá trị lớn nhất ({values_by_type['maximum']})."
                    ),
                )
            )
        if (
            "min_date" in values_by_type
            and "max_date" in values_by_type
            and values_by_type["min_date"] > values_by_type["max_date"]
        ):
            issues.append(
                ChecklistIssue(
                    field_key=field.field_key,
                    code="conflicting_date_range",
                    message=(
                        f"{field.label}: ngày bắt đầu ({values_by_type['min_date'].isoformat()}) "
                        f"không được sau ngày kết thúc ({values_by_type['max_date'].isoformat()})."
                    ),
                )
            )

        seen_criterion_ids: set[str] = set()
        for item in entry.semantic_criteria:
            if not item.criterion.strip():
                issues.append(
                    ChecklistIssue(
                        field_key=field.field_key,
                        code="empty_criterion",
                        message=f"{field.label}: nội dung tiêu chí ngữ nghĩa không được để trống.",
                    )
                )
            if item.id in seen_criterion_ids:
                issues.append(
                    ChecklistIssue(
                        field_key=field.field_key,
                        code="duplicate_criterion_id",
                        message=f"{field.label}: mã tiêu chí '{item.id}' bị trùng lặp.",
                    )
                )
            seen_criterion_ids.add(item.id)

    if issues:
        raise ChecklistValidationError(issues)


def _validate_single_rule_value(
    field: TemplateField,
    rule_type: str,
    value: int | float | str,
    issues: list[ChecklistIssue],
) -> Any | None:
    if rule_type in {"min_length", "max_length", "decimal_places"}:
        if isinstance(value, bool) or not isinstance(value, int):
            issues.append(
                ChecklistIssue(
                    field_key=field.field_key,
                    code="invalid_rule_value",
                    message=f"{field.label}: giá trị của '{rule_type}' phải là số nguyên.",
                )
            )
            return None
        if rule_type == "min_length" and value < 0:
            issues.append(
                ChecklistIssue(
                    field_key=field.field_key,
                    code="invalid_rule_value",
                    message=f"{field.label}: số ký tự tối thiểu phải >= 0.",
                )
            )
            return None
        if rule_type == "max_length" and value < 1:
            issues.append(
                ChecklistIssue(
                    field_key=field.field_key,
                    code="invalid_rule_value",
                    message=f"{field.label}: số ký tự tối đa phải >= 1.",
                )
            )
            return None
        if rule_type == "decimal_places" and not (0 <= value <= 6):
            issues.append(
                ChecklistIssue(
                    field_key=field.field_key,
                    code="invalid_rule_value",
                    message=f"{field.label}: số chữ số thập phân phải từ 0 đến 6.",
                )
            )
            return None
        return value

    if rule_type in {"minimum", "maximum"}:
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(
            float(value)
        ):
            issues.append(
                ChecklistIssue(
                    field_key=field.field_key,
                    code="invalid_rule_value",
                    message=f"{field.label}: giá trị của '{rule_type}' phải là số hợp lệ.",
                )
            )
            return None
        return Decimal(str(value))

    if rule_type in {"min_date", "max_date"}:
        if not isinstance(value, str):
            issues.append(
                ChecklistIssue(
                    field_key=field.field_key,
                    code="invalid_rule_value",
                    message=f"{field.label}: giá trị của '{rule_type}' phải có dạng YYYY-MM-DD.",
                )
            )
            return None
        try:
            return date.fromisoformat(value)
        except ValueError:
            issues.append(
                ChecklistIssue(
                    field_key=field.field_key,
                    code="invalid_rule_value",
                    message=f"{field.label}: ngày '{value}' không đúng định dạng YYYY-MM-DD.",
                )
            )
            return None

    if rule_type == "format":
        if not is_supported_format_rule(value):
            issues.append(
                ChecklistIssue(
                    field_key=field.field_key,
                    code="invalid_format_rule",
                    message=f"{field.label}: định dạng '{value}' chưa được hỗ trợ.",
                )
            )
            return None
        return value

    return None


def get_template_checklist(
    db: Session, owner_id: int, template_id: int
) -> TemplateChecklistView | None:
    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            return None
        template, _ = row
        fields = fields_for_template(db, template.id)
        return TemplateChecklistView(
            template_id=template.id,
            status=cast(Literal["draft", "published", "archived"], template.status),
            checklist_approved=template.checklist_approved,
            fields=[_field_state(field) for field in fields],
        )


def propose_template_checklist(
    db: Session, owner_id: int, template_id: int
) -> TemplateChecklistView | None:
    """Statelessly propose automatic rules and semantic criteria from field instructions."""
    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            return None
        template, _ = row
        if template.status != "draft":
            raise ChecklistStateError(409, "Published Templates cannot be reconfigured in place")
        if template.is_one_off:
            raise ChecklistStateError(
                422, "One-off personal documents do not support a verification checklist"
            )
        fields = fields_for_template(db, template.id)
        preset_unruled: dict[str, Any] | None = None
        if template.preset_id is not None:
            preset = db.get(FormattingPreset, template.preset_id)
            if preset is not None and isinstance(preset.unruled, dict):
                preset_unruled = preset.unruled
        return TemplateChecklistView(
            template_id=template.id,
            status="draft",
            checklist_approved=template.checklist_approved,
            fields=[
                propose_field_checklist(field, preset_unruled=preset_unruled)
                for field in fields
            ],
        )


def save_template_checklist(
    db: Session,
    owner_id: int,
    template_id: int,
    request: ApproveChecklistRequest,
) -> TemplateChecklistView | None:
    """Validate and save/approve the template's verification checklist (UC-A04 steps 4-5)."""
    with db.begin():
        row = owned_template(db, owner_id, template_id, for_update=True)
        if row is None:
            return None
        template, _ = row
        if template.status != "draft":
            raise ChecklistStateError(409, "Published Templates cannot be reconfigured in place")
        if template.is_one_off:
            raise ChecklistStateError(
                422, "One-off personal documents do not support a verification checklist"
            )
        fields = fields_for_template(db, template.id)
        fields_by_key = {field.field_key: field for field in fields}
        validate_checklist_update(fields_by_key, request.fields)

        updates_by_key = {item.field_key: item for item in request.fields}
        for field in fields:
            update = updates_by_key.get(field.field_key)
            if update is None:
                continue
            preserved_display = [
                raw
                for raw in field.automatic_rules
                if isinstance(raw, dict) and _is_display_only_rule(raw)
            ]
            field.automatic_rules = [
                {"rule_type": rule.rule_type, "value": rule.value}
                for rule in update.automatic_rules
            ] + preserved_display
            field.semantic_criteria = [
                {
                    "id": item.id,
                    "criterion": item.criterion.strip(),
                    "description": item.criterion.strip(),
                    "check_at": "draft",
                    "source": item.source,
                }
                for item in update.semantic_criteria
            ]

        _sync_extraction_state(template, fields_by_key, updates_by_key)
        template.checklist_approved = request.approve
        db.flush()
        return TemplateChecklistView(
            template_id=template.id,
            status="draft",
            checklist_approved=template.checklist_approved,
            fields=[_field_state(field) for field in fields],
        )


def _sync_extraction_state(
    template: DocumentTemplate,
    fields_by_key: dict[str, TemplateField],
    updates_by_key: dict[str, UpdateChecklistField],
) -> None:
    """Keep extraction_state in sync so a subsequent UC-A03 save preserves checklist edits."""
    state = template.extraction_state
    if not isinstance(state, dict) or not isinstance(state.get("candidates"), list):
        return
    new_candidates: list[Any] = []
    for raw_candidate in state["candidates"]:
        if not isinstance(raw_candidate, dict):
            new_candidates.append(raw_candidate)
            continue
        cid = raw_candidate.get("id")
        if isinstance(cid, str) and cid in updates_by_key and cid in fields_by_key:
            field = fields_by_key[cid]
            candidate = dict(raw_candidate)
            raw_rules = candidate.get("rules")
            old_rules: dict[str, Any] = raw_rules if isinstance(raw_rules, dict) else {}
            next_rules: dict[str, Any] = {"required": bool(old_rules.get("required", False))}
            if old_rules.get("currency") is not None:
                next_rules["currency"] = old_rules["currency"]
            for rule in field.automatic_rules:
                if isinstance(rule, dict) and rule.get("rule_type") in CHECKLIST_RULE_KEYS:
                    next_rules[str(rule["rule_type"])] = rule.get("value")
            candidate["rules"] = next_rules
            candidate["semantic_criteria"] = list(field.semantic_criteria)
            new_candidates.append(candidate)
        else:
            new_candidates.append(raw_candidate)
    template.extraction_state = {
        **state,
        "candidates": new_candidates,
        "revision": int(state.get("revision", 1)) + 1,
    }
