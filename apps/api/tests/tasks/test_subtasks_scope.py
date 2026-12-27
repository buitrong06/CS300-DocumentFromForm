from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import (
    ActivityEvent,
    DocumentDraft,
    Task,
    TaskAssignment,
    TaskFieldScope,
    WorkspaceMember,
)
from app.modules.tasks.scope import resolve_task_field_scope
from tests.fixtures.workspace_workflow import WorkflowScenario, auth_headers


def test_resolve_task_field_scope_root_and_nested_subtasks(
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
) -> None:
    with workflow_sessions.begin() as db:
        root_scope = resolve_task_field_scope(
            db, workflow_scenario.root_task.id, workflow_scenario.template.id
        )
        assert root_scope.is_scoped is False
        assert root_scope.editable_field_ids == frozenset(
            {
                workflow_scenario.field_readonly.id,
                workflow_scenario.field_editable.id,
                workflow_scenario.field_hidden.id,
            }
        )
        assert root_scope.readonly_field_ids == frozenset()

        subtask_scope = resolve_task_field_scope(
            db, workflow_scenario.subtask.id, workflow_scenario.template.id
        )
        assert subtask_scope.is_scoped is True
        assert subtask_scope.editable_field_ids == frozenset(
            {workflow_scenario.field_editable.id}
        )
        assert subtask_scope.readonly_field_ids == frozenset(
            {workflow_scenario.field_readonly.id}
        )
        assert workflow_scenario.field_hidden.id not in subtask_scope.visible_field_ids

        # Seed a 3rd-tier nested Subtask under subtask_assignment.
        tier3_task = Task(
            workspace_id=workflow_scenario.ws_internal.id,
            assigner_id=workflow_scenario.subtask_assignee.id,
            template_id=workflow_scenario.template.id,
            parent_assignment_id=workflow_scenario.subtask_assignment.id,
            title="Việc con cấp 3",
            status="active",
        )
        db.add(tier3_task)
        db.flush()
        db.add(
            TaskFieldScope(
                task_id=tier3_task.id,
                template_id=workflow_scenario.template.id,
                template_field_id=workflow_scenario.field_editable.id,
                access_mode="editable",
            )
        )
        db.flush()

        tier3_scope = resolve_task_field_scope(
            db, tier3_task.id, workflow_scenario.template.id
        )
        assert tier3_scope.is_scoped is True
        assert tier3_scope.editable_field_ids == frozenset(
            {workflow_scenario.field_editable.id}
        )
        assert tier3_scope.readonly_field_ids == frozenset()


def test_subtask_options_and_list_pagination(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
) -> None:
    res = workflow_client.get(
        f"/api/assignments/{workflow_scenario.parent_assignment_a.id}/subtask-options",
        headers=auth_headers(workflow_scenario.assignee_a),
    )
    assert res.status_code == 200
    body = res.json()
    assert len(body["fields"]) == 3
    assert all(f["allowed_access_modes"] == ["editable", "readonly"] for f in body["fields"])
    assert [ws["id"] for ws in body["workspaces"]] == [workflow_scenario.ws_internal.id]
    assert len(body["sibling_subtasks"]) == 1
    assert body["sibling_subtasks"][0]["task_id"] == workflow_scenario.subtask.id
    assert body["sibling_subtasks"][0]["editable_template_field_ids"] == [
        workflow_scenario.field_editable.id
    ]

    list_res = workflow_client.get(
        f"/api/assignments/{workflow_scenario.parent_assignment_a.id}/subtasks?status=active&limit=10",
        headers=auth_headers(workflow_scenario.assignee_a),
    )
    assert list_res.status_code == 200
    list_body = list_res.json()
    assert len(list_body["items"]) == 1
    assert list_body["items"][0]["id"] == workflow_scenario.subtask.id
    assert list_body["items"][0]["kind"] == "subtask"


def test_create_cross_workspace_subtask_freezes_readonly_and_emits_warnings(
    workflow_client: TestClient,
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
) -> None:
    # Share field_editable with workflow_scenario.subtask to trigger FIELD_OVERLAP.
    # and due_at later than root_task.due_at (triggers DUE_AFTER_PARENT).
    # Omit field_hidden even though it's on parent -> must not be copied into child Draft.
    later_due = (datetime.now(UTC) + timedelta(days=14)).isoformat()
    res = workflow_client.post(
        f"/api/assignments/{workflow_scenario.parent_assignment_a.id}/subtasks",
        headers=auth_headers(workflow_scenario.assignee_a),
        json={
            "workspace_id": workflow_scenario.ws_internal.id,
            "title": "Tính lại kinh phí dự kiến",
            "assignee_ids": [workflow_scenario.subtask_assignee.id],
            "editable_template_field_ids": [workflow_scenario.field_editable.id],
            "readonly_template_field_ids": [workflow_scenario.field_readonly.id],
            "instructions": "Kiểm tra lại định mức.",
            "due_at": later_due,
        },
    )
    assert res.status_code == 201
    payload = res.json()
    assert payload["task"]["kind"] == "subtask"
    assert payload["task"]["workspace_id"] == workflow_scenario.ws_internal.id
    assert len(payload["assignments"]) == 1

    warning_codes = {w["code"] for w in payload["warnings"]}
    assert warning_codes == {"FIELD_OVERLAP", "DUE_AFTER_PARENT"}

    child_draft_id = payload["assignments"][0]["draft_id"]
    with workflow_sessions.begin() as db:
        child_draft = db.scalar(select(DocumentDraft).where(DocumentDraft.id == child_draft_id))
        assert child_draft is not None
        # Frozen readonly copied; editable left empty; omitted/hidden not copied.
        assert child_draft.field_values == {"ten_chuong_trinh": "Chiến dịch MHX 2026"}

        parent_draft = db.scalar(
            select(DocumentDraft).where(DocumentDraft.id == workflow_scenario.parent_draft_a.id)
        )
        assert parent_draft is not None
        assert parent_draft.field_values["kinh_phi_du_kien"] == "10000000"

        events = list(
            db.scalars(
                select(ActivityEvent).where(ActivityEvent.task_id == payload["task"]["id"])
            )
        )
        event_types = {e.event_type for e in events}
        assert event_types == {"TaskAssigned", "AssignmentCreated"}


def test_create_subtask_rejects_scope_escalation_and_cancelled_parent(
    workflow_client: TestClient,
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
) -> None:
    # Make subtask_assignee can_assign in ws_internal to test 3rd-tier delegation guard.
    with workflow_sessions.begin() as db:
        member = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workflow_scenario.ws_internal.id,
                WorkspaceMember.user_id == workflow_scenario.subtask_assignee.id,
            )
        )
        assert member is not None
        member.can_assign = True

    # 3rd-tier attempt to escalate field_readonly (readonly on 2nd-tier) -> editable must fail 422.
    res = workflow_client.post(
        f"/api/assignments/{workflow_scenario.subtask_assignment.id}/subtasks",
        headers=auth_headers(workflow_scenario.subtask_assignee),
        json={
            "workspace_id": workflow_scenario.ws_internal.id,
            "title": "Leo thang quyền",
            "assignee_ids": [workflow_scenario.assignee_a.id],
            "editable_template_field_ids": [workflow_scenario.field_readonly.id],
            "readonly_template_field_ids": [],
        },
    )
    assert res.status_code == 422
    assert res.json()["detail"]["code"] == "INVALID_FIELD_SCOPE"

    # Cancelled sibling must not trigger FIELD_OVERLAP; cancelled parent returns 409.
    with workflow_sessions.begin() as db:
        sub = db.scalar(select(Task).where(Task.id == workflow_scenario.subtask.id))
        assert sub is not None
        sub.status = "cancelled"

    ok_res = workflow_client.post(
        f"/api/assignments/{workflow_scenario.parent_assignment_a.id}/subtasks",
        headers=auth_headers(workflow_scenario.assignee_a),
        json={
            "workspace_id": workflow_scenario.ws_internal.id,
            "title": "Việc con sau khi hủy việc cũ",
            "assignee_ids": [workflow_scenario.subtask_assignee.id],
            "editable_template_field_ids": [workflow_scenario.field_editable.id],
            "readonly_template_field_ids": [],
        },
    )
    assert ok_res.status_code == 201
    assert ok_res.json()["warnings"] == []

    # Cancel parent_assignment_a -> 409 PARENT_ASSIGNMENT_CANCELLED.
    with workflow_sessions.begin() as db:
        pa = db.scalar(
            select(TaskAssignment).where(
                TaskAssignment.id == workflow_scenario.parent_assignment_a.id
            )
        )
        assert pa is not None
        pa.status = "cancelled"

    cancelled_res = workflow_client.post(
        f"/api/assignments/{workflow_scenario.parent_assignment_a.id}/subtasks",
        headers=auth_headers(workflow_scenario.assignee_a),
        json={
            "workspace_id": workflow_scenario.ws_internal.id,
            "title": "Không hợp lệ",
            "assignee_ids": [workflow_scenario.subtask_assignee.id],
            "editable_template_field_ids": [workflow_scenario.field_editable.id],
            "readonly_template_field_ids": [],
        },
    )
    assert cancelled_res.status_code == 409
    assert cancelled_res.json()["detail"]["code"] == "PARENT_ASSIGNMENT_CANCELLED"


def test_create_subtask_validation_auth_and_sibling_assignment_isolation(
    workflow_client: TestClient,
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
) -> None:
    """Cover INVALID_ASSIGNEE, INVALID_FIELD_SCOPE, non-assignee 403, and other-parent isolation."""
    parent_a_id = workflow_scenario.parent_assignment_a.id
    url = f"/api/assignments/{parent_a_id}/subtasks"
    options_url = f"/api/assignments/{parent_a_id}/subtask-options"
    base_payload = {
        "workspace_id": workflow_scenario.ws_internal.id,
        "title": "Kiểm tra điều kiện",
        "assignee_ids": [workflow_scenario.subtask_assignee.id],
        "editable_template_field_ids": [workflow_scenario.field_editable.id],
        "readonly_template_field_ids": [],
    }

    # Non-assignee (assigner / admin) cannot fetch options or create subtasks.
    for actor in (workflow_scenario.assigner, workflow_scenario.admin):
        assert workflow_client.get(options_url, headers=auth_headers(actor)).status_code == 403
        assert (
            workflow_client.post(url, headers=auth_headers(actor), json=base_payload).status_code
            == 403
        )

    # INVALID_ASSIGNEE: empty list, duplicate IDs, outsider.
    for bad_assignees in (
        [],
        [workflow_scenario.subtask_assignee.id, workflow_scenario.subtask_assignee.id],
        [workflow_scenario.outsider.id],
    ):
        res = workflow_client.post(
            url,
            headers=auth_headers(workflow_scenario.assignee_a),
            json={**base_payload, "assignee_ids": bad_assignees},
        )
        assert res.status_code == 422
        assert res.json()["detail"]["code"] == "INVALID_ASSIGNEE"

    # INVALID_FIELD_SCOPE: empty editable, overlap editable/readonly, unknown field ID.
    for editable, readonly in (
        ([], [workflow_scenario.field_readonly.id]),
        ([workflow_scenario.field_editable.id], [workflow_scenario.field_editable.id]),
        ([999999], []),
    ):
        res = workflow_client.post(
            url,
            headers=auth_headers(workflow_scenario.assignee_a),
            json={
                **base_payload,
                "editable_template_field_ids": editable,
                "readonly_template_field_ids": readonly,
            },
        )
        assert res.status_code == 422
        assert res.json()["detail"]["code"] == "INVALID_FIELD_SCOPE"

    # Subtask under another Parent Assignment (assignment_b) must not trigger FIELD_OVERLAP.
    with workflow_sessions.begin() as db:
        other_subtask = Task(
            workspace_id=workflow_scenario.ws_internal.id,
            assigner_id=workflow_scenario.assignee_b.id,
            template_id=workflow_scenario.template.id,
            parent_assignment_id=workflow_scenario.assignment_b.id,
            title="Việc con của Khánh",
            status="active",
        )
        db.add(other_subtask)
        db.flush()
        db.add(
            TaskFieldScope(
                task_id=other_subtask.id,
                template_id=workflow_scenario.template.id,
                template_field_id=workflow_scenario.field_editable.id,
                access_mode="editable",
            )
        )
        # Cancel assignee_a's own existing subtask so only other_subtask overlaps.
        sub_a = db.get(Task, workflow_scenario.subtask.id)
        assert sub_a is not None
        sub_a.status = "cancelled"

    ok_res = workflow_client.post(
        url,
        headers=auth_headers(workflow_scenario.assignee_a),
        json=base_payload,
    )
    assert ok_res.status_code == 201
    assert ok_res.json()["warnings"] == []


def test_create_subtask_refreshes_locked_parent_when_cancelled_after_access_check(
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
    monkeypatch: Any,
) -> None:
    import pytest
    from fastapi import HTTPException

    from app.modules.tasks import subtasks_service

    real_parent_access = subtasks_service._require_parent_access
    parent_id = workflow_scenario.parent_assignment_a.id
    parent_task_id = workflow_scenario.root_task.id

    for model_kind in ("assignment", "task"):
        with workflow_sessions.begin() as db:
            parent_row = db.get(TaskAssignment, parent_id)
            task_row = db.get(Task, parent_task_id)
            assert parent_row is not None and task_row is not None
            parent_row.status = "in_progress"
            task_row.status = "active"

        def parent_access_then_cancel(
            db: Session,
            user_id: int,
            target_parent_id: int,
            *,
            require_assignee: bool = False,
            cancel_kind: str = model_kind,
        ) -> Any:
            access = real_parent_access(
                db, user_id, target_parent_id, require_assignee=require_assignee
            )
            # Cancel on another session after the pre-lock read populates the identity map.
            with workflow_sessions.begin() as other_db:
                if cancel_kind == "task":
                    task = other_db.get(Task, parent_task_id)
                    assert task is not None
                    task.status = "cancelled"
                else:
                    parent = other_db.get(TaskAssignment, target_parent_id)
                    assert parent is not None
                    parent.status = "cancelled"
            return access

        monkeypatch.setattr(subtasks_service, "_require_parent_access", parent_access_then_cancel)
        request = subtasks_service.CreateSubtaskRequest(
            workspace_id=workflow_scenario.ws_internal.id,
            title="Việc con đua hủy",
            assignee_ids=[workflow_scenario.subtask_assignee.id],
            editable_template_field_ids=[workflow_scenario.field_editable.id],
            readonly_template_field_ids=[],
        )
        with workflow_sessions() as db, pytest.raises(HTTPException) as exc_info:
            subtasks_service.create_subtask(
                db,
                user_id=workflow_scenario.assignee_a.id,
                parent_assignment_id=parent_id,
                request=request,
            )
        assert exc_info.value.status_code == 409
        assert exc_info.value.detail["code"] == "PARENT_ASSIGNMENT_CANCELLED"  # type: ignore[index]
