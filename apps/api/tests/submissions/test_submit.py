"""Step 2 tests for `UC-B04` Submit (`POST /api/submissions`, Owner: TV3)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, cast

from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import (
    ActivityEvent,
    DocumentDraft,
    Submission,
    Task,
    TaskAssignment,
    TaskFieldScope,
    TemplateField,
    User,
    WorkspaceMember,
)
from tests.fixtures.workspace_workflow import WorkflowScenario, auth_headers

PROPOSAL_TEXT = "Trình lãnh đạo xem xét phê duyệt kinh phí."
INITIAL_BUDGET = "10000000"
EDITED_BUDGET = "77777777"


def _post_submit(
    client: TestClient,
    user: User,
    assignment_id: int,
    expected_draft_version: int,
) -> Response:
    return cast(
        Response,
        client.post(
            "/api/submissions",
            headers=auth_headers(user),
            json={
                "assignment_id": assignment_id,
                "expected_draft_version": expected_draft_version,
            },
        ),
    )


def _assert_api_error(response: Response, status_code: int, code: str) -> dict[str, Any]:
    assert response.status_code == status_code, response.text
    detail = response.json().get("detail")
    assert isinstance(detail, dict), response.text
    assert detail.get("code") == code, detail
    assert isinstance(detail.get("message"), str) and detail["message"]
    return detail


def _submission_count(sessions: sessionmaker[Session], assignment_id: int) -> int:
    with sessions() as db:
        count = db.scalar(
            select(func.count())
            .select_from(Submission)
            .where(Submission.assignment_id == assignment_id)
        )
    return int(count or 0)


def _update_draft_fields(
    sessions: sessionmaker[Session],
    draft_id: int,
    values: dict[str, str],
    *,
    version: int | None = None,
) -> None:
    with sessions.begin() as db:
        draft = db.get(DocumentDraft, draft_id)
        assert draft is not None
        draft.field_values = {**draft.field_values, **values}
        if version is not None:
            draft.version = version


def test_submit_creates_immutable_snapshot_keeps_draft_unlocked_and_emits_event(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """UC-B04 Basic Flow (TC01): snapshot is immutable, Draft stays open, event is emitted."""
    _update_draft_fields(
        workflow_sessions,
        workflow_scenario.parent_draft_a.id,
        {"de_xuat_lanh_dao": PROPOSAL_TEXT},
    )

    res = _post_submit(
        workflow_client,
        workflow_scenario.assignee_a,
        workflow_scenario.parent_assignment_a.id,
        workflow_scenario.parent_draft_a.version,
    )
    assert res.status_code == 201, res.text
    payload = res.json()

    sub = payload["submission"]
    asgn = payload["assignment"]
    submission_id = sub["id"]

    assert isinstance(sub["public_code"], str) and sub["public_code"]
    assert sub["task_id"] == workflow_scenario.root_task.id
    assert sub["assignment_id"] == workflow_scenario.parent_assignment_a.id
    assert sub["submitted_by"] == workflow_scenario.assignee_a.id
    assert sub["template_id"] == workflow_scenario.template.id
    assert sub["source_draft_version"] == workflow_scenario.parent_draft_a.version
    assert sub["field_values_snapshot"] == {
        "ten_chuong_trinh": "Chiến dịch MHX 2026",
        "kinh_phi_du_kien": INITIAL_BUDGET,
        "de_xuat_lanh_dao": PROPOSAL_TEXT,
    }
    assert sub["verification_summary"]["gate"]["submit_allowed"] is True

    assert asgn["id"] == workflow_scenario.parent_assignment_a.id
    assert asgn["task_id"] == workflow_scenario.root_task.id
    assert asgn["assignee_id"] == workflow_scenario.assignee_a.id
    assert asgn["assignee_display_name"] == workflow_scenario.assignee_a.display_name
    assert asgn["status"] == "submitted"
    assert asgn["overdue"] is False
    assert asgn["draft_id"] == workflow_scenario.parent_draft_a.id
    assert asgn["latest_submission_id"] == submission_id

    # Editing the Draft afterwards never mutates the persisted Submission snapshot
    _update_draft_fields(
        workflow_sessions,
        workflow_scenario.parent_draft_a.id,
        {"kinh_phi_du_kien": EDITED_BUDGET},
        version=3,
    )
    with workflow_sessions() as db:
        draft = db.get(DocumentDraft, workflow_scenario.parent_draft_a.id)
        persisted_sub = db.get(Submission, submission_id)
        event = db.scalar(
            select(ActivityEvent).where(
                ActivityEvent.event_type == "SubmissionCreated",
                ActivityEvent.entity_id == submission_id,
            )
        )
        assert draft is not None and persisted_sub is not None and event is not None
        assert draft.field_values["kinh_phi_du_kien"] == EDITED_BUDGET
        assert persisted_sub.field_values_snapshot["kinh_phi_du_kien"] == INITIAL_BUDGET
        assert event.actor_id == workflow_scenario.assignee_a.id
        assert event.workspace_id == workflow_scenario.ws_superior.id
        assert event.task_id == workflow_scenario.root_task.id
        assert event.payload == {
            "assignment_id": workflow_scenario.parent_assignment_a.id,
            "submission_id": submission_id,
            "public_code": sub["public_code"],
            "assigner_id": workflow_scenario.assigner.id,
        }


def test_submit_blocked_on_missing_required_or_failed_automatic_rule(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """UC-B04 A1 (TC02): missing required field OR failed automatic_rule blocks Submit (422)."""
    # 1. Missing required field (`kinh_phi_du_kien` blank)
    _update_draft_fields(
        workflow_sessions,
        workflow_scenario.draft_b.id,
        {"kinh_phi_du_kien": "   ", "de_xuat_lanh_dao": PROPOSAL_TEXT},
    )
    res_missing = _post_submit(
        workflow_client,
        workflow_scenario.assignee_b,
        workflow_scenario.assignment_b.id,
        workflow_scenario.draft_b.version,
    )
    detail_missing = _assert_api_error(res_missing, 422, "SUBMISSION_BLOCKED")
    assert detail_missing["validation"]["gate"]["submit_allowed"] is False
    assert "required.kinh_phi_du_kien" in detail_missing["validation"]["gate"]["blocking_codes"]
    assert _submission_count(workflow_sessions, workflow_scenario.assignment_b.id) == 0

    # 2. Failed automatic_rule (`minimum` rule on `kinh_phi_du_kien`)
    with workflow_sessions.begin() as db:
        field = db.get(TemplateField, workflow_scenario.field_editable.id)
        assert field is not None
        field.automatic_rules = [{"rule_type": "minimum", "value": 5_000_000}]

    _update_draft_fields(
        workflow_sessions,
        workflow_scenario.draft_b.id,
        {"kinh_phi_du_kien": "1000000", "de_xuat_lanh_dao": PROPOSAL_TEXT},
    )
    res_rule = _post_submit(
        workflow_client,
        workflow_scenario.assignee_b,
        workflow_scenario.assignment_b.id,
        workflow_scenario.draft_b.version,
    )
    detail_rule = _assert_api_error(res_rule, 422, "SUBMISSION_BLOCKED")
    assert detail_rule["validation"]["gate"]["submit_allowed"] is False
    assert (
        "rule.kinh_phi_du_kien.minimum"
        in detail_rule["validation"]["gate"]["blocking_codes"]
    )
    assert _submission_count(workflow_sessions, workflow_scenario.assignment_b.id) == 0


def test_submit_allowed_with_semantic_warnings_and_soft_overdue_deadline(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """UC-B04 A1 + DEC-012 (TC03): semantic warnings and soft overdue never block Submit."""
    _update_draft_fields(
        workflow_sessions,
        workflow_scenario.parent_draft_a.id,
        {"de_xuat_lanh_dao": PROPOSAL_TEXT},
    )
    with workflow_sessions.begin() as db:
        field = db.get(TemplateField, workflow_scenario.field_editable.id)
        task = db.get(Task, workflow_scenario.root_task.id)
        assert field is not None and task is not None
        field.semantic_criteria = [
            {"id": "budget_scale", "description": "Kinh phí phải tương xứng quy mô."}
        ]
        task.due_at = datetime.now(UTC) - timedelta(hours=2)

    res = _post_submit(
        workflow_client,
        workflow_scenario.assignee_a,
        workflow_scenario.parent_assignment_a.id,
        workflow_scenario.parent_draft_a.version,
    )
    assert res.status_code == 201, res.text
    body = res.json()
    summary = body["submission"]["verification_summary"]
    assert summary["gate"]["submit_allowed"] is True
    assert any(f["kind"] == "semantic_criterion" for f in summary["findings"])
    assert body["assignment"]["overdue"] is True


def test_submit_authorization_isolation_and_cancelled_guards(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """UC-B04 A3 + DEC-012 + DEC-026 (TC05): 404/403 actor checks & 409 cancelled guards."""
    assignment_id = workflow_scenario.parent_assignment_a.id
    version = workflow_scenario.parent_draft_a.version

    # Unknown assignment ID -> 404
    _assert_api_error(
        _post_submit(workflow_client, workflow_scenario.assignee_a, 999_999, 1),
        404,
        "ASSIGNMENT_NOT_FOUND",
    )

    # Outsider, sibling Assignee, and non-participating Workspace Admin -> 404 (no existence leak)
    for hidden_actor in (
        workflow_scenario.outsider,
        workflow_scenario.assignee_b,
        workflow_scenario.admin,
    ):
        _assert_api_error(
            _post_submit(workflow_client, hidden_actor, assignment_id, version),
            404,
            "ASSIGNMENT_NOT_FOUND",
        )

    # Task Assigner can see the Assignment, but cannot submit on behalf of the Assignee -> 403
    _assert_api_error(
        _post_submit(workflow_client, workflow_scenario.assigner, assignment_id, version),
        403,
        "FORBIDDEN",
    )

    # Cancelled Assignment -> 409 ASSIGNMENT_CANCELLED
    with workflow_sessions.begin() as db:
        assignment_b = db.get(TaskAssignment, workflow_scenario.assignment_b.id)
        assert assignment_b is not None
        assignment_b.status = "cancelled"

    _assert_api_error(
        _post_submit(
            workflow_client,
            workflow_scenario.assignee_b,
            workflow_scenario.assignment_b.id,
            workflow_scenario.draft_b.version,
        ),
        409,
        "ASSIGNMENT_CANCELLED",
    )

    # Cancelled Task -> 409 ASSIGNMENT_CANCELLED
    with workflow_sessions.begin() as db:
        root_task = db.get(Task, workflow_scenario.root_task.id)
        assert root_task is not None
        root_task.status = "cancelled"

    _assert_api_error(
        _post_submit(workflow_client, workflow_scenario.assignee_a, assignment_id, version),
        409,
        "ASSIGNMENT_CANCELLED",
    )

    # Removed WorkspaceMember -> 404 ASSIGNMENT_NOT_FOUND
    with workflow_sessions.begin() as db:
        root_task = db.get(Task, workflow_scenario.root_task.id)
        assert root_task is not None
        root_task.status = "active"
        db.execute(
            delete(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workflow_scenario.ws_superior.id,
                WorkspaceMember.user_id == workflow_scenario.assignee_a.id,
            )
        )

    _assert_api_error(
        _post_submit(workflow_client, workflow_scenario.assignee_a, assignment_id, version),
        404,
        "ASSIGNMENT_NOT_FOUND",
    )


def test_submit_multi_recipient_assignments_are_isolated(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """DEC-005 (TC06): independent recipients on one Task create isolated snapshots."""
    _update_draft_fields(
        workflow_sessions,
        workflow_scenario.parent_draft_a.id,
        {"de_xuat_lanh_dao": PROPOSAL_TEXT},
    )
    _update_draft_fields(
        workflow_sessions,
        workflow_scenario.draft_b.id,
        {"kinh_phi_du_kien": "22000000", "de_xuat_lanh_dao": PROPOSAL_TEXT},
    )

    res_a = _post_submit(
        workflow_client,
        workflow_scenario.assignee_a,
        workflow_scenario.parent_assignment_a.id,
        workflow_scenario.parent_draft_a.version,
    )
    res_b = _post_submit(
        workflow_client,
        workflow_scenario.assignee_b,
        workflow_scenario.assignment_b.id,
        workflow_scenario.draft_b.version,
    )
    assert res_a.status_code == 201, res_a.text
    assert res_b.status_code == 201, res_b.text

    sub_a = res_a.json()["submission"]
    sub_b = res_b.json()["submission"]
    assert sub_a["id"] != sub_b["id"]
    assert sub_a["public_code"] != sub_b["public_code"]
    assert sub_a["field_values_snapshot"]["kinh_phi_du_kien"] == INITIAL_BUDGET
    assert sub_b["field_values_snapshot"]["kinh_phi_du_kien"] == "22000000"

    with workflow_sessions() as db:
        asgn_a = db.get(TaskAssignment, workflow_scenario.parent_assignment_a.id)
        asgn_b = db.get(TaskAssignment, workflow_scenario.assignment_b.id)
        assert asgn_a is not None and asgn_b is not None
        assert asgn_a.latest_submission_id == sub_a["id"]
        assert asgn_b.latest_submission_id == sub_b["id"]


def test_submit_rejected_after_approved_terminal_state_while_draft_stays_open(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """DEC-025 (TC07): approved Assignment rejects new Submit (409) while Draft stays unlocked."""
    before = _submission_count(workflow_sessions, workflow_scenario.subtask_assignment.id)

    res = _post_submit(
        workflow_client,
        workflow_scenario.subtask_assignee,
        workflow_scenario.subtask_assignment.id,
        workflow_scenario.subtask_draft.version,
    )
    _assert_api_error(res, 409, "ASSIGNMENT_ALREADY_APPROVED")
    assert _submission_count(workflow_sessions, workflow_scenario.subtask_assignment.id) == before

    # Draft remains open for personal edits/export without affecting approved snapshot
    _update_draft_fields(
        workflow_sessions,
        workflow_scenario.subtask_draft.id,
        {"kinh_phi_du_kien": "16000000"},
    )
    with workflow_sessions() as db:
        draft = db.get(DocumentDraft, workflow_scenario.subtask_draft.id)
        approved_sub = db.get(Submission, workflow_scenario.sub_approved.id)
        assert draft is not None and approved_sub is not None
        assert draft.field_values["kinh_phi_du_kien"] == "16000000"
        assert approved_sub.field_values_snapshot == {"kinh_phi_du_kien": "15000000"}


def test_resubmit_updates_latest_submission_and_rejects_stale_draft_version(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """DEC-010 (TC08): stale expected_draft_version -> 409; re-submit appends & moves latest."""
    assignment_id = workflow_scenario.parent_assignment_a.id

    # Stale version (1 != 2) -> 409 DRAFT_VERSION_CONFLICT
    _assert_api_error(
        _post_submit(workflow_client, workflow_scenario.assignee_a, assignment_id, 1),
        409,
        "DRAFT_VERSION_CONFLICT",
    )
    assert _submission_count(workflow_sessions, assignment_id) == 0

    _update_draft_fields(
        workflow_sessions,
        workflow_scenario.parent_draft_a.id,
        {"de_xuat_lanh_dao": PROPOSAL_TEXT},
    )
    first = _post_submit(workflow_client, workflow_scenario.assignee_a, assignment_id, 2)
    assert first.status_code == 201, first.text
    first_id = first.json()["submission"]["id"]

    # Re-submit while `submitted` with bumped draft version 3
    _update_draft_fields(
        workflow_sessions,
        workflow_scenario.parent_draft_a.id,
        {"kinh_phi_du_kien": "11000000"},
        version=3,
    )
    second = _post_submit(workflow_client, workflow_scenario.assignee_a, assignment_id, 3)
    assert second.status_code == 201, second.text
    second_id = second.json()["submission"]["id"]
    assert second_id != first_id
    assert second.json()["assignment"]["latest_submission_id"] == second_id

    # Re-submit after `revision_needed` with bumped draft version 4 -> status returns to `submitted`
    with workflow_sessions.begin() as db:
        assignment = db.get(TaskAssignment, assignment_id)
        assert assignment is not None
        assignment.status = "revision_needed"
    _update_draft_fields(
        workflow_sessions,
        workflow_scenario.parent_draft_a.id,
        {"kinh_phi_du_kien": "12000000"},
        version=4,
    )
    third = _post_submit(workflow_client, workflow_scenario.assignee_a, assignment_id, 4)
    assert third.status_code == 201, third.text
    third_id = third.json()["submission"]["id"]
    assert third_id not in {first_id, second_id}
    assert third.json()["assignment"]["status"] == "submitted"
    assert third.json()["assignment"]["latest_submission_id"] == third_id
    assert _submission_count(workflow_sessions, assignment_id) == 3


def test_subtask_submit_validates_and_snapshots_editable_fields_only(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """DEC-026 + AGENTS.md #3 (TC09): Subtask checks & snapshots editable fields only."""
    with workflow_sessions.begin() as db:
        subtask = Task(
            workspace_id=workflow_scenario.ws_internal.id,
            assigner_id=workflow_scenario.assignee_a.id,
            template_id=workflow_scenario.template.id,
            parent_assignment_id=workflow_scenario.parent_assignment_a.id,
            title="Dự toán kinh phí đợt 2",
            status="active",
        )
        db.add(subtask)
        db.flush()
        db.add_all(
            [
                TaskFieldScope(
                    task_id=subtask.id,
                    template_id=workflow_scenario.template.id,
                    template_field_id=workflow_scenario.field_readonly.id,
                    access_mode="readonly",
                ),
                TaskFieldScope(
                    task_id=subtask.id,
                    template_id=workflow_scenario.template.id,
                    template_field_id=workflow_scenario.field_editable.id,
                    access_mode="editable",
                ),
                # Note: `field_hidden` (`de_xuat_lanh_dao`, is_required=True) is omitted (hidden).
            ]
        )
        draft = DocumentDraft(
            template_id=workflow_scenario.template.id,
            owner_id=workflow_scenario.subtask_assignee.id,
            title="Nháp việc con đợt 2",
            is_personal=False,
            field_values={
                "ten_chuong_trinh": "Chiến dịch MHX 2026",
                "kinh_phi_du_kien": "",
            },
            version=1,
        )
        db.add(draft)
        db.flush()
        assignment = TaskAssignment(
            task_id=subtask.id,
            assignee_id=workflow_scenario.subtask_assignee.id,
            draft_id=draft.id,
            status="in_progress",
        )
        db.add(assignment)
        db.flush()
        assignment_id = assignment.id
        draft_id = draft.id

    # 1. Editable required field (`kinh_phi_du_kien`) is blank -> blocked ONLY on `kinh_phi_du_kien`
    blocked = _post_submit(workflow_client, workflow_scenario.subtask_assignee, assignment_id, 1)
    detail = _assert_api_error(blocked, 422, "SUBMISSION_BLOCKED")
    assert detail["validation"]["checked_field_keys"] == ["kinh_phi_du_kien"]
    assert detail["validation"]["gate"]["blocking_codes"] == ["required.kinh_phi_du_kien"]

    # 2. Fill editable field while hidden required (`de_xuat_lanh_dao`) stays missing -> 201!
    _update_draft_fields(
        workflow_sessions,
        draft_id,
        {"kinh_phi_du_kien": "18000000", "unexpected_unscoped_key": "ignored"},
        version=2,
    )
    ok = _post_submit(workflow_client, workflow_scenario.subtask_assignee, assignment_id, 2)
    assert ok.status_code == 201, ok.text
    sub = ok.json()["submission"]
    # Snapshot strictly contains ONLY editable field keys (excludes readonly & hidden/unscoped)
    assert sub["field_values_snapshot"] == {"kinh_phi_du_kien": "18000000"}
    assert sub["verification_summary"]["checked_field_keys"] == ["kinh_phi_du_kien"]


def test_submit_refreshes_locked_assignment_status_when_changed_concurrently(
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
    monkeypatch: Any,
) -> None:
    import pytest
    from fastapi import HTTPException

    from app.contracts.submissions import SubmissionCreateRequest
    from app.modules.submissions import service as submissions_service
    from app.modules.tasks.access import get_assignment_access as real_access
    assignment_id = workflow_scenario.assignment_b.id
    draft_id = workflow_scenario.draft_b.id
    _update_draft_fields(
        workflow_sessions,
        draft_id,
        {
            "ten_chuong_trinh": "Chiến dịch MHX 2026",
            "kinh_phi_du_kien": "10000000",
            "de_xuat_lanh_dao": PROPOSAL_TEXT,
        },
        version=1,
    )

    task_id = workflow_scenario.root_task.id
    for target_model, new_status, expected_code in (
        ("assignment", "approved", "ASSIGNMENT_ALREADY_APPROVED"),
        ("assignment", "cancelled", "ASSIGNMENT_CANCELLED"),
        ("task", "cancelled", "ASSIGNMENT_CANCELLED"),
    ):
        with workflow_sessions.begin() as db:
            row = db.get(TaskAssignment, assignment_id)
            task_row = db.get(Task, task_id)
            assert row is not None and task_row is not None
            row.status = "in_progress"
            task_row.status = "active"

        def access_then_transition(
            db: Session,
            user_id: int,
            target_id: int,
            model_kind: str = target_model,
            target_status: str = new_status,
        ) -> Any:
            access = real_access(db, user_id, target_id)
            # Commit status change from a separate session after pre-lock read.
            with workflow_sessions.begin() as other_db:
                if model_kind == "task":
                    target_task = other_db.get(Task, task_id)
                    assert target_task is not None
                    target_task.status = target_status
                else:
                    target = other_db.get(TaskAssignment, target_id)
                    assert target is not None
                    target.status = target_status
            return access

        monkeypatch.setattr(submissions_service, "get_assignment_access", access_then_transition)
        with workflow_sessions() as db, pytest.raises(HTTPException) as exc_info:
            submissions_service.create_submission(
                db,
                workflow_scenario.assignee_b.id,
                SubmissionCreateRequest(
                    assignment_id=assignment_id,
                    expected_draft_version=1,
                ),
            )
        assert exc_info.value.status_code == 409
        assert exc_info.value.detail["code"] == expected_code  # type: ignore[index]
