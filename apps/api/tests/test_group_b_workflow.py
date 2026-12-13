"""End-to-end Group B workflow tests covering UC-B01 through UC-B08 with real TV1-TV5 code."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import TemplateField, User, WorkspaceMember
from tests.fixtures.workspace_workflow import (
    WorkflowScenario,
    auth_headers,
    workflow_client,
    workflow_scenario,
    workflow_sessions,
)

__all__ = ["workflow_client", "workflow_scenario", "workflow_sessions"]


def test_group_b_full_lifecycle_uc_b01_to_uc_b08(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
) -> None:
    """Walk one full Root Task -> Subtask -> Submit/Review -> Discuss -> Apply -> Progress flow."""
    s = workflow_scenario
    now = datetime.now(UTC)

    # UC-B01: Assigner creates a new Root Task for 2 recipients with isolated Drafts.
    create_res = workflow_client.post(
        f"/api/workspaces/{s.ws_superior.id}/tasks",
        headers=auth_headers(s.assigner),
        json={
            "template_id": s.template.id,
            "title": "Tờ trình tổng kết học kỳ",
            "instructions": "Hoàn thành và nộp trước hạn.",
            "assignee_ids": [s.assignee_a.id, s.assignee_b.id],
            "due_at": (now + timedelta(days=7)).isoformat(),
        },
    )
    assert create_res.status_code == 201, create_res.text
    root_id = create_res.json()["task"]["id"]
    assignments_by_user = {
        item["assignee_id"]: item for item in create_res.json()["assignments"]
    }
    asgn_a = assignments_by_user[s.assignee_a.id]
    asgn_b = assignments_by_user[s.assignee_b.id]
    # Assigner never sees recipients' private Draft IDs in the create response.
    assert asgn_a["draft_id"] is None and asgn_b["draft_id"] is None

    # Recipients receive AssignmentCreated in Inbox.
    notifs_a = workflow_client.get("/api/me/notifications", headers=auth_headers(s.assignee_a))
    assert notifs_a.status_code == 200
    assert any(
        item["event_type"] == "AssignmentCreated" and item["task_id"] == root_id
        for item in notifs_a.json()["items"]
    )

    # UC-B02: Each recipient sees their own independent Draft via Task detail.
    my_tasks = workflow_client.get("/api/me/assignments", headers=auth_headers(s.assignee_a))
    assert my_tasks.status_code == 200
    assert any(item["task"]["id"] == root_id for item in my_tasks.json()["items"])

    detail_a = workflow_client.get(f"/api/tasks/{root_id}", headers=auth_headers(s.assignee_a))
    assert detail_a.status_code == 200
    assert detail_a.json()["my_assignment"]["id"] == asgn_a["id"]
    draft_a_id = detail_a.json()["my_assignment"]["draft_id"]

    detail_b = workflow_client.get(f"/api/tasks/{root_id}", headers=auth_headers(s.assignee_b))
    assert detail_b.status_code == 200
    draft_b_id = detail_b.json()["my_assignment"]["draft_id"]
    assert draft_a_id is not None and draft_b_id is not None and draft_a_id != draft_b_id

    save_parent = workflow_client.put(
        f"/api/drafts/{draft_a_id}",
        headers=auth_headers(s.assignee_a),
        json={
            "expected_version": 1,
            "field_values": {s.field_readonly.field_key: "Chiến dịch Xuân 2027"},
        },
    )
    assert save_parent.status_code == 200, save_parent.text
    parent_draft_version = save_parent.json()["draft"]["version"]

    # UC-B03: Assignee A delegates a cross-workspace Subtask into ws_internal.
    options_res = workflow_client.get(
        f"/api/assignments/{asgn_a['id']}/subtask-options",
        headers=auth_headers(s.assignee_a),
    )
    assert options_res.status_code == 200
    assert s.ws_internal.id in {ws["id"] for ws in options_res.json()["workspaces"]}

    sub_create = workflow_client.post(
        f"/api/assignments/{asgn_a['id']}/subtasks",
        headers=auth_headers(s.assignee_a),
        json={
            "workspace_id": s.ws_internal.id,
            "title": "Tính kinh phí Xuân 2027",
            "assignee_ids": [s.subtask_assignee.id],
            "editable_template_field_ids": [s.field_editable.id],
            "readonly_template_field_ids": [s.field_readonly.id],
            "due_at": (now + timedelta(days=3)).isoformat(),
        },
    )
    assert sub_create.status_code == 201, sub_create.text
    subtask_id = sub_create.json()["task"]["id"]
    sub_asgn = sub_create.json()["assignments"][0]
    sub_draft_id = sub_asgn["draft_id"]

    # Subtask assignee sees frozen readonly context, cannot access Parent Task (404).
    assert (
        workflow_client.get(
            f"/api/tasks/{root_id}", headers=auth_headers(s.subtask_assignee)
        ).status_code
        == 404
    )
    sub_draft = workflow_client.get(
        f"/api/drafts/{sub_draft_id}", headers=auth_headers(s.subtask_assignee)
    )
    assert sub_draft.status_code == 200
    assert (
        sub_draft.json()["draft"]["field_values"][s.field_readonly.field_key]
        == "Chiến dịch Xuân 2027"
    )

    # UC-B04 + UC-B05 (Subtask): submit v1 -> request revision -> resubmit v2 -> approve.
    sub_save_1 = workflow_client.put(
        f"/api/drafts/{sub_draft_id}",
        headers=auth_headers(s.subtask_assignee),
        json={
            "expected_version": 1,
            "field_values": {s.field_editable.field_key: "12000000"},
        },
    )
    assert sub_save_1.status_code == 200
    sub_submit_1 = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(s.subtask_assignee),
        json={
            "assignment_id": sub_asgn["id"],
            "expected_draft_version": sub_save_1.json()["draft"]["version"],
        },
    )
    assert sub_submit_1.status_code == 201, sub_submit_1.text
    sub_id_1 = sub_submit_1.json()["submission"]["id"]

    rev_req = workflow_client.post(
        f"/api/submissions/{sub_id_1}/review",
        headers=auth_headers(s.assignee_a),
        json={"decision": "revision_requested", "feedback": "Cần bổ sung chi phí hậu cần."},
    )
    assert rev_req.status_code == 201, rev_req.text

    sub_save_2 = workflow_client.put(
        f"/api/drafts/{sub_draft_id}",
        headers=auth_headers(s.subtask_assignee),
        json={
            "expected_version": sub_save_1.json()["draft"]["version"],
            "field_values": {s.field_editable.field_key: "15500000"},
        },
    )
    assert sub_save_2.status_code == 200
    sub_submit_2 = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(s.subtask_assignee),
        json={
            "assignment_id": sub_asgn["id"],
            "expected_draft_version": sub_save_2.json()["draft"]["version"],
        },
    )
    assert sub_submit_2.status_code == 201, sub_submit_2.text
    sub_id_2 = sub_submit_2.json()["submission"]["id"]
    # Subtask snapshot includes editable field only, never readonly.
    assert sub_submit_2.json()["submission"]["field_values_snapshot"] == {
        s.field_editable.field_key: "15500000"
    }

    sub_approve = workflow_client.post(
        f"/api/submissions/{sub_id_2}/review",
        headers=auth_headers(s.assignee_a),
        json={"decision": "approved", "feedback": "Số liệu hợp lệ."},
    )
    assert sub_approve.status_code == 201, sub_approve.text

    # Approving child Subtask never auto-submits or auto-approves Parent Assignment.
    parent_after_child = workflow_client.get(
        f"/api/tasks/{root_id}", headers=auth_headers(s.assignee_a)
    )
    assert parent_after_child.json()["my_assignment"]["status"] == "in_progress"

    # UC-B07: Shared & private comments isolated across siblings.
    shared_comment = workflow_client.post(
        f"/api/tasks/{root_id}/comments",
        headers=auth_headers(s.assigner),
        json={"body": "Mọi người cập nhật tiến độ nhé", "mentions": []},
    )
    assert shared_comment.status_code == 201
    private_comment = workflow_client.post(
        f"/api/tasks/{subtask_id}/comments",
        headers=auth_headers(s.assignee_a),
        json={
            "body": "Đã duyệt @SUB",
            "assignment_id": sub_asgn["id"],
            "mentions": [{"offset": 9, "length": 4, "type": "submission", "id": sub_id_2}],
        },
    )
    assert private_comment.status_code == 201, private_comment.text
    assert (
        workflow_client.get(
            f"/api/tasks/{root_id}/comments",
            headers=auth_headers(s.assignee_b),
            params={"assignment_id": asgn_a["id"]},
        ).status_code
        == 404
    )

    # UC-B06: Manual Apply of approved Subtask submission into Parent Draft.
    apply_opts = workflow_client.get(
        f"/api/tasks/{root_id}/apply-options", headers=auth_headers(s.assignee_a)
    )
    assert apply_opts.status_code == 200
    budget_field = next(
        f for f in apply_opts.json()["fields"] if f["field_key"] == s.field_editable.field_key
    )
    assert [c["submission_id"] for c in budget_field["contributions"]] == [sub_id_2]

    apply_res = workflow_client.post(
        "/api/apply",
        headers=auth_headers(s.assignee_a),
        json={
            "parent_draft_id": draft_a_id,
            "expected_parent_draft_version": parent_draft_version,
            "target_template_field_id": s.field_editable.id,
            "value_after": "15500000",
            "apply_mode": "direct",
            "source_submission_ids": [sub_id_2],
        },
    )
    assert apply_res.status_code == 200, apply_res.text
    applied_version = apply_res.json()["draft_version"]
    assert applied_version == parent_draft_version + 1

    # UC-B04 + UC-B05 (Parent): complete remaining field, submit Parent, Assigner approves.
    parent_final_save = workflow_client.put(
        f"/api/drafts/{draft_a_id}",
        headers=auth_headers(s.assignee_a),
        json={
            "expected_version": applied_version,
            "field_values": {
                s.field_readonly.field_key: "Chiến dịch Xuân 2027",
                s.field_editable.field_key: "15500000",
                s.field_hidden.field_key: "Đề xuất phê duyệt toàn bộ kinh phí.",
            },
        },
    )
    assert parent_final_save.status_code == 200
    parent_submit = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(s.assignee_a),
        json={
            "assignment_id": asgn_a["id"],
            "expected_draft_version": parent_final_save.json()["draft"]["version"],
        },
    )
    assert parent_submit.status_code == 201, parent_submit.text
    parent_sub_id = parent_submit.json()["submission"]["id"]

    parent_approve = workflow_client.post(
        f"/api/submissions/{parent_sub_id}/review",
        headers=auth_headers(s.assigner),
        json={"decision": "approved", "feedback": "Đồng ý trình ký."},
    )
    assert parent_approve.status_code == 201

    # UC-B08: Progress reflects 1 approved + 1 assigned; non-participating admin sees counts only.
    assigner_progress = workflow_client.get(
        f"/api/tasks/{root_id}/progress", headers=auth_headers(s.assigner)
    )
    assert assigner_progress.status_code == 200
    counts = assigner_progress.json()["counts_by_status"]
    assert counts["approved"] == 1
    assert counts["assigned"] == 1

    admin_detail = workflow_client.get(f"/api/tasks/{root_id}", headers=auth_headers(s.admin))
    assert admin_detail.status_code == 200
    assert admin_detail.json()["capabilities"]["can_view_progress"] is True
    assert admin_detail.json()["capabilities"]["can_view_submissions"] is False
    assert admin_detail.json()["capabilities"]["can_view_discussion"] is False

    admin_progress = workflow_client.get(
        f"/api/tasks/{root_id}/progress", headers=auth_headers(s.admin)
    )
    assert admin_progress.status_code == 200
    for row in admin_progress.json()["assignments"]:
        assert row["draft_id"] is None
        assert row["latest_submission_id"] is None


def test_group_b_cancel_cascade_and_reassign_flow(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
) -> None:
    """UC-B08: Cancelling Parent Assignment cascades to active Subtask and notifies assignees."""
    s = workflow_scenario

    # Cancel parent_assignment_a -> cascades to workflow_scenario.subtask.
    cancel_res = workflow_client.post(
        f"/api/assignments/{s.parent_assignment_a.id}/cancel",
        headers=auth_headers(s.assigner),
    )
    assert cancel_res.status_code == 200, cancel_res.text
    assert cancel_res.json()["status"] == "cancelled"

    sub_detail = workflow_client.get(
        f"/api/tasks/{s.subtask.id}", headers=auth_headers(s.subtask_assignee)
    )
    assert sub_detail.status_code == 200
    assert sub_detail.json()["task"]["status"] == "cancelled"

    # Reassigning assignment_b to a new active member cancels old assignment & creates new Draft.
    reassign_res = workflow_client.post(
        f"/api/assignments/{s.assignment_b.id}/reassign",
        headers=auth_headers(s.assigner),
        json={"assignee_id": s.admin.id},
    )
    assert reassign_res.status_code == 200, reassign_res.text
    body = reassign_res.json()
    assert body["cancelled_assignment"]["id"] == s.assignment_b.id
    assert body["cancelled_assignment"]["status"] == "cancelled"
    assert body["new_assignment"]["assignee_id"] == s.admin.id
    assert body["new_assignment"]["draft_id"] != s.draft_b.id

    # Affected assignee receives AssignmentCancelled in Inbox.
    notifs = workflow_client.get("/api/me/notifications", headers=auth_headers(s.assignee_a))
    assert notifs.status_code == 200
    assert any(
        item["event_type"] == "AssignmentCancelled" and item["task_id"] == s.root_task.id
        for item in notifs.json()["items"]
    )


def test_group_b_blocking_and_guard_flows(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """UC-B04/B05/B06 guards: required fields, auto_rules, scoped submit, stale review/apply."""
    s = workflow_scenario

    # Configure an automatic_rule (maximum) and a semantic_criterion on kinh_phi_du_kien.
    with workflow_sessions.begin() as db:
        budget_field = db.get(TemplateField, s.field_editable.id)
        assert budget_field is not None
        budget_field.automatic_rules = [{"rule_type": "maximum", "value": 50_000_000}]
        budget_field.semantic_criteria = [
            {"id": "budget_note", "description": "Cần giải trình rõ định mức."}
        ]

    # 1. UC-B04 A1: Missing required fields blocks Submit with 422 SUBMISSION_BLOCKED.
    missing_save = workflow_client.put(
        f"/api/drafts/{s.draft_b.id}",
        headers=auth_headers(s.assignee_b),
        json={
            "expected_version": s.draft_b.version,
            "field_values": {
                s.field_readonly.field_key: "Chiến dịch MHX 2026",
                s.field_editable.field_key: "",
            },
        },
    )
    assert missing_save.status_code == 200
    v_missing = missing_save.json()["draft"]["version"]

    blocked_missing = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(s.assignee_b),
        json={"assignment_id": s.assignment_b.id, "expected_draft_version": v_missing},
    )
    assert blocked_missing.status_code == 422
    detail_missing = blocked_missing.json()["detail"]
    assert detail_missing["code"] == "SUBMISSION_BLOCKED"
    assert detail_missing["validation"]["gate"]["submit_allowed"] is False
    assert "required.kinh_phi_du_kien" in detail_missing["validation"]["gate"]["blocking_codes"]
    assert "required.de_xuat_lanh_dao" in detail_missing["validation"]["gate"]["blocking_codes"]

    # 2. UC-B04 A1: Violating automatic_rules blocks Submit (422), 
    # even when all required fields exist.
    rule_save = workflow_client.put(
        f"/api/drafts/{s.draft_b.id}",
        headers=auth_headers(s.assignee_b),
        json={
            "expected_version": v_missing,
            "field_values": {
                s.field_readonly.field_key: "Chiến dịch MHX 2026",
                s.field_editable.field_key: "80000000",
                s.field_hidden.field_key: "Đề xuất kinh phí",
            },
        },
    )
    assert rule_save.status_code == 200
    v_rule = rule_save.json()["draft"]["version"]

    blocked_rule = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(s.assignee_b),
        json={"assignment_id": s.assignment_b.id, "expected_draft_version": v_rule},
    )
    assert blocked_rule.status_code == 422
    detail_rule = blocked_rule.json()["detail"]
    assert detail_rule["code"] == "SUBMISSION_BLOCKED"
    assert "rule.kinh_phi_du_kien.maximum" in detail_rule["validation"]["gate"]["blocking_codes"]

    # 3. Fixing automatic_rule allows Submit despite semantic_criteria warning.
    valid_save = workflow_client.put(
        f"/api/drafts/{s.draft_b.id}",
        headers=auth_headers(s.assignee_b),
        json={
            "expected_version": v_rule,
            "field_values": {
                s.field_readonly.field_key: "Chiến dịch MHX 2026",
                s.field_editable.field_key: "20000000",
                s.field_hidden.field_key: "Đề xuất kinh phí",
            },
        },
    )
    assert valid_save.status_code == 200
    v_valid = valid_save.json()["draft"]["version"]

    sub_1 = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(s.assignee_b),
        json={"assignment_id": s.assignment_b.id, "expected_draft_version": v_valid},
    )
    assert sub_1.status_code == 201, sub_1.text
    sub_1_id = sub_1.json()["submission"]["id"]

    # 4. UC-B05 guards: blank feedback on revision_requested (422) & outdated snapshot (409).
    blank_rev = workflow_client.post(
        f"/api/submissions/{sub_1_id}/review",
        headers=auth_headers(s.assigner),
        json={"decision": "revision_requested", "feedback": "   "},
    )
    assert blank_rev.status_code == 422

    # Resubmit newer snapshot so sub_1 becomes outdated.
    resave = workflow_client.put(
        f"/api/drafts/{s.draft_b.id}",
        headers=auth_headers(s.assignee_b),
        json={
            "expected_version": v_valid,
            "field_values": {
                s.field_readonly.field_key: "Chiến dịch MHX 2026",
                s.field_editable.field_key: "21000000",
                s.field_hidden.field_key: "Đề xuất kinh phí (cập nhật)",
            },
        },
    )
    assert resave.status_code == 200
    v_resave = resave.json()["draft"]["version"]
    sub_2 = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(s.assignee_b),
        json={"assignment_id": s.assignment_b.id, "expected_draft_version": v_resave},
    )
    assert sub_2.status_code == 201
    sub_2_id = sub_2.json()["submission"]["id"]

    stale_review = workflow_client.post(
        f"/api/submissions/{sub_1_id}/review",
        headers=auth_headers(s.assigner),
        json={"decision": "approved"},
    )
    assert stale_review.status_code == 409
    assert stale_review.json()["detail"]["code"] == "SUBMISSION_NOT_LATEST"

    # Approve latest submission -> terminal state blocks any further Submit (409).
    approve_res = workflow_client.post(
        f"/api/submissions/{sub_2_id}/review",
        headers=auth_headers(s.assigner),
        json={"decision": "approved"},
    )
    assert approve_res.status_code == 201

    terminal_submit = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(s.assignee_b),
        json={"assignment_id": s.assignment_b.id, "expected_draft_version": v_resave},
    )
    assert terminal_submit.status_code == 409
    assert terminal_submit.json()["detail"]["code"] == "ASSIGNMENT_ALREADY_APPROVED"

    # 5. UC-B03 + UC-B04 Subtask scope: blank hidden required field does not block Subtask submit,
    # while blank editable field blocks Subtask submit.
    sub_create = workflow_client.post(
        f"/api/assignments/{s.parent_assignment_a.id}/subtasks",
        headers=auth_headers(s.assignee_a),
        json={
            "workspace_id": s.ws_internal.id,
            "title": "Kiểm tra scope khi nộp",
            "assignee_ids": [s.subtask_assignee.id],
            "editable_template_field_ids": [s.field_editable.id],
            "readonly_template_field_ids": [s.field_readonly.id],
        },
    )
    assert sub_create.status_code == 201
    new_sub_asgn = sub_create.json()["assignments"][0]
    new_sub_draft_id = new_sub_asgn["draft_id"]

    sub_blocked = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(s.subtask_assignee),
        json={"assignment_id": new_sub_asgn["id"], "expected_draft_version": 1},
    )
    assert sub_blocked.status_code == 422
    assert sub_blocked.json()["detail"]["code"] == "SUBMISSION_BLOCKED"

    sub_edit = workflow_client.put(
        f"/api/drafts/{new_sub_draft_id}",
        headers=auth_headers(s.subtask_assignee),
        json={
            "expected_version": 1,
            "field_values": {s.field_editable.field_key: "18000000"},
        },
    )
    assert sub_edit.status_code == 200
    sub_ok = workflow_client.post(
        "/api/submissions",
        headers=auth_headers(s.subtask_assignee),
        json={
            "assignment_id": new_sub_asgn["id"],
            "expected_draft_version": sub_edit.json()["draft"]["version"],
        },
    )
    assert sub_ok.status_code == 201

    # 6. UC-B06 Apply guards: unapproved source (422) & stale Parent Draft version (409).
    unapproved_apply = workflow_client.post(
        "/api/apply",
        headers=auth_headers(s.assignee_a),
        json={
            "parent_draft_id": s.parent_draft_a.id,
            "expected_parent_draft_version": s.parent_draft_a.version,
            "target_template_field_id": s.field_editable.id,
            "value_after": "12000000",
            "apply_mode": "direct",
            "source_submission_ids": [s.sub_revision_requested.id],
        },
    )
    assert unapproved_apply.status_code == 422
    assert unapproved_apply.json()["detail"]["code"] == "INVALID_APPLY_SOURCE"

    stale_apply = workflow_client.post(
        "/api/apply",
        headers=auth_headers(s.assignee_a),
        json={
            "parent_draft_id": s.parent_draft_a.id,
            "expected_parent_draft_version": s.parent_draft_a.version + 99,
            "target_template_field_id": s.field_editable.id,
            "value_after": "15000000",
            "apply_mode": "direct",
            "source_submission_ids": [s.sub_approved.id],
        },
    )
    assert stale_apply.status_code == 409
    assert stale_apply.json()["detail"]["code"] == "DRAFT_VERSION_CONFLICT"


def test_group_b_csv_edge_cases(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """
    Cover remaining CSV Group B cases: 
    UC-B01 TC03/05, UC-B02 TC02-04,
    UC-B03 TC01/05, UC-B08 TC02/03/05.
    """
    s = workflow_scenario
    now = datetime.now(UTC)

    # UC-B01 TC03: Past deadline rejected with 422 INVALID_DEADLINE.
    past_res = workflow_client.post(
        f"/api/workspaces/{s.ws_superior.id}/tasks",
        headers=auth_headers(s.assigner),
        json={
            "template_id": s.template.id,
            "title": "Hạn quá khứ",
            "assignee_ids": [s.assignee_a.id],
            "due_at": (now - timedelta(days=1)).isoformat(),
        },
    )
    assert past_res.status_code == 422
    assert past_res.json()["detail"]["code"] == "INVALID_DEADLINE"

    # UC-B01 TC05: Contextual role duality (assignee_a lacks can_assign in ws_superior -> 403).
    denied_create = workflow_client.post(
        f"/api/workspaces/{s.ws_superior.id}/tasks",
        headers=auth_headers(s.assignee_a),
        json={
            "template_id": s.template.id,
            "title": "Không đủ quyền",
            "assignee_ids": [s.assignee_b.id],
        },
    )
    assert denied_create.status_code == 403

    # UC-B02 TC02 & UC-B08 TC05: Outsider gets empty My Tasks and 404 on workspace tasks / progress.
    assert (
        workflow_client.get("/api/me/assignments", headers=auth_headers(s.outsider)).json()["items"]
        == []
    )
    assert (
        workflow_client.get(
            f"/api/workspaces/{s.ws_superior.id}/tasks", headers=auth_headers(s.outsider)
        ).status_code
        == 404
    )
    assert (
        workflow_client.get(
            f"/api/tasks/{s.root_task.id}/progress", headers=auth_headers(s.outsider)
        ).status_code
        == 404
    )

    # UC-B08 TC03: Newly created workspace with 0 tasks shows empty list.
    empty_ws = workflow_client.post(
        "/api/workspaces",
        headers=auth_headers(s.admin),
        json={"name": "Workspace Trống"},
    )
    assert empty_ws.status_code == 201
    empty_ws_id = empty_ws.json()["id"]
    assert (
        workflow_client.get(
            f"/api/workspaces/{empty_ws_id}/tasks", headers=auth_headers(s.admin)
        ).json()["items"]
        == []
    )

    # UC-B02 TC03: Cross-recipient Draft access denied; revoking membership denies Task & hides it.
    assert (
        workflow_client.get(
            f"/api/drafts/{s.draft_b.id}", headers=auth_headers(s.assignee_a)
        ).status_code
        == 404
    )

    # UC-B02 TC04 & UC-B08 TC02: Overdue task shows overdue=true, 
    # Draft stays editable, filters match.
    overdue_task = workflow_client.post(
        f"/api/workspaces/{s.ws_superior.id}/tasks",
        headers=auth_headers(s.assigner),
        json={
            "template_id": s.template.id,
            "title": "Công việc sắp quá hạn",
            "assignee_ids": [s.assignee_b.id],
            "due_at": (now + timedelta(hours=2)).isoformat(),
        },
    )
    assert overdue_task.status_code == 201
    overdue_task_id = overdue_task.json()["task"]["id"]
    with workflow_sessions.begin() as db:
        from app.core.models import Task as TaskModel

        t = db.get(TaskModel, overdue_task_id)
        assert t is not None
        t.due_at = now - timedelta(hours=1)

    overdue_list = workflow_client.get(
        f"/api/workspaces/{s.ws_superior.id}/tasks",
        headers=auth_headers(s.assigner),
        params={"overdue": "true"},
    )
    assert overdue_list.status_code == 200
    assert [item["id"] for item in overdue_list.json()["items"]] == [overdue_task_id]

    my_overdue = workflow_client.get(
        "/api/me/assignments",
        headers=auth_headers(s.assignee_b),
        params={"overdue": "true"},
    )
    assert my_overdue.status_code == 200
    assert my_overdue.json()["items"][0]["assignment"]["overdue"] is True
    overdue_draft_id = my_overdue.json()["items"][0]["assignment"]["draft_id"]
    assert (
        workflow_client.put(
            f"/api/drafts/{overdue_draft_id}",
            headers=auth_headers(s.assignee_b),
            json={"expected_version": 1, 
                  "field_values": {s.field_readonly.field_key: "Vẫn sửa được"}
                },
        ).status_code
        == 200
    )

    # Revoke assignee_b membership -> task detail returns 404 and My Tasks excludes ws_superior.
    revoke_res = workflow_client.delete(
        f"/api/workspaces/{s.ws_superior.id}/members/{s.assignee_b.id}",
        headers=auth_headers(s.admin),
    )
    assert revoke_res.status_code == 204
    assert (
        workflow_client.get(
            f"/api/tasks/{overdue_task_id}", headers=auth_headers(s.assignee_b)
        ).status_code
        == 404
    )
    assert (
        workflow_client.get("/api/me/assignments", headers=auth_headers(s.assignee_b)).json()[
            "items"
        ]
        == []
    )

    # UC-B03 TC01 & TC05: Multi-recipient Subtask 
    # delegating 100% of fields (S = F) + denied ws (403).
    with workflow_sessions.begin() as db:
        extra_user = User(
            firebase_uid="ws-extra-staff",
            email="extra-staff@example.test",
            display_name="Thành viên 2",
        )
        db.add(extra_user)
        db.flush()
        db.add(
            WorkspaceMember(
                workspace_id=s.ws_internal.id,
                user_id=extra_user.id,
                role="member",
                can_assign=False,
            )
        )

    all_fields_sub = workflow_client.post(
        f"/api/assignments/{s.parent_assignment_a.id}/subtasks",
        headers=auth_headers(s.assignee_a),
        json={
            "workspace_id": s.ws_internal.id,
            "title": "Giao toàn bộ trường cho 2 người",
            "assignee_ids": [s.subtask_assignee.id, extra_user.id],
            "editable_template_field_ids": [
                s.field_readonly.id,
                s.field_editable.id,
                s.field_hidden.id,
            ],
            "readonly_template_field_ids": [],
        },
    )
    assert all_fields_sub.status_code == 201, all_fields_sub.text
    created_assignments = all_fields_sub.json()["assignments"]
    assert len(created_assignments) == 2
    assert created_assignments[0]["draft_id"] != created_assignments[1]["draft_id"]

    denied_sub_ws = workflow_client.post(
        f"/api/assignments/{s.parent_assignment_a.id}/subtasks",
        headers=auth_headers(s.assignee_a),
        json={
            "workspace_id": s.ws_superior.id,
            "title": "Không có quyền giao ở workspace cha",
            "assignee_ids": [s.assigner.id],
            "editable_template_field_ids": [s.field_editable.id],
            "readonly_template_field_ids": [],
        },
    )
    assert denied_sub_ws.status_code == 403
