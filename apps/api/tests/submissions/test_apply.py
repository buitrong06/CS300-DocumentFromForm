"""`UC-B06` manual Apply tests: apply-options + POST /api/apply (Owner: TV5)."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import (
    DocumentDraft,
    FieldApplyLog,
    FieldApplySource,
    Submission,
    SubmissionReview,
    TaskAssignment,
    User,
    WorkspaceMember,
)
from tests.fixtures.workspace_workflow import WorkflowScenario, auth_headers

Sessions = sessionmaker[Session]


# --------------------------------------------------------------------------- helpers


def add_submission(
    sessions: Sessions,
    scenario: WorkflowScenario,
    *,
    assignment: TaskAssignment,
    submitter: User,
    reviewer: User,
    snapshot: dict[str, Any],
    code: str,
    decision: str | None = "approved",
) -> int:
    with sessions.begin() as db:
        submission = Submission(
            public_code=code,
            task_id=assignment.task_id,
            assignment_id=assignment.id,
            submitted_by=submitter.id,
            template_id=scenario.template.id,
            source_draft_version=1,
            field_values_snapshot=snapshot,
            verification_summary={},
        )
        db.add(submission)
        db.flush()
        if decision is not None:
            db.add(
                SubmissionReview(
                    submission_id=submission.id,
                    assignment_id=assignment.id,
                    reviewer_id=reviewer.id,
                    decision=decision,
                )
            )
        return submission.id


def extra_subtask_submission(
    sessions: Sessions, scenario: WorkflowScenario, snapshot: dict[str, Any], code: str
) -> int:
    """Another approved Submission under the same delegated Subtask."""
    return add_submission(
        sessions,
        scenario,
        assignment=scenario.subtask_assignment,
        submitter=scenario.subtask_assignee,
        reviewer=scenario.assignee_a,
        snapshot=snapshot,
        code=code,
    )


def root_submission(
    sessions: Sessions, scenario: WorkflowScenario, snapshot: dict[str, Any], code: str
) -> int:
    """An approved Submission on the Root Task (assignee_b's Assignment)."""
    return add_submission(
        sessions,
        scenario,
        assignment=scenario.assignment_b,
        submitter=scenario.assignee_b,
        reviewer=scenario.assigner,
        snapshot=snapshot,
        code=code,
    )


def apply_body(
    draft: DocumentDraft,
    field_id: int,
    value: Any,
    mode: str,
    sources: list[int],
    *,
    version: int | None = None,
) -> dict[str, Any]:
    return {
        "parent_draft_id": draft.id,
        "expected_parent_draft_version": draft.version if version is None else version,
        "target_template_field_id": field_id,
        "value_after": value,
        "apply_mode": mode,
        "source_submission_ids": sources,
    }


def post_apply(client: TestClient, user: User, body: dict[str, Any]) -> Response:
    response: Response = client.post("/api/apply", headers=auth_headers(user), json=body)
    return response


def load_draft(sessions: Sessions, draft_id: int) -> DocumentDraft:
    with sessions() as db:
        draft = db.get(DocumentDraft, draft_id)
        assert draft is not None
        return draft


def count(sessions: Sessions, model: Any) -> int:
    with sessions() as db:
        return int(db.scalar(select(func.count()).select_from(model)) or 0)


def world_state(sessions: Sessions) -> dict[str, Any]:
    """Everything Apply must NOT change: Submissions, reviews and Assignment statuses."""
    with sessions() as db:
        submissions = {
            row.id: (row.field_values_snapshot, row.source_draft_version)
            for row in db.scalars(select(Submission))
        }
        reviews = {
            row.id: (row.submission_id, row.decision)
            for row in db.scalars(select(SubmissionReview))
        }
        assignments = {
            row.id: (row.status, row.latest_submission_id, row.draft_id)
            for row in db.scalars(select(TaskAssignment))
        }
        return {"submissions": submissions, "reviews": reviews, "assignments": assignments}


# --------------------------------------------------------------------------- apply-options


def test_parent_assignee_options_list_only_approved_subtask_contributions(
    workflow_client: TestClient, workflow_scenario: WorkflowScenario
) -> None:
    s = workflow_scenario
    response = workflow_client.get(
        f"/api/tasks/{s.root_task.id}/apply-options", headers=auth_headers(s.assignee_a)
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["mode"] == "parent_assignee"
    assert body["target_draft"] == {
        "id": s.parent_draft_a.id,
        "template_id": s.template.id,
        "version": 2,
    }
    assert body["targets"] == []
    # The Subtask snapshot only has the delegated editable field; the unapproved
    # (revision_requested) Submission must not be offered as a contribution.
    assert [field["field_key"] for field in body["fields"]] == ["kinh_phi_du_kien"]
    field = body["fields"][0]
    assert field["template_field_id"] == s.field_editable.id
    assert field["label"] == "Kinh phí dự kiến"
    assert field["current_value"] == "10000000"
    assert field["contributions"] == [
        {
            "submission_id": s.sub_approved.id,
            "source_task_id": s.subtask.id,
            "public_code": "SUB-2026-0002",
            "value": "15000000",
        }
    ]


def test_root_assigner_options_require_choosing_a_personal_draft(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    submission_id = root_submission(
        workflow_sessions, s, {"kinh_phi_du_kien": "11000000"}, "SUB-ROOT-1"
    )

    listed = workflow_client.get(
        f"/api/tasks/{s.root_task.id}/apply-options", headers=auth_headers(s.assigner)
    )
    assert listed.status_code == 200, listed.text
    assert listed.json()["mode"] == "root_assigner"
    assert listed.json()["template_id"] == s.template.id
    assert listed.json()["target_draft"] is None
    assert listed.json()["fields"] == []
    assert listed.json()["targets"] == [
        {
            "id": s.assigner_personal_draft.id,
            "title": "Bản tổng hợp cá nhân của Bình",
            "version": 1,
        }
    ]

    chosen = workflow_client.get(
        f"/api/tasks/{s.root_task.id}/apply-options",
        params={"target_draft_id": s.assigner_personal_draft.id},
        headers=auth_headers(s.assigner),
    )
    assert chosen.status_code == 200, chosen.text
    body = chosen.json()
    assert body["target_draft"]["id"] == s.assigner_personal_draft.id
    assert body["fields"][0]["current_value"] == "9000000"
    # Only Root Task submissions: the delegated Subtask's approved Submission is not offered.
    assert [item["submission_id"] for item in body["fields"][0]["contributions"]] == [submission_id]


def test_root_assigner_can_narrow_sources_by_task(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    root_submission(workflow_sessions, s, {"kinh_phi_du_kien": "11000000"}, "SUB-ROOT-1")

    response = workflow_client.get(
        f"/api/tasks/{s.root_task.id}/apply-options",
        params=[
            ("target_draft_id", s.assigner_personal_draft.id),
            ("source_task_ids", s.subtask.id),
        ],
        headers=auth_headers(s.assigner),
    )

    assert response.status_code == 200, response.text
    assert response.json()["fields"] == []


def test_options_reject_someone_elses_draft_as_target(
    workflow_client: TestClient, workflow_scenario: WorkflowScenario
) -> None:
    s = workflow_scenario
    cases = (
        (s.assigner, s.parent_draft_a.id),  # Root Assigner naming another person's Assignment Draft
        (s.assignee_a, s.assigner_personal_draft.id),  # Parent Assignee naming a Personal Draft
    )
    for user, draft_id in cases:
        response = workflow_client.get(
            f"/api/tasks/{s.root_task.id}/apply-options",
            params={"target_draft_id": draft_id},
            headers=auth_headers(user),
        )
        assert response.status_code == 404, (user.email, response.text)


@pytest.mark.parametrize("persona", ["admin", "assignee_b", "subtask_assignee", "outsider"])
def test_options_are_hidden_from_non_apply_personas(
    workflow_client: TestClient, workflow_scenario: WorkflowScenario, persona: str
) -> None:
    s = workflow_scenario
    user: User = getattr(s, persona)
    response = workflow_client.get(
        f"/api/tasks/{s.root_task.id}/apply-options", headers=auth_headers(user)
    )
    # Non-participating admins and outsiders must not even learn the Task exists.
    # assignee_b is a participant but has no delegated Subtasks and no Personal Draft role.
    if persona == "assignee_b":
        assert response.status_code == 200
        assert response.json()["mode"] == "parent_assignee"
        assert response.json()["fields"] == []
    else:
        assert response.status_code == 404, response.text


# --------------------------------------------------------------------------- happy paths


def test_direct_apply_copies_value_and_writes_provenance(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    before = world_state(workflow_sessions)

    response = post_apply(
        workflow_client,
        s.assignee_a,
        # The client's value_after is ignored for direct: the approved value is copied.
        apply_body(s.parent_draft_a, s.field_editable.id, "ignored", "direct", [s.sub_approved.id]),
    )

    assert response.status_code == 200, response.text
    result = response.json()
    assert result["draft_id"] == s.parent_draft_a.id
    assert result["draft_version"] == 3
    assert result["field_key"] == "kinh_phi_du_kien"
    assert result["value_after"] == "15000000"

    draft = load_draft(workflow_sessions, s.parent_draft_a.id)
    assert draft.version == 3
    # Only the single target field changes.
    assert draft.field_values == {
        "ten_chuong_trinh": "Chiến dịch MHX 2026",
        "kinh_phi_du_kien": "15000000",
    }
    with workflow_sessions() as db:
        log = db.scalars(select(FieldApplyLog)).one()
        assert log.id == result["apply_log_id"]
        assert log.parent_draft_id == s.parent_draft_a.id
        assert log.target_template_field_id == s.field_editable.id
        assert (log.parent_draft_version_before, log.parent_draft_version_after) == (2, 3)
        assert log.value_before == "10000000"
        assert log.value_after == "15000000"
        assert log.apply_mode == "direct"
        assert log.applied_by == s.assignee_a.id
        sources = db.scalars(select(FieldApplySource)).all()
        assert [(row.apply_log_id, row.source_submission_id) for row in sources] == [
            (log.id, s.sub_approved.id)
        ]
    # Apply never mutates sources, reviews or Assignment status (DEC-010).
    assert world_state(workflow_sessions) == before


@pytest.mark.parametrize("mode", ["combine", "rewrite"])
def test_combine_and_rewrite_log_one_row_and_every_source(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
    mode: str,
) -> None:
    s = workflow_scenario
    second = extra_subtask_submission(
        workflow_sessions, s, {"kinh_phi_du_kien": "20000000"}, "SUB-2026-0003"
    )
    before = world_state(workflow_sessions)

    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(
            s.parent_draft_a, s.field_editable.id, "35000000", mode, [s.sub_approved.id, second]
        ),
    )

    assert response.status_code == 200, response.text
    assert response.json()["value_after"] == "35000000"
    assert response.json()["draft_version"] == 3
    with workflow_sessions() as db:
        log = db.scalars(select(FieldApplyLog)).one()
        assert log.apply_mode == mode
        assert log.value_after == "35000000"
        assert {row.source_submission_id for row in db.scalars(select(FieldApplySource))} == {
            s.sub_approved.id,
            second,
        }
        assert db.scalar(select(func.count()).select_from(FieldApplySource)) == 2
    assert (
        load_draft(workflow_sessions, s.parent_draft_a.id).field_values["kinh_phi_du_kien"]
        == "35000000"
    )
    assert world_state(workflow_sessions) == before


def test_root_assigner_applies_into_personal_draft(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    source_id = root_submission(
        workflow_sessions, s, {"kinh_phi_du_kien": "11000000"}, "SUB-ROOT-1"
    )
    before = world_state(workflow_sessions)

    response = post_apply(
        workflow_client,
        s.assigner,
        apply_body(s.assigner_personal_draft, s.field_editable.id, "x", "direct", [source_id]),
    )

    assert response.status_code == 200, response.text
    assert response.json()["draft_version"] == 2
    draft = load_draft(workflow_sessions, s.assigner_personal_draft.id)
    assert draft.field_values == {"kinh_phi_du_kien": "11000000"}
    with workflow_sessions() as db:
        log = db.scalars(select(FieldApplyLog)).one()
        assert log.value_before == "9000000"
        assert log.applied_by == s.assigner.id
    assert world_state(workflow_sessions) == before


def test_apply_into_an_empty_field_records_no_previous_value(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    source_id = extra_subtask_submission(
        workflow_sessions, s, {"de_xuat_lanh_dao": "Đề nghị phê duyệt."}, "SUB-LONG-1"
    )

    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(s.parent_draft_a, s.field_hidden.id, "x", "direct", [source_id]),
    )

    assert response.status_code == 200, response.text
    with workflow_sessions() as db:
        assert db.scalars(select(FieldApplyLog)).one().value_before is None
    assert (
        load_draft(workflow_sessions, s.parent_draft_a.id).field_values["de_xuat_lanh_dao"]
        == "Đề nghị phê duyệt."
    )


# --------------------------------------------------------------------------- 409 / 422


def test_stale_version_conflicts_without_touching_the_draft(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario

    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(
            s.parent_draft_a, s.field_editable.id, "x", "direct", [s.sub_approved.id], version=1
        ),
    )

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "DRAFT_VERSION_CONFLICT"
    draft = load_draft(workflow_sessions, s.parent_draft_a.id)
    assert draft.version == 2
    assert draft.field_values["kinh_phi_du_kien"] == "10000000"
    assert count(workflow_sessions, FieldApplyLog) == 0
    assert count(workflow_sessions, FieldApplySource) == 0


def test_repeating_an_applied_request_conflicts(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    body = apply_body(s.parent_draft_a, s.field_editable.id, "x", "direct", [s.sub_approved.id])

    assert post_apply(workflow_client, s.assignee_a, body).status_code == 200
    again = post_apply(workflow_client, s.assignee_a, body)

    assert again.status_code == 409
    assert again.json()["detail"]["code"] == "DRAFT_VERSION_CONFLICT"
    assert count(workflow_sessions, FieldApplyLog) == 1


def test_concurrent_applies_with_the_same_version_let_exactly_one_win(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    second = extra_subtask_submission(
        workflow_sessions, s, {"kinh_phi_du_kien": "20000000"}, "SUB-2026-0003"
    )

    def attempt(source_id: int) -> int:
        body = apply_body(s.parent_draft_a, s.field_editable.id, "x", "direct", [source_id])
        return post_apply(workflow_client, s.assignee_a, body).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = sorted(pool.map(attempt, [s.sub_approved.id, second]))

    assert statuses == [200, 409]
    assert load_draft(workflow_sessions, s.parent_draft_a.id).version == 3
    assert count(workflow_sessions, FieldApplyLog) == 1


def _assert_rejected(
    sessions: Sessions,
    scenario: WorkflowScenario,
    response: Response,
    status: int,
    code: str,
) -> None:
    assert response.status_code == status, response.text
    assert response.json()["detail"]["code"] == code
    draft = load_draft(sessions, scenario.parent_draft_a.id)
    assert draft.version == 2
    assert draft.field_values["kinh_phi_du_kien"] == "10000000"
    assert count(sessions, FieldApplyLog) == 0
    assert count(sessions, FieldApplySource) == 0


def test_unapproved_source_is_rejected(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(
            s.parent_draft_a, s.field_editable.id, "x", "direct", [s.sub_revision_requested.id]
        ),
    )
    _assert_rejected(workflow_sessions, s, response, 422, "INVALID_APPLY_SOURCE")
    assert response.json()["detail"]["field_errors"][0]["field"] == "source_submission_ids[0]"


def test_submission_without_a_review_is_rejected(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    pending = add_submission(
        workflow_sessions,
        s,
        assignment=s.subtask_assignment,
        submitter=s.subtask_assignee,
        reviewer=s.assignee_a,
        snapshot={"kinh_phi_du_kien": "1"},
        code="SUB-PENDING",
        decision=None,
    )
    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(s.parent_draft_a, s.field_editable.id, "x", "direct", [pending]),
    )
    _assert_rejected(workflow_sessions, s, response, 422, "INVALID_APPLY_SOURCE")


def test_source_outside_the_callers_scope_is_rejected(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    # Approved, but it belongs to a sibling Root Task Assignment, not to a Subtask delegated
    # from assignee_a's Assignment.
    foreign = root_submission(workflow_sessions, s, {"kinh_phi_du_kien": "1"}, "SUB-ROOT-1")
    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(s.parent_draft_a, s.field_editable.id, "x", "direct", [foreign]),
    )
    _assert_rejected(workflow_sessions, s, response, 422, "INVALID_APPLY_SOURCE")


def test_root_assigner_cannot_apply_a_subtask_submission(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    response = post_apply(
        workflow_client,
        s.assigner,
        apply_body(
            s.assigner_personal_draft, s.field_editable.id, "x", "direct", [s.sub_approved.id]
        ),
    )
    assert response.status_code == 422, response.text
    assert response.json()["detail"]["code"] == "INVALID_APPLY_SOURCE"
    assert load_draft(workflow_sessions, s.assigner_personal_draft.id).version == 1


def test_source_without_the_target_field_is_rejected(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    response = post_apply(
        workflow_client,
        s.assignee_a,
        # sub_approved only has `kinh_phi_du_kien`; asking for another field is invalid.
        apply_body(s.parent_draft_a, s.field_hidden.id, "x", "direct", [s.sub_approved.id]),
    )
    _assert_rejected(workflow_sessions, s, response, 422, "INVALID_APPLY_SOURCE")
    assert response.json()["detail"]["field_errors"][0]["code"] == "SOURCE_MISSING_FIELD"


def test_unknown_source_is_rejected(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(s.parent_draft_a, s.field_editable.id, "x", "direct", [987654]),
    )
    _assert_rejected(workflow_sessions, s, response, 422, "INVALID_APPLY_SOURCE")


def test_direct_mode_requires_exactly_one_source(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    second = extra_subtask_submission(
        workflow_sessions, s, {"kinh_phi_du_kien": "20000000"}, "SUB-2026-0003"
    )
    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(
            s.parent_draft_a, s.field_editable.id, "x", "direct", [s.sub_approved.id, second]
        ),
    )
    _assert_rejected(workflow_sessions, s, response, 422, "INVALID_APPLY_SOURCE")
    assert response.json()["detail"]["field_errors"][0]["code"] == "DIRECT_NEEDS_ONE_SOURCE"


def test_duplicate_and_empty_source_lists_are_request_errors(
    workflow_client: TestClient, workflow_scenario: WorkflowScenario
) -> None:
    s = workflow_scenario
    for sources in ([], [s.sub_approved.id, s.sub_approved.id]):
        response = post_apply(
            workflow_client,
            s.assignee_a,
            apply_body(s.parent_draft_a, s.field_editable.id, "x", "combine", sources),
        )
        assert response.status_code == 422, response.text


def test_revoked_membership_in_the_source_workspace_blocks_apply(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    with workflow_sessions.begin() as db:
        member = db.scalars(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == s.ws_internal.id,
                WorkspaceMember.user_id == s.assignee_a.id,
            )
        ).one()
        db.delete(member)

    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(s.parent_draft_a, s.field_editable.id, "x", "direct", [s.sub_approved.id]),
    )
    _assert_rejected(workflow_sessions, s, response, 422, "INVALID_APPLY_SOURCE")


def test_unknown_target_field_is_out_of_scope(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(s.parent_draft_a, 999999, "x", "direct", [s.sub_approved.id]),
    )
    _assert_rejected(workflow_sessions, s, response, 422, "FIELD_OUT_OF_SCOPE")


# --------------------------------------------------------------------------- value format


def test_combine_value_must_be_a_string(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    for bad in (35000000, None, {"a": 1}, ["x"], "   "):
        response = post_apply(
            workflow_client,
            s.assignee_a,
            apply_body(s.parent_draft_a, s.field_editable.id, bad, "combine", [s.sub_approved.id]),
        )
        _assert_rejected(workflow_sessions, s, response, 422, "INVALID_APPLY_VALUE")


def test_combine_value_must_match_the_field_type(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    response = post_apply(
        workflow_client,
        s.assignee_a,
        # kinh_phi_du_kien is amount_of_money: free text is not a valid amount.
        apply_body(
            s.parent_draft_a, s.field_editable.id, "rất nhiều", "rewrite", [s.sub_approved.id]
        ),
    )
    _assert_rejected(workflow_sessions, s, response, 422, "INVALID_APPLY_VALUE")


def test_long_text_accepts_rich_text_json_and_rejects_malformed_json(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    source_id = extra_subtask_submission(
        workflow_sessions, s, {"de_xuat_lanh_dao": "Nội dung gốc."}, "SUB-LONG-1"
    )
    malformed = '{"type":"doc","content":['

    rejected = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(s.parent_draft_a, s.field_hidden.id, malformed, "rewrite", [source_id]),
    )
    assert rejected.status_code == 422, rejected.text
    assert rejected.json()["detail"]["code"] == "INVALID_APPLY_VALUE"
    assert load_draft(workflow_sessions, s.parent_draft_a.id).version == 2

    rich = json.dumps(
        {
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [{"type": "text", "text": "Đề nghị ", "marks": [{"type": "bold"}]}],
                }
            ],
        }
    )
    accepted = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(s.parent_draft_a, s.field_hidden.id, rich, "rewrite", [source_id]),
    )
    assert accepted.status_code == 200, accepted.text
    assert (
        load_draft(workflow_sessions, s.parent_draft_a.id).field_values["de_xuat_lanh_dao"] == rich
    )


# --------------------------------------------------------------------------- authorization


@pytest.mark.parametrize(
    "persona", ["admin", "assigner", "assignee_b", "subtask_assignee", "outsider"]
)
def test_only_the_draft_owner_can_apply_into_an_assignment_draft(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
    persona: str,
) -> None:
    s = workflow_scenario
    user: User = getattr(s, persona)
    response = post_apply(
        workflow_client,
        user,
        apply_body(s.parent_draft_a, s.field_editable.id, "x", "direct", [s.sub_approved.id]),
    )
    assert response.status_code == 404, response.text
    assert response.json()["detail"]["code"] == "APPLY_TARGET_NOT_FOUND"
    assert load_draft(workflow_sessions, s.parent_draft_a.id).version == 2
    assert count(workflow_sessions, FieldApplyLog) == 0


def test_someone_elses_personal_draft_is_not_an_apply_target(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(
            s.assigner_personal_draft, s.field_editable.id, "x", "direct", [s.sub_approved.id]
        ),
    )
    assert response.status_code == 404, response.text
    assert load_draft(workflow_sessions, s.assigner_personal_draft.id).version == 1


def test_cancelled_assignment_cannot_apply(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    with workflow_sessions.begin() as db:
        assignment = db.get(TaskAssignment, s.parent_assignment_a.id)
        assert assignment is not None
        assignment.status = "cancelled"

    response = post_apply(
        workflow_client,
        s.assignee_a,
        apply_body(s.parent_draft_a, s.field_editable.id, "x", "direct", [s.sub_approved.id]),
    )
    _assert_rejected(workflow_sessions, s, response, 409, "ASSIGNMENT_CANCELLED")

    options = workflow_client.get(
        f"/api/tasks/{s.root_task.id}/apply-options", headers=auth_headers(s.assignee_a)
    )
    assert options.status_code == 409
    assert options.json()["detail"]["code"] == "ASSIGNMENT_CANCELLED"


def test_apply_retries_with_the_refreshed_version_after_a_conflict(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    """UC-B06 TC04 — after a 409 the Apply retried with the refreshed version succeeds once."""
    s = workflow_scenario
    stale = apply_body(
        s.parent_draft_a, s.field_editable.id, "x", "direct", [s.sub_approved.id], version=1
    )  # draft is at v2
    assert post_apply(workflow_client, s.assignee_a, stale).status_code == 409
    fresh = apply_body(
        s.parent_draft_a, s.field_editable.id, "x", "direct", [s.sub_approved.id], version=2
    )  # the reloaded version
    assert post_apply(workflow_client, s.assignee_a, fresh).status_code == 200
    assert count(workflow_sessions, FieldApplyLog) == 1
    assert load_draft(workflow_sessions, s.parent_draft_a.id).version == 3
