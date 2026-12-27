"""Step 3 tests for `UC-B05` History, Detail & Review (Owner: TV3)."""

from __future__ import annotations

from typing import Any, cast

from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import (
    ActivityEvent,
    DocumentDraft,
    Submission,
    SubmissionReview,
    Task,
    TaskAssignment,
    User,
)
from tests.fixtures.workspace_workflow import (
    WorkflowScenario,
    auth_headers,
    workflow_client,
    workflow_scenario,
    workflow_sessions,
)

__all__ = ["workflow_client", "workflow_scenario", "workflow_sessions"]

PROPOSAL_TEXT = "Trình lãnh đạo phê duyệt."


def _post_review(
    client: TestClient,
    user: User,
    submission_id: int,
    decision: str,
    feedback: str | None = None,
) -> Response:
    return cast(
        Response,
        client.post(
            f"/api/submissions/{submission_id}/review",
            headers=auth_headers(user),
            json={"decision": decision, "feedback": feedback},
        ),
    )


def _assert_api_error(
    response: Response, status_code: int, code: str | None = None
) -> dict[str, Any]:
    assert response.status_code == status_code, response.text
    detail = response.json().get("detail")
    assert isinstance(detail, dict), response.text
    if code is not None:
        assert detail.get("code") == code, detail
    else:
        assert isinstance(detail.get("code"), str), detail
    return detail


def _seed_pending_submission(
    db: Session,
    *,
    public_code: str,
    task: Task,
    assignment: TaskAssignment,
    version: int = 2,
    values: dict[str, str] | None = None,
) -> Submission:
    row = Submission(
        public_code=public_code,
        task_id=task.id,
        assignment_id=assignment.id,
        submitted_by=assignment.assignee_id,
        template_id=task.template_id,
        source_draft_version=version,
        field_values_snapshot=values or {"kinh_phi_du_kien": "10000000"},
        verification_summary={
            "draft_id": assignment.draft_id,
            "draft_version": version,
            "checked_field_keys": ["kinh_phi_du_kien"],
            "findings": [],
            "gate": {
                "final_export_allowed": True,
                "submit_allowed": True,
                "blocking_codes": [],
                "warning_codes": [],
            },
        },
    )
    db.add(row)
    db.flush()
    persisted_assignment = db.get(TaskAssignment, assignment.id)
    assert persisted_assignment is not None
    persisted_assignment.latest_submission_id = row.id
    persisted_assignment.status = "submitted"
    db.flush()
    return row


def test_list_assignment_submissions_orders_newest_first_paginates_and_validates_cursor(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
) -> None:
    """GET /api/assignments/{id}/submissions: newest first, accurate is_latest, cursor paging."""
    assignment_id = workflow_scenario.subtask_assignment.id

    page1 = workflow_client.get(
        f"/api/assignments/{assignment_id}/submissions?limit=1",
        headers=auth_headers(workflow_scenario.assignee_a),
    )
    assert page1.status_code == 200, page1.text
    body1 = page1.json()
    assert len(body1["items"]) == 1
    assert body1["items"][0]["id"] == workflow_scenario.sub_approved.id
    assert body1["items"][0]["is_latest"] is True
    assert body1["items"][0]["review"]["decision"] == "approved"
    assert isinstance(body1["next_cursor"], str) and body1["next_cursor"]

    page2 = workflow_client.get(
        f"/api/assignments/{assignment_id}/submissions?limit=1&cursor={body1['next_cursor']}",
        headers=auth_headers(workflow_scenario.subtask_assignee),
    )
    assert page2.status_code == 200, page2.text
    body2 = page2.json()
    assert len(body2["items"]) == 1
    assert body2["items"][0]["id"] == workflow_scenario.sub_revision_requested.id
    assert body2["items"][0]["is_latest"] is False
    assert body2["items"][0]["review"]["decision"] == "revision_requested"
    assert body2["next_cursor"] is None

    bad_cursor = workflow_client.get(
        f"/api/assignments/{assignment_id}/submissions?cursor=%%%invalid%%%",
        headers=auth_headers(workflow_scenario.assignee_a),
    )
    _assert_api_error(bad_cursor, 422, "INVALID_CURSOR")


def test_get_submission_detail_returns_snapshot_review_and_role_capabilities(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """GET /api/submissions/{id}: capabilities reflect Assigner vs Assignee & review state."""
    with workflow_sessions.begin() as db:
        pending = _seed_pending_submission(
            db,
            public_code="SUB-2026-DETAIL",
            task=workflow_scenario.root_task,
            assignment=workflow_scenario.parent_assignment_a,
        )
        pending_id = pending.id

    # Assigner on pending latest submission -> can_review=True, can_export=True
    assigner_res = workflow_client.get(
        f"/api/submissions/{pending_id}",
        headers=auth_headers(workflow_scenario.assigner),
    )
    assert assigner_res.status_code == 200, assigner_res.text
    assigner_detail = assigner_res.json()
    assert assigner_detail["is_latest"] is True
    assert assigner_detail["review"] is None
    assert assigner_detail["capabilities"] == {"can_review": True, "can_export": True}

    # Assignee on pending latest submission -> can_review=False, can_export=False
    assignee_res = workflow_client.get(
        f"/api/submissions/{pending_id}",
        headers=auth_headers(workflow_scenario.assignee_a),
    )
    assert assignee_res.status_code == 200, assignee_res.text
    assert assignee_res.json()["capabilities"] == {"can_review": False, "can_export": False}

    # Assigner on already-reviewed submission -> can_review=False, can_export=True
    reviewed_res = workflow_client.get(
        f"/api/submissions/{workflow_scenario.sub_approved.id}",
        headers=auth_headers(workflow_scenario.assignee_a),
    )
    assert reviewed_res.status_code == 200, reviewed_res.text
    reviewed_detail = reviewed_res.json()
    assert reviewed_detail["review"]["decision"] == "approved"
    assert reviewed_detail["capabilities"] == {"can_review": False, "can_export": True}


def test_field_labels_keep_snapshot_scope_and_permissions(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    with workflow_sessions.begin() as db:
        pending = _seed_pending_submission(
            db,
            public_code="SUB-2026-LABELS",
            task=workflow_scenario.root_task,
            assignment=workflow_scenario.parent_assignment_a,
            values={"kinh_phi_du_kien": "10000000", "legacy_key": "Dữ liệu cũ"},
        )
        pending_id = pending.id

    for user in (workflow_scenario.assigner, workflow_scenario.assignee_a):
        response = workflow_client.get(
            f"/api/submissions/{pending_id}/field-labels",
            headers=auth_headers(user),
        )
        assert response.status_code == 200, response.text
        assert response.json() == {"kinh_phi_du_kien": "Kinh phí dự kiến"}

    response = workflow_client.get(
        f"/api/submissions/{pending_id}/field-labels",
        headers=auth_headers(workflow_scenario.outsider),
    )
    assert response.status_code == 404, response.text
    assert response.json()["detail"]["code"] == "SUBMISSION_NOT_FOUND"


def test_approve_latest_submission_transitions_assignment_and_emits_event(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """UC-B05 TC01: approving latest Submission sets status='approved' & emits event."""
    with workflow_sessions.begin() as db:
        sub = _seed_pending_submission(
            db,
            public_code="SUB-2026-APPROVE",
            task=workflow_scenario.root_task,
            assignment=workflow_scenario.parent_assignment_a,
            values={"kinh_phi_du_kien": "10000000", "ten_chuong_trinh": "Chiến dịch MHX 2026"},
        )
        submission_id = sub.id
        frozen_snapshot = dict(sub.field_values_snapshot)

    res = _post_review(
        workflow_client,
        workflow_scenario.assigner,
        submission_id,
        "approved",
        "Đủ điều kiện tổng hợp.",
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["review"]["submission_id"] == submission_id
    assert body["review"]["reviewer_id"] == workflow_scenario.assigner.id
    assert body["review"]["decision"] == "approved"
    assert body["review"]["feedback"] == "Đủ điều kiện tổng hợp."

    # Assigner view never leaks Assignee's private draft_id
    assert body["assignment"]["status"] == "approved"
    assert body["assignment"]["draft_id"] is None
    assert body["assignment"]["latest_submission_id"] == submission_id

    with workflow_sessions() as db:
        persisted = db.get(Submission, submission_id)
        event = db.scalar(
            select(ActivityEvent).where(
                ActivityEvent.event_type == "SubmissionApproved",
                ActivityEvent.entity_id == submission_id,
            )
        )
        assert persisted is not None and event is not None
        assert persisted.field_values_snapshot == frozen_snapshot
        assert event.actor_id == workflow_scenario.assigner.id
        assert event.payload["assignee_id"] == workflow_scenario.assignee_a.id
        assert event.payload["review_id"] == body["review"]["id"]


def test_request_revision_requires_non_blank_feedback_and_allows_resubmit(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """UC-B05 TC02 + TC06: blank feedback -> 422; valid revision -> 201 & allows resubmit."""
    with workflow_sessions.begin() as db:
        draft = db.get(DocumentDraft, workflow_scenario.parent_draft_a.id)
        assert draft is not None
        draft.field_values = {**draft.field_values, "de_xuat_lanh_dao": PROPOSAL_TEXT}
        sub = _seed_pending_submission(
            db,
            public_code="SUB-2026-REVISE",
            task=workflow_scenario.root_task,
            assignment=workflow_scenario.parent_assignment_a,
        )
        submission_id = sub.id

    for blank in (None, "", "   \n\t "):
        rejected = _post_review(
            workflow_client,
            workflow_scenario.assigner,
            submission_id,
            "revision_requested",
            blank,
        )
        detail = _assert_api_error(rejected, 422, "FEEDBACK_REQUIRED")
        assert any(err.get("field") == "feedback" for err in detail.get("field_errors", []))

    ok = _post_review(
        workflow_client,
        workflow_scenario.assigner,
        submission_id,
        "revision_requested",
        "Cần bổ sung chi tiết hạng mục thuê sân khấu.",
    )
    assert ok.status_code == 201, ok.text
    assert ok.json()["assignment"]["status"] == "revision_needed"
    assert ok.json()["review"]["feedback"] == "Cần bổ sung chi tiết hạng mục thuê sân khấu."

    with workflow_sessions() as db:
        event = db.scalar(
            select(ActivityEvent).where(
                ActivityEvent.event_type == "RevisionRequested",
                ActivityEvent.entity_id == submission_id,
            )
        )
        assert event is not None

    with workflow_sessions.begin() as db:
        draft = db.get(DocumentDraft, workflow_scenario.parent_draft_a.id)
        assert draft is not None
        draft.version += 1
        draft.field_values = {**draft.field_values, "kinh_phi_du_kien": "13500000"}
        next_version = draft.version

    resubmit = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(workflow_scenario.assignee_a),
        json={
            "assignment_id": workflow_scenario.parent_assignment_a.id,
            "expected_draft_version": next_version,
        },
    )
    assert resubmit.status_code == 201, resubmit.text
    assert resubmit.json()["submission"]["id"] != submission_id
    assert resubmit.json()["assignment"]["status"] == "submitted"


def test_reject_outdated_submission_duplicate_review_and_cancelled_task(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """UC-B05 TC03 + TC04: outdated -> 409 NOT_LATEST; duplicate -> 409 EXISTS; cancelled -> 409."""
    with workflow_sessions.begin() as db:
        older = _seed_pending_submission(
            db,
            public_code="SUB-2026-OLD",
            task=workflow_scenario.root_task,
            assignment=workflow_scenario.parent_assignment_a,
            version=1,
        )
        newer = _seed_pending_submission(
            db,
            public_code="SUB-2026-NEW",
            task=workflow_scenario.root_task,
            assignment=workflow_scenario.parent_assignment_a,
            version=2,
        )
        older_id, newer_id = older.id, newer.id

    # Reviewing older snapshot when newer exists -> 409 SUBMISSION_NOT_LATEST
    _assert_api_error(
        _post_review(workflow_client, workflow_scenario.assigner, older_id, "approved", "Trễ"),
        409,
        "SUBMISSION_NOT_LATEST",
    )

    # Reviewing already-reviewed latest submission (`sub_approved`) -> 409 REVIEW_ALREADY_EXISTS
    _assert_api_error(
        _post_review(
            workflow_client,
            workflow_scenario.assignee_a,
            workflow_scenario.sub_approved.id,
            "approved",
            "Duyệt lần 2",
        ),
        409,
        "REVIEW_ALREADY_EXISTS",
    )

    # Cancelled Task blocks reviewing even the latest unreviewed submission
    with workflow_sessions.begin() as db:
        root_task = db.get(Task, workflow_scenario.root_task.id)
        assert root_task is not None
        root_task.status = "cancelled"

    _assert_api_error(
        _post_review(workflow_client, workflow_scenario.assigner, newer_id, "approved", "Hủy"),
        409,
        "ASSIGNMENT_CANCELLED",
    )
    with workflow_sessions() as db:
        assert (
            db.scalar(select(SubmissionReview).where(SubmissionReview.submission_id == newer_id))
            is None
        )


def test_approving_subtask_never_mutates_parent_assignment_or_parent_draft(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """UC-B05 TC05 + AGENTS.md #9: child approval never auto-updates Parent Task/Draft."""
    parent_status = workflow_scenario.parent_assignment_a.status
    parent_version = workflow_scenario.parent_draft_a.version
    parent_values = dict(workflow_scenario.parent_draft_a.field_values)

    with workflow_sessions.begin() as db:
        child_task = Task(
            workspace_id=workflow_scenario.ws_internal.id,
            assigner_id=workflow_scenario.assignee_a.id,
            template_id=workflow_scenario.template.id,
            parent_assignment_id=workflow_scenario.parent_assignment_a.id,
            title="Hạng mục hậu cần",
            status="active",
        )
        child_draft = DocumentDraft(
            template_id=workflow_scenario.template.id,
            owner_id=workflow_scenario.subtask_assignee.id,
            title="Nháp hậu cần",
            is_personal=False,
            field_values={"kinh_phi_du_kien": "5000000"},
            version=1,
        )
        db.add_all([child_task, child_draft])
        db.flush()
        child_assignment = TaskAssignment(
            task_id=child_task.id,
            assignee_id=workflow_scenario.subtask_assignee.id,
            draft_id=child_draft.id,
            status="submitted",
        )
        db.add(child_assignment)
        db.flush()
        sub = _seed_pending_submission(
            db,
            public_code="SUB-2026-CHILD",
            task=child_task,
            assignment=child_assignment,
            version=1,
        )
        child_sub_id = sub.id

    res = _post_review(
        workflow_client,
        workflow_scenario.assignee_a,
        child_sub_id,
        "approved",
        "Đạt yêu cầu.",
    )
    assert res.status_code == 201, res.text

    with workflow_sessions() as db:
        parent_asgn = db.get(TaskAssignment, workflow_scenario.parent_assignment_a.id)
        parent_draft = db.get(DocumentDraft, workflow_scenario.parent_draft_a.id)
        assert parent_asgn is not None and parent_draft is not None
        assert parent_asgn.status == parent_status
        assert parent_draft.version == parent_version
        assert parent_draft.field_values == parent_values


def test_submission_history_detail_and_review_isolation(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """UC-B05 TC07 + DEC-011 + DEC-026: 404 for admin/sibling/outsider/superior; 403 self-review."""
    with workflow_sessions.begin() as db:
        sub = _seed_pending_submission(
            db,
            public_code="SUB-2026-ISO",
            task=workflow_scenario.root_task,
            assignment=workflow_scenario.parent_assignment_a,
        )
        root_sub_id = sub.id

    root_asgn_id = workflow_scenario.parent_assignment_a.id

    for unauthorized in (
        workflow_scenario.admin,
        workflow_scenario.assignee_b,
        workflow_scenario.outsider,
    ):
        _assert_api_error(
            workflow_client.get(
                f"/api/assignments/{root_asgn_id}/submissions",
                headers=auth_headers(unauthorized),
            ),
            404,
        )
        _assert_api_error(
            workflow_client.get(
                f"/api/submissions/{root_sub_id}",
                headers=auth_headers(unauthorized),
            ),
            404,
        )
        _assert_api_error(
            _post_review(workflow_client, unauthorized, root_sub_id, "approved", "Hack"),
            404,
        )

    # Superior Root Assigner cannot inspect or review internal cross-workspace Subtask submissions
    _assert_api_error(
        workflow_client.get(
            f"/api/assignments/{workflow_scenario.subtask_assignment.id}/submissions",
            headers=auth_headers(workflow_scenario.assigner),
        ),
        404,
    )
    _assert_api_error(
        workflow_client.get(
            f"/api/submissions/{workflow_scenario.sub_approved.id}",
            headers=auth_headers(workflow_scenario.assigner),
        ),
        404,
    )

    # Assignee cannot self-review -> 403 FORBIDDEN
    _assert_api_error(
        _post_review(
            workflow_client, workflow_scenario.assignee_a, root_sub_id, "approved", "Tự chấm"
        ),
        403,
        "FORBIDDEN",
    )
