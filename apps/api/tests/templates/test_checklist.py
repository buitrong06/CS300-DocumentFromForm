"""UC-A04 Verification Checklist unit and PostgreSQL integration tests."""

from __future__ import annotations

from types import SimpleNamespace
from typing import cast
from urllib.parse import quote
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import DocumentTemplate, TemplateField, User
from app.modules.templates.checklist import (
    AutomaticRuleItem,
    ChecklistValidationError,
    SemanticCriterionItem,
    UpdateChecklistField,
    propose_field_checklist,
    split_instruction_clauses,
    validate_checklist_update,
)
from app.modules.templates.schemas import CandidateStatus, FieldType
from app.modules.templates.store import DOCX_MEDIA_TYPE
from tests.fixtures.docx import docx_with_body


def _fake_field(
    key: str,
    field_type: str,
    instructions: str | None = None,
    *,
    is_required: bool = False,
    automatic_rules: list[dict[str, object]] | None = None,
) -> TemplateField:
    return cast(
        TemplateField,
        SimpleNamespace(
            field_key=key,
            label=key.replace("_", " ").title(),
            field_type=field_type,
            is_required=is_required,
            instructions=instructions,
            automatic_rules=automatic_rules or [],
            semantic_criteria=[],
        ),
    )


def test_propose_splits_instructions_into_rules_and_semantic_criteria() -> None:
    """UC-A04 TC01 + TC02: deterministic rules extracted, required skipped, qualitative kept."""
    clauses = split_instruction_clauses(
        "Bắt buộc nhập; Tối thiểu 20 ký tự, tối đa 100 ký tự; "
        "Nêu rõ mục tiêu và đối tượng tham gia"
    )
    assert len(clauses) == 3

    text_field = _fake_field(
        "ly_do",
        "long_text",
        "Bắt buộc; Tối thiểu 20 ký tự, tối đa 100 ký tự; Nêu rõ mục tiêu và đối tượng tham gia",
        is_required=True,
    )
    proposed = propose_field_checklist(text_field)
    assert proposed.skipped_required_clauses == ["Bắt buộc"]
    assert {(r.rule_type, r.value) for r in proposed.automatic_rules} == {
        ("min_length", 20),
        ("max_length", 100),
    }
    assert [c.criterion for c in proposed.semantic_criteria] == [
        "Nêu rõ mục tiêu và đối tượng tham gia"
    ]

    money_field = _fake_field(
        "kinh_phi",
        "amount_of_money",
        "Từ 1.000.000 đến 50.000.000; số nguyên; Phù hợp định mức chi của trường",
    )
    money_proposed = propose_field_checklist(money_field)
    assert {(r.rule_type, r.value) for r in money_proposed.automatic_rules} == {
        ("minimum", 1_000_000),
        ("maximum", 50_000_000),
        ("decimal_places", 0),
    }
    assert [c.criterion for c in money_proposed.semantic_criteria] == [
        "Phù hợp định mức chi của trường"
    ]

    date_field = _fake_field("ngay_to_chuc", "date", "Từ ngày 01/01/2026; trước ngày 31/12/2026")
    date_proposed = propose_field_checklist(date_field)
    assert {(r.rule_type, r.value) for r in date_proposed.automatic_rules} == {
        ("min_date", "2026-01-01"),
        ("max_date", "2026-12-31"),
    }


@pytest.mark.parametrize(
    ("field_type", "rules", "expected_code"),
    [
        (
            "short_text",
            [
                AutomaticRuleItem(rule_type="min_length", value=50),
                AutomaticRuleItem(rule_type="max_length", value=20),
            ],
            "conflicting_length",
        ),
        (
            "number",
            [
                AutomaticRuleItem(rule_type="minimum", value=100),
                AutomaticRuleItem(rule_type="maximum", value=10),
            ],
            "conflicting_range",
        ),
        (
            "date",
            [
                AutomaticRuleItem(rule_type="min_date", value="2026-12-31"),
                AutomaticRuleItem(rule_type="max_date", value="2026-01-01"),
            ],
            "conflicting_date_range",
        ),
        (
            "short_text",
            [AutomaticRuleItem(rule_type="minimum", value=5)],
            "incompatible_rule",
        ),
        (
            "short_text",
            [AutomaticRuleItem(rule_type="required", value="true")],
            "required_not_in_checklist",
        ),
    ],
)
def test_validate_checklist_rejects_conflicts_and_incompatible_rules(
    field_type: str,
    rules: list[AutomaticRuleItem],
    expected_code: str,
) -> None:
    """UC-A04 TC03 (A2): conflicting or incompatible rules raise ChecklistValidationError."""
    field = _fake_field("f", field_type)
    with pytest.raises(ChecklistValidationError) as exc_info:
        validate_checklist_update(
            {"f": field},
            [UpdateChecklistField(field_key="f", automatic_rules=rules, semantic_criteria=[])],
        )
    assert any(issue.code == expected_code for issue in exc_info.value.issues)


def _create_reviewed_uploaded_template(
    client: TestClient, *, one_off: bool = False
) -> dict[str, object]:
    source = docx_with_body(
        "<w:p><w:r><w:t>Lý do: {{ly_do}}</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>Ngày tổ chức: {{ngay_to_chuc}}</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>Kinh phí: {{kinh_phi}}</w:t></w:r></w:p>"
    )
    url = "/api/templates/uploaded-docx?one_off=true" if one_off else "/api/templates/uploaded-docx"
    created = client.post(
        url,
        content=source,
        headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote("checklist.docx")},
    )
    assert created.status_code == 201, created.text
    template = created.json()
    candidates = []
    for cand in template["review"]["candidates"]:
        item = dict(cand)
        item["status"] = CandidateStatus.ACCEPTED
        if "ly_do" in item["label"].lower() or "lý do" in item["label"].lower():
            item["type"] = FieldType.LONG_TEXT
            item["rules"] = {**item["rules"], "required": True}
            item["instructions"] = [
                {
                    "text": (
                        "Bắt buộc; Tối thiểu 10 ký tự, tối đa 80 ký tự; "
                        "Nêu rõ lý do cụ thể của đề xuất"
                    )
                }
            ]
        elif "ngày" in item["label"].lower() or "ngay" in item["label"].lower():
            item["type"] = FieldType.DATE
            item["instructions"] = [{"text": "Từ ngày 01/01/2026; đến ngày 31/12/2026"}]
        else:
            item["type"] = FieldType.MONEY
            item["rules"] = {**item["rules"], "currency": "VND"}
            item["instructions"] = [{"text": "Không âm; giải trình nguồn kinh phí"}]
        candidates.append(item)

    reviewed = client.put(
        f"/api/templates/{template['id']}/field-review",
        json={"revision": template["review"]["revision"], "candidates": candidates},
    )
    assert reviewed.status_code == 200, reviewed.text
    return cast(dict[str, object], reviewed.json())


def test_checklist_lifecycle_propose_conflict_approve_and_draft_enforcement(
    client: TestClient,
) -> None:
    """UC-A04 TC01-TC04 end-to-end: propose -> reject conflict -> approve -> enforce on Draft."""
    template = _create_reviewed_uploaded_template(client)
    tid = template["id"]
    assert template["checklist_approved"] is False

    # Step 2: propose is stateless and does not persist unapproved rules.
    proposed_resp = client.post(f"/api/templates/{tid}/checklist/propose")
    assert proposed_resp.status_code == 200, proposed_resp.text
    proposed = proposed_resp.json()
    assert proposed["checklist_approved"] is False
    by_type = {field["field_type"]: field for field in proposed["fields"]}
    assert by_type["long_text"]["skipped_required_clauses"] == ["Bắt buộc"]
    assert any(r["rule_type"] == "min_length" for r in by_type["long_text"]["automatic_rules"])
    assert len(by_type["long_text"]["semantic_criteria"]) == 1

    # Verify statelessness: GET still has empty rules/criteria before approval.
    before_approve = client.get(f"/api/templates/{tid}/checklist").json()
    assert before_approve["checklist_approved"] is False
    assert all(f["semantic_criteria"] == [] for f in before_approve["fields"])

    # Step 4 / A2: conflicting rules return 422 with structured issues and do not save.
    bad = client.put(
        f"/api/templates/{tid}/checklist",
        json={
            "approve": True,
            "fields": [
                {
                    "field_key": by_type["long_text"]["field_key"],
                    "automatic_rules": [
                        {"rule_type": "min_length", "value": 100},
                        {"rule_type": "max_length", "value": 20},
                    ],
                    "semantic_criteria": [],
                }
            ],
        },
    )
    assert bad.status_code == 422, bad.text
    assert bad.json()["detail"]["issues"][0]["code"] == "conflicting_length"
    assert client.get(f"/api/templates/{tid}/checklist").json()["checklist_approved"] is False

    # Step 3 & 5: edit/add/remove requirements and approve.
    approve_payload = {
        "approve": True,
        "fields": [
            {
                "field_key": by_type["long_text"]["field_key"],
                "automatic_rules": [
                    {"rule_type": "min_length", "value": 15},
                    {"rule_type": "max_length", "value": 120},
                ],
                "semantic_criteria": [
                    {
                        "id": "manual_1",
                        "criterion": "Nêu rõ mục tiêu và đối tượng thụ hưởng",
                        "check_at": "draft",
                        "source": "manual",
                    }
                ],
            },
            {
                "field_key": by_type["date"]["field_key"],
                "automatic_rules": [
                    {"rule_type": "min_date", "value": "2026-01-01"},
                    {"rule_type": "max_date", "value": "2026-12-31"},
                ],
                "semantic_criteria": [],
            },
            {
                "field_key": by_type["amount_of_money"]["field_key"],
                "automatic_rules": [{"rule_type": "minimum", "value": 0}],
                "semantic_criteria": [],
            },
        ],
    }
    approved_resp = client.put(f"/api/templates/{tid}/checklist", json=approve_payload)
    assert approved_resp.status_code == 200, approved_resp.text
    assert approved_resp.json()["checklist_approved"] is True

    # Currency metadata on money field survived checklist save, and extraction_state synced.
    refreshed = client.get(f"/api/templates/{tid}").json()
    assert refreshed["checklist_approved"] is True
    money_field = next(f for f in refreshed["fields"] if f["field_type"] == "amount_of_money")
    assert any(r.get("rule_type") == "currency" for r in money_field["automatic_rules"])

    # Subsequent UC-A03 field-review save preserves approved semantic_criteria and min_date.
    resaved = client.put(
        f"/api/templates/{tid}/field-review",
        json={
            "revision": refreshed["review"]["revision"],
            "candidates": refreshed["review"]["candidates"],
        },
    )
    assert resaved.status_code == 200, resaved.text
    long_field = next(f for f in resaved.json()["fields"] if f["field_type"] == "long_text")
    assert len(long_field["semantic_criteria"]) == 1

    # Publish -> checklist edits now return 409, GET stays readable.
    published = client.post(f"/api/templates/{tid}/publish")
    assert published.status_code == 200, published.text
    assert client.get(f"/api/templates/{tid}/checklist").status_code == 200
    assert client.put(f"/api/templates/{tid}/checklist", json=approve_payload).status_code == 409
    assert client.post(f"/api/templates/{tid}/checklist/propose").status_code == 409

    # Create a Draft and verify approved rules (min_length & min_date) block Final Export.
    draft = client.post(f"/api/templates/{tid}/drafts", json={"title": "Đề xuất"}).json()
    assert draft["checklist_approved"] is True
    draft_id = draft["draft"]["id"]
    saved_draft = client.put(
        f"/api/drafts/{draft_id}",
        json={
            "expected_version": 1,
            "field_values": {
                by_type["long_text"]["field_key"]: "Quá ngắn",
                by_type["date"]["field_key"]: "2025-12-31",
                by_type["amount_of_money"]["field_key"]: "500000",
            },
        },
    )
    assert saved_draft.status_code == 200, saved_draft.text
    codes = {f["code"] for f in saved_draft.json()["validation"]["findings"]}
    assert f"rule.{by_type['long_text']['field_key']}.min_length" in codes
    assert f"rule.{by_type['date']['field_key']}.min_date" in codes
    assert saved_draft.json()["validation"]["gate"]["final_export_allowed"] is False


def test_optional_checklist_skip_one_off_guard_and_owner_isolation(
    client: TestClient,
    postgres_sessions: sessionmaker[Session],
) -> None:
    """UC-A05 + UC-A07 A2 + UC-C01 + ownership: skip allowed, one-off rejected, outsider 404."""
    # Skip UC-A04 and publish directly -> Draft sees checklist_approved=False.
    template = _create_reviewed_uploaded_template(client)
    tid = template["id"]
    pub = client.post(f"/api/templates/{tid}/publish")
    assert pub.status_code == 200, pub.text
    draft = client.post(f"/api/templates/{tid}/drafts", json={"title": "Không checklist"}).json()
    assert draft["checklist_approved"] is False

    # One-off personal document rejects checklist propose & save (UC-C01).
    one_off = _create_reviewed_uploaded_template(client, one_off=True)
    assert client.post(f"/api/templates/{one_off['id']}/checklist/propose").status_code == 422
    assert (
        client.put(
            f"/api/templates/{one_off['id']}/checklist",
            json={"approve": True, "fields": []},
        ).status_code
        == 422
    )

    # Another user's template returns 404.
    with postgres_sessions.begin() as db:
        other = User(
            firebase_uid=str(uuid4()),
            email=f"{uuid4()}@example.test",
            display_name="Other",
        )
        db.add(other)
        db.flush()
        other_tpl = DocumentTemplate(
            owner_id=other.id,
            slug=f"other-{uuid4().hex[:8]}",
            name="Other",
            source_type="uploaded_docx",
            source_artifact_id=template["source_artifact_id"],
        )
        db.add(other_tpl)
        db.flush()
        other_id = other_tpl.id
    assert client.get(f"/api/templates/{other_id}/checklist").status_code == 404


def test_validate_empty_criterion_rejected() -> None:
    field = _fake_field("f", "short_text")
    with pytest.raises(ChecklistValidationError) as exc_info:
        validate_checklist_update(
            {"f": field},
            [
                UpdateChecklistField(
                    field_key="f",
                    automatic_rules=[],
                    semantic_criteria=[SemanticCriterionItem(id="c1", criterion="   ")],
                )
            ],
        )
    assert exc_info.value.issues[0].code == "empty_criterion"


def test_date_vn_long_date_display_format_is_hidden_and_preserved_on_save(
    client: TestClient,
    postgres_sessions: sessionmaker[Session],
) -> None:
    """Preset date fields carry format=vn_long_date for rendering; checklist must not reject it."""
    template = _create_reviewed_uploaded_template(client)
    tid = cast(int, template["id"])
    with postgres_sessions.begin() as db:
        date_field = db.query(TemplateField).filter_by(template_id=tid, field_type="date").one()
        date_field.automatic_rules = [{"rule_type": "format", "value": "vn_long_date"}]
        date_key = date_field.field_key

    # GET & propose hide the render-only format hint from editable date rules.
    loaded = client.get(f"/api/templates/{tid}/checklist")
    assert loaded.status_code == 200, loaded.text
    date_item = next(f for f in loaded.json()["fields"] if f["field_key"] == date_key)
    assert date_item["automatic_rules"] == []

    # Saving a date checklist rule succeeds and preserves vn_long_date for DOCX rendering.
    saved = client.put(
        f"/api/templates/{tid}/checklist",
        json={
            "approve": True,
            "fields": [
                {
                    "field_key": date_key,
                    "automatic_rules": [{"rule_type": "min_date", "value": "2026-01-01"}],
                    "semantic_criteria": [],
                }
            ],
        },
    )
    assert saved.status_code == 200, saved.text
    with postgres_sessions.begin() as db:
        refreshed = db.query(TemplateField).filter_by(template_id=tid, field_key=date_key).one()
        assert {"rule_type": "format", "value": "vn_long_date"} in refreshed.automatic_rules
        assert {"rule_type": "min_date", "value": "2026-01-01"} in refreshed.automatic_rules


@pytest.mark.parametrize(
    ("instruction", "expected"),
    [
        ("Không quá 50 triệu đồng", {("maximum", 50_000_000)}),
        ("Tối đa 1,5 tỷ đồng", {("maximum", 1_500_000_000)}),
        ("Tối thiểu 500 nghìn đồng", {("minimum", 500_000)}),
        ("Từ 1 đến 5 triệu", {("minimum", 1_000_000), ("maximum", 5_000_000)}),
        ("Từ 500.000 đến 2 triệu", {("minimum", 500_000), ("maximum", 2_000_000)}),
        ("Không quá 50.000.000 đồng", {("maximum", 50_000_000)}),
        ("Tối đa 2 chữ số thập phân", {("decimal_places", 2)}),
    ],
)
def test_amount_rules_understand_vietnamese_scale_words(
    instruction: str, expected: set[tuple[str, int]]
) -> None:
    proposed = propose_field_checklist(_fake_field("kinh_phi", "amount_of_money", instruction))
    assert {(r.rule_type, r.value) for r in proposed.automatic_rules} == expected
    assert proposed.semantic_criteria == []


@pytest.mark.parametrize(
    "instruction",
    [
        "Không quá 1 tỷ 200 triệu đồng",
        "Không quá 5 nghìn tỷ đồng",
        "Tối đa 2 triệu rưỡi",
        "Tối đa 10 chữ số",
    ],
)
def test_amounts_that_cannot_be_read_safely_stay_semantic(instruction: str) -> None:
    """A wrong number blocks Final Export, so an unclear amount must not become a rule."""
    proposed = propose_field_checklist(_fake_field("kinh_phi", "amount_of_money", instruction))
    assert proposed.automatic_rules == []
    assert [c.criterion for c in proposed.semantic_criteria] == [instruction]


def test_qualitative_half_of_a_mixed_clause_is_kept() -> None:
    proposed = propose_field_checklist(
        _fake_field("noi_dung", "long_text", "Tối đa 200 ký tự, văn phong trang trọng")
    )
    assert [(r.rule_type, r.value) for r in proposed.automatic_rules] == [("max_length", 200)]
    assert [c.criterion for c in proposed.semantic_criteria] == ["văn phong trang trọng"]


def test_propose_again_follows_the_changed_instruction() -> None:
    proposed = propose_field_checklist(
        _fake_field(
            "noi_dung",
            "long_text",
            "Tối đa 50 ký tự",
            automatic_rules=[
                {"rule_type": "max_length", "value": 100},
                {"rule_type": "min_length", "value": 5},
            ],
        )
    )
    assert {(r.rule_type, r.value) for r in proposed.automatic_rules} == {
        ("max_length", 50),
        ("min_length", 5),
    }


def test_changing_a_reviewed_requirement_withdraws_checklist_approval(client: TestClient) -> None:
    template = _create_reviewed_uploaded_template(client)
    tid = template["id"]

    def approve() -> None:
        response = client.put(
            f"/api/templates/{tid}/checklist", json={"approve": True, "fields": []}
        )
        assert response.status_code == 200, response.text

    def resave(**changes: object) -> bool:
        current = client.get(f"/api/templates/{tid}").json()
        candidates = current["review"]["candidates"]
        candidates[0].update(changes)
        response = client.put(
            f"/api/templates/{tid}/field-review",
            json={"revision": current["review"]["revision"], "candidates": candidates},
        )
        assert response.status_code == 200, response.text
        return bool(response.json()["checklist_approved"])

    approve()
    assert resave(label="Tên hiển thị khác") is True  # wording only, nothing to check again
    assert resave(instructions=[{"text": "Tối đa 50 ký tự"}]) is False
    approve()
    assert resave() is True
