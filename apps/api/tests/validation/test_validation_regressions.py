from __future__ import annotations

import json
from typing import Any

import pytest

from app.core.models import TemplateField
from app.modules.validation.service import validate_field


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

