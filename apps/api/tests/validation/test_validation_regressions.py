from __future__ import annotations

import json
from typing import Any

import pytest

from app.contracts.validation import FindingStatus
from app.core.models import TemplateField
from app.modules.validation.service import check_values, validate_field


def doc_json(*blocks: dict[str, Any]) -> str:
    return json.dumps({"type": "doc", "content": list(blocks)}, ensure_ascii=False)



def paragraph(text: str) -> dict[str, Any]:
    return {"type": "paragraph", "content": [{"type": "text", "text": text}]}



def field(field_type: str, rules: list[dict[str, Any]] | None = None) -> TemplateField:
    return TemplateField(
        template_id=1,
        field_key="f",
        label="F",
        field_type=field_type,
        is_required=False,
        automatic_rules=rules or [],
        semantic_criteria=[],
        choice_options=[],
    )



@pytest.mark.parametrize(
    ("rule", "text", "fails"),
    [("min_length", "ab", True), ("max_length", "ab", False)],
)
def test_long_text_length_rules_measure_visible_text(rule: str, text: str, fails: bool) -> None:
    findings = validate_field(
        field("long_text", [{"rule_type": rule, "value": 20}]), doc_json(paragraph(text))
    )

    assert bool(findings) is fails



def test_malformed_rich_text_is_a_type_finding() -> None:
    findings = validate_field(field("long_text"), "{broken")

    assert [finding.code for finding in findings] == ["type.f"]



@pytest.mark.parametrize("value", ["NaN", "Infinity", "-inf"])
def test_non_finite_numbers_are_type_errors(value: str) -> None:
    findings = validate_field(field("number", [{"rule_type": "minimum", "value": 0}]), value)

    assert [finding.code for finding in findings] == ["type.f"]



@pytest.mark.parametrize(
    ("rule_type", "expected"),
    [("minimum", "not-a-number"), ("maximum", ""), ("minimum", None)],
)
def test_invalid_numeric_rule_threshold_does_not_crash_validation(
    rule_type: str, expected: Any
) -> None:
    findings = validate_field(field("number", [{"rule_type": rule_type, "value": expected}]), "10")

    assert findings == []


@pytest.mark.parametrize(
    ("field_type", "rule_type", "threshold", "value", "fails"),
    [
        ("short_text", "min_length", 20, "a" * 19, True),
        ("short_text", "min_length", 20, "a" * 20, False),
        ("short_text", "min_length", 20, "a" * 21, False),
        ("short_text", "max_length", 20, "a" * 19, False),
        ("short_text", "max_length", 20, "a" * 20, False),
        ("short_text", "max_length", 20, "a" * 21, True),
        ("number", "minimum", 0, "-1", True),
        ("number", "minimum", 0, "0", False),
        ("number", "minimum", 0, "1", False),
        ("number", "maximum", 100, "99", False),
        ("number", "maximum", 100, "100", False),
        ("number", "maximum", 100, "101", True),
        ("number", "decimal_places", 2, "1.2", False),
        ("number", "decimal_places", 2, "1.23", False),
        ("number", "decimal_places", 2, "1.234", True),
    ],
)
def test_validation_rule_boundaries(
    field_type: str, rule_type: str, threshold: int, value: str, fails: bool
) -> None:
    target = field(field_type, [{"rule_type": rule_type, "value": threshold}])
    findings = validate_field(target, value)

    assert any(f.status is FindingStatus.FAILED for f in findings) is fails


def test_gate_blocks_required_and_auto_rules_but_not_semantic_findings() -> None:
    semantic_only = TemplateField(
        template_id=1,
        field_key="note",
        label="Ghi chú",
        field_type="short_text",
        is_required=False,
        automatic_rules=[],
        semantic_criteria=[{"id": "c1", "description": "Nêu rõ lý do"}],
        choice_options=[],
    )
    findings, gate = check_values({"note": "Đề xuất hợp lý"}, [semantic_only])
    assert gate.final_export_allowed is True
    assert gate.submit_allowed is True
    assert gate.warning_codes == ["semantic.note.c1"]
    assert findings[0].status is FindingStatus.UNCERTAIN

    required_field = TemplateField(
        template_id=1,
        field_key="title",
        label="Tiêu đề",
        field_type="short_text",
        is_required=True,
        automatic_rules=[],
        semantic_criteria=[],
        choice_options=[],
    )
    _, blocked_gate = check_values({"note": "ok"}, [required_field, semantic_only])
    assert blocked_gate.final_export_allowed is False
    assert blocked_gate.submit_allowed is False
    assert blocked_gate.blocking_codes == ["required.title"]

