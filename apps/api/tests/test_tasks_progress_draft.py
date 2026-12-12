from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import (
    ActivityEvent,
    DocumentDraft,
    DocumentTemplate,
    FileArtifact,
    FormattingPreset,
    Submission,
    Task,
    TaskAssignment,
    TemplateField,
    User,
    WorkspaceMember,
)
from app.modules.drafts.service import resolve_accessible_draft
from app.modules.tasks.access import get_assignment_access, get_task_access
from app.modules.templates.lifecycle import build_supported_preset_docx
from app.modules.templates.schemas import CandidateStatus
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.shared.pagination import encode_cursor
from tests.fixtures.workspace_workflow import (
    WorkflowScenario,
    auth_headers,
    workflow_client,
    workflow_scenario,
    workflow_sessions,
)

__all__ = ["workflow_client", "workflow_scenario", "workflow_sessions"]


def _seed_renderable_template(
    db: Session,
    owner: User,
    storage_dir: Path,
) -> tuple[DocumentTemplate, TemplateField, TemplateField, TemplateField]:
    """Create a published preset template with a real DOCX source artifact for export tests."""
    preset = FormattingPreset(
        slug="nd30-tv2-render",
        version=1,
        name="ND30 Render",
        is_builtin=True,
        status="published",
        created_by=owner.id,
        core={},
        advanced={},
        document_types={"to_trinh": {}},
        unruled={},
        evidence={},
    )
    db.add(preset)
    db.flush()

    source_bytes = build_supported_preset_docx("to_trinh", {})
    generation = DocxAnalyzer().analyze(source_bytes, filename="to_trinh.docx")
    accepted_candidates = [
        c.model_copy(update={"status": CandidateStatus.ACCEPTED})
        for c in generation.candidates[:3]
    ]
    generation = generation.model_copy(update={"candidates": accepted_candidates})

    storage_dir.mkdir(parents=True, exist_ok=True)
    storage_key = "tv2-test/to_trinh.docx"
    (storage_dir / storage_key).parent.mkdir(parents=True, exist_ok=True)
    (storage_dir / storage_key).write_bytes(source_bytes)

    artifact = FileArtifact(
        storage_key=storage_key,
        original_filename="to_trinh.docx",
        mime_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        byte_size=len(source_bytes),
        sha256="0" * 64,
        uploaded_by=owner.id,
    )
    db.add(artifact)
    db.flush()

    template = DocumentTemplate(
        owner_id=owner.id,
        slug="to-trinh-tv2-render",
        version=1,
        name="Tờ trình render",
        source_type="preset",
        preset_id=preset.id,
        document_type_key="to_trinh",
        source_artifact_id=artifact.id,
        extraction_state=generation.model_dump(mode="json"),
        status="published",
        published_at=datetime.now(UTC),
    )
    db.add(template)
    db.flush()

    fields: list[TemplateField] = []
    for idx, candidate in enumerate(accepted_candidates):
        field = TemplateField(
            template_id=template.id,
            field_key=candidate.id,
            label=candidate.label,
            field_type=candidate.type.value,
            is_required=candidate.rules.required,
            display_order=idx,
            bindings=[{"source": "docx_analyzer", "key": candidate.id}],
        )
        db.add(field)
        fields.append(field)
    db.flush()
    return template, fields[0], fields[1], fields[2]


def test_uc_b01_create_root_task_and_atomic_rollback(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    due_at = (datetime.now(UTC) + timedelta(days=5)).isoformat()

    # Happy path: 2 recipients -> 1 Task, 2 Assignments, 2 distinct Draft IDs
    res = workflow_client.post(
        f"/api/workspaces/{workflow_scenario.ws_superior.id}/tasks",
        headers=auth_headers(workflow_scenario.assigner),
        json={
            "template_id": workflow_scenario.template.id,
            "title": "Lập kế hoạch quý IV",
            "assignee_ids": [
                workflow_scenario.assignee_a.id,
                workflow_scenario.assignee_b.id,
            ],
            "instructions": "Điền đầy đủ trước hạn.",
            "due_at": due_at,
        },
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["task"]["title"] == "Lập kế hoạch quý IV"
    assert body["task"]["kind"] == "task"
    assert len(body["assignments"]) == 2
    assert all(a["draft_id"] is None for a in body["assignments"])

    with workflow_sessions() as db:
        assignments = list(
            db.scalars(
                select(TaskAssignment).where(
                    TaskAssignment.task_id == body["task"]["id"]
                )
            )
        )
        assert len(assignments) == 2
        assert len({a.draft_id for a in assignments}) == 2
        events = list(
            db.scalars(
                select(ActivityEvent).where(ActivityEvent.task_id == body["task"]["id"])
            )
        )
        event_types = sorted(e.event_type for e in events)
        assert event_types == ["AssignmentCreated", "AssignmentCreated", "TaskAssigned"]

    # Rollback on invalid recipient (outsider is not a member of ws_superior)
    with workflow_sessions() as db:
        before_tasks = len(list(db.scalars(select(Task))))
        before_drafts = len(list(db.scalars(select(DocumentDraft))))

    bad_res = workflow_client.post(
        f"/api/workspaces/{workflow_scenario.ws_superior.id}/tasks",
        headers=auth_headers(workflow_scenario.assigner),
        json={
            "template_id": workflow_scenario.template.id,
            "title": "Rollback task",
            "assignee_ids": [
                workflow_scenario.assignee_a.id,
                workflow_scenario.outsider.id,
            ],
            "due_at": due_at,
        },
    )
    assert bad_res.status_code == 422
    assert bad_res.json()["detail"]["code"] == "INVALID_ASSIGNEE"

    with workflow_sessions() as db:
        assert len(list(db.scalars(select(Task)))) == before_tasks
        assert len(list(db.scalars(select(DocumentDraft)))) == before_drafts

    # Past deadline -> 422 INVALID_DEADLINE
    past_res = workflow_client.post(
        f"/api/workspaces/{workflow_scenario.ws_superior.id}/tasks",
        headers=auth_headers(workflow_scenario.assigner),
        json={
            "template_id": workflow_scenario.template.id,
            "title": "Past deadline",
            "assignee_ids": [workflow_scenario.assignee_a.id],
            "due_at": (datetime.now(UTC) - timedelta(days=1)).isoformat(),
        },
    )
    assert past_res.status_code == 422
    assert past_res.json()["detail"]["code"] == "INVALID_DEADLINE"


def test_uc_b02_admin_visibility_and_draft_isolation(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
) -> None:
    # Admin reads TaskDetail
    detail_res = workflow_client.get(
        f"/api/tasks/{workflow_scenario.root_task.id}",
        headers=auth_headers(workflow_scenario.admin),
    )
    assert detail_res.status_code == 200, detail_res.text
    caps = detail_res.json()["capabilities"]
    assert caps["can_cancel"] is True
    assert caps["can_view_progress"] is True
    assert caps["can_view_submissions"] is False
    assert caps["can_view_discussion"] is False
    assert caps["can_create_subtask"] is False
    assert caps["can_apply"] is False
    assert caps["can_comment"] is False

    # Admin gets nulled draft_id and latest_submission_id in /progress
    prog_res = workflow_client.get(
        f"/api/tasks/{workflow_scenario.root_task.id}/progress",
        headers=auth_headers(workflow_scenario.admin),
    )
    assert prog_res.status_code == 200, prog_res.text
    for item in prog_res.json()["assignments"]:
        assert item["draft_id"] is None
        assert item["latest_submission_id"] is None

    for path in (
        f"/api/tasks/{workflow_scenario.root_task.id}/comments",
        f"/api/assignments/{workflow_scenario.parent_assignment_a.id}/submissions",
    ):
        response = workflow_client.get(
            path, headers=auth_headers(workflow_scenario.admin)
        )
        assert response.status_code == 404

    # Admin & sibling assignee receive 404 on Assignee A's Draft
    for user in (
        workflow_scenario.admin,
        workflow_scenario.assignee_b,
        workflow_scenario.outsider,
    ):
        draft_res = workflow_client.get(
            f"/api/drafts/{workflow_scenario.parent_draft_a.id}",
            headers=auth_headers(user),
        )
        assert draft_res.status_code == 404


def test_uc_b02_access_requires_an_active_account_even_with_membership(
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    with workflow_sessions.begin() as db:
        user_id = scenario.assignee_a.id
        task_id = scenario.root_task.id
        assignment_id = scenario.parent_assignment_a.id
        assert get_task_access(db, user_id, task_id) is not None
        assert get_assignment_access(db, user_id, assignment_id) is not None

        for owner_id, draft_id in (
            (user_id, scenario.parent_draft_a.id),
            (scenario.assigner.id, scenario.assigner_personal_draft.id),
        ):
            assert resolve_accessible_draft(db, owner_id, draft_id) is not None
            user = db.get(User, owner_id)
            assert user is not None
            user.is_active = False
            db.flush()
            assert resolve_accessible_draft(db, owner_id, draft_id) is None

        assert get_task_access(db, user_id, task_id) is None
        assert get_assignment_access(db, user_id, assignment_id) is None


def test_uc_b06_apply_capability_requires_root_assigner_or_active_assignment(
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    with workflow_sessions.begin() as db:
        cases = (
            (scenario.assigner.id, scenario.root_task.id, True),
            (scenario.assignee_a.id, scenario.root_task.id, True),
            (scenario.assignee_a.id, scenario.subtask.id, False),
            (scenario.subtask_assignee.id, scenario.subtask.id, True),
        )
        for user_id, task_id, allowed in cases:
            access = get_task_access(db, user_id, task_id)
            assert access is not None and access.capabilities.can_apply is allowed

        assignment = db.get(TaskAssignment, scenario.subtask_assignment.id)
        assert assignment is not None
        assignment.status = "cancelled"
        db.flush()

        access = get_task_access(db, scenario.subtask_assignee.id, scenario.subtask.id)
        assert access is not None and not access.capabilities.can_apply


def test_uc_b02_subtask_draft_scoping_and_save_transitions(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    # GET subtask draft: shows only editable + readonly, hides field_hidden
    get_res = workflow_client.get(
        f"/api/drafts/{workflow_scenario.subtask_draft.id}",
        headers=auth_headers(workflow_scenario.subtask_assignee),
    )
    assert get_res.status_code == 200, get_res.text
    body = get_res.json()
    ctx = body["assignment_context"]
    assert ctx["task_id"] == workflow_scenario.subtask.id
    assert ctx["assignment_id"] == workflow_scenario.subtask_assignment.id
    assert (
        ctx["can_submit"] is False
    )  # subtask_assignment is already approved in fixture
    field_keys = [f["field_key"] for f in body["fields"]]
    assert workflow_scenario.field_readonly.field_key in field_keys
    assert workflow_scenario.field_editable.field_key in field_keys
    assert workflow_scenario.field_hidden.field_key not in field_keys
    # required_total counts only editable required fields (field_editable)
    assert body["required_total"] == 1
    assert body["required_complete"] == 1

    # PUT with readonly key -> 422 FIELD_OUT_OF_SCOPE
    bad_put = workflow_client.put(
        f"/api/drafts/{workflow_scenario.subtask_draft.id}",
        headers=auth_headers(workflow_scenario.subtask_assignee),
        json={
            "expected_version": body["draft"]["version"],
            "field_values": {
                workflow_scenario.field_readonly.field_key: "Tampered",
                workflow_scenario.field_editable.field_key: "5000000",
            },
        },
    )
    assert bad_put.status_code == 422
    assert bad_put.json()["detail"]["code"] == "FIELD_OUT_OF_SCOPE"

    # PUT with editable key only -> preserves frozen readonly value and updates required_complete
    good_put = workflow_client.put(
        f"/api/drafts/{workflow_scenario.subtask_draft.id}",
        headers=auth_headers(workflow_scenario.subtask_assignee),
        json={
            "expected_version": body["draft"]["version"],
            "field_values": {
                workflow_scenario.field_editable.field_key: "5000000",
            },
        },
    )
    assert good_put.status_code == 200, good_put.text
    saved = good_put.json()
    readonly_key = workflow_scenario.field_readonly.field_key
    assert saved["draft"]["field_values"][readonly_key] == "Chiến dịch MHX 2026"
    assert (
        saved["draft"]["field_values"][workflow_scenario.field_editable.field_key]
        == "5000000"
    )
    assert saved["required_complete"] == 1

    scenario = workflow_scenario
    version = scenario.draft_b.version
    for value, (initial_status, expected_status) in enumerate(
        (
            ("assigned", "in_progress"),
            ("revision_needed", "in_progress"),
            ("submitted", "submitted"),
            ("approved", "approved"),
        ),
        start=1,
    ):
        with workflow_sessions.begin() as db:
            assignment = db.get(TaskAssignment, scenario.assignment_b.id)
            assert assignment is not None
            assignment.status = initial_status

        response = workflow_client.put(
            f"/api/drafts/{scenario.draft_b.id}",
            headers=auth_headers(scenario.assignee_b),
            json={
                "expected_version": version,
                "field_values": {scenario.field_editable.field_key: str(value)},
            },
        )
        assert response.status_code == 200, response.text
        version += 1
        assert response.json()["draft"]["version"] == version
        with workflow_sessions() as db:
            assignment = db.get(TaskAssignment, scenario.assignment_b.id)
            assert assignment is not None
            assert assignment.status == expected_status


def test_uc_b02_subtask_final_export_ignores_hidden_required_fields(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
    tmp_path: Path,
) -> None:
    from app.core.config import get_settings
    from app.main import app

    settings_override = app.dependency_overrides.get(get_settings, get_settings)
    storage_dir = Path(settings_override().storage_local_dir)
    with workflow_sessions() as db:
        template, f_req_1, f_req_2, f_hidden_req = _seed_renderable_template(
            db, workflow_scenario.assigner, storage_dir
        )
        # Create a subtask with only f_req_1 editable and f_hidden_req omitted (and required!)
        f_hidden_req.is_required = True
        subtask = Task(
            workspace_id=workflow_scenario.ws_internal.id,
            assigner_id=workflow_scenario.assignee_a.id,
            template_id=template.id,
            parent_assignment_id=workflow_scenario.parent_assignment_a.id,
            title="Subtask export test",
            status="active",
        )
        db.add(subtask)
        db.flush()
        from app.core.models import TaskFieldScope

        db.add(
            TaskFieldScope(
                task_id=subtask.id,
                template_id=template.id,
                template_field_id=f_req_1.id,
                access_mode="editable",
            )
        )
        sub_draft = DocumentDraft(
            template_id=template.id,
            owner_id=workflow_scenario.subtask_assignee.id,
            title="Subtask export draft",
            is_personal=False,
            field_values={f_req_1.field_key: "Đoàn Trường"},
            version=1,
        )
        db.add(sub_draft)
        db.flush()
        db.add(
            TaskAssignment(
                task_id=subtask.id,
                assignee_id=workflow_scenario.subtask_assignee.id,
                draft_id=sub_draft.id,
                status="in_progress",
            )
        )
        db.commit()
        sub_draft_id = sub_draft.id

    # Final export in DOCX succeeds even though f_hidden_req is required & blank
    exp_res = workflow_client.post(
        f"/api/drafts/{sub_draft_id}/exports",
        headers=auth_headers(workflow_scenario.subtask_assignee),
        json={"expected_version": 1, "format": "docx", "purpose": "final_export"},
    )
    assert exp_res.status_code == 200, exp_res.text
    snap_id = exp_res.headers["X-Render-Snapshot-Id"]

    # Snapshot content download is allowed for assignee and 404 for admin/outsider
    dl_ok = workflow_client.get(
        f"/api/render-snapshots/{snap_id}/content",
        headers=auth_headers(workflow_scenario.subtask_assignee),
    )
    assert dl_ok.status_code == 200

    dl_denied = workflow_client.get(
        f"/api/render-snapshots/{snap_id}/content",
        headers=auth_headers(workflow_scenario.admin),
    )
    assert dl_denied.status_code == 404


def test_uc_b02_assignment_ids_follow_viewer_permissions(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    assignment_a_id = scenario.parent_assignment_a.id
    assignment_b_id = scenario.assignment_b.id
    submission_ids: dict[int, int] = {}
    with workflow_sessions.begin() as db:
        membership = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == scenario.ws_superior.id,
                WorkspaceMember.user_id == scenario.assignee_a.id,
            )
        )
        assert membership is not None
        membership.role = "admin"

        for assignment_id in (assignment_a_id, assignment_b_id):
            assignment = db.get(TaskAssignment, assignment_id)
            assert assignment is not None
            submission = Submission(
                public_code=f"SUB-TV2-{assignment.id}",
                task_id=scenario.root_task.id,
                assignment_id=assignment.id,
                submitted_by=assignment.assignee_id,
                template_id=scenario.template.id,
                source_draft_version=1,
            )
            db.add(submission)
            db.flush()
            assignment.latest_submission_id = submission.id
            assignment.status = "submitted"
            submission_ids[assignment_id] = submission.id

    for viewer, expected_ids in (
        (
            scenario.assigner,
            {
                assignment_a_id: (None, submission_ids[assignment_a_id]),
                assignment_b_id: (None, submission_ids[assignment_b_id]),
            },
        ),
        (
            scenario.admin,
            {assignment_a_id: (None, None), assignment_b_id: (None, None)},
        ),
        (
            scenario.assignee_a,
            {
                assignment_a_id: (
                    scenario.parent_draft_a.id,
                    submission_ids[assignment_a_id],
                ),
                assignment_b_id: (None, None),
            },
        ),
    ):
        response = workflow_client.get(
            f"/api/tasks/{scenario.root_task.id}/progress", headers=auth_headers(viewer)
        )
        assert response.status_code == 200, response.text
        assert {
            item["id"]: (item["draft_id"], item["latest_submission_id"])
            for item in response.json()["assignments"]
        } == expected_ids

    cancelled = workflow_client.post(
        f"/api/assignments/{assignment_a_id}/cancel",
        headers=auth_headers(scenario.assigner),
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["draft_id"] is None
    assert cancelled.json()["latest_submission_id"] == submission_ids[assignment_a_id]

    reassigned = workflow_client.post(
        f"/api/assignments/{assignment_b_id}/reassign",
        headers=auth_headers(scenario.assigner),
        json={"assignee_id": scenario.admin.id},
    )
    assert reassigned.status_code == 200, reassigned.text
    old = reassigned.json()["cancelled_assignment"]
    new = reassigned.json()["new_assignment"]
    assert old["draft_id"] is None
    assert old["latest_submission_id"] == submission_ids[assignment_b_id]
    assert new["draft_id"] is None
    assert new["latest_submission_id"] is None


def test_uc_b02_malformed_task_cursors_return_invalid_cursor(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
) -> None:
    scenario = workflow_scenario
    timestamp = scenario.root_task.created_at.isoformat()
    for path, viewer, valid, invalid_fields in (
        (
            "/api/me/assignments",
            scenario.assignee_a,
            {"updated_at": timestamp, "id": scenario.parent_assignment_a.id},
            ({"updated_at": "bad-date"}, {"id": True}),
        ),
        (
            f"/api/workspaces/{scenario.ws_superior.id}/tasks",
            scenario.assigner,
            {"created_at": timestamp, "due_at": None, "id": scenario.root_task.id},
            ({"created_at": "bad-date"}, {"due_at": "bad-date"}, {"id": True}),
        ),
    ):
        response = workflow_client.get(
            path, headers=auth_headers(viewer), params={"cursor": encode_cursor(valid)}
        )
        assert response.status_code == 200, response.text

        for invalid in invalid_fields:
            response = workflow_client.get(
                path,
                headers=auth_headers(viewer),
                params={"cursor": encode_cursor({**valid, **invalid})},
            )
            assert response.status_code == 422, (invalid, response.text)
            assert response.json()["detail"]["code"] == "INVALID_CURSOR"


def test_uc_b08_progress_cascade_cancel_and_reassign(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    # List workspace tasks & my assignments
    ws_tasks = workflow_client.get(
        f"/api/workspaces/{workflow_scenario.ws_superior.id}/tasks",
        headers=auth_headers(workflow_scenario.assigner),
    )
    assert ws_tasks.status_code == 200
    assert len(ws_tasks.json()["items"]) >= 1

    my_res = workflow_client.get(
        "/api/me/assignments",
        headers=auth_headers(workflow_scenario.assignee_a),
    )
    assert my_res.status_code == 200
    assert len(my_res.json()["items"]) >= 1

    # Reassign errors: approved -> 409 ASSIGNMENT_NOT_REASSIGNABLE
    reassign_approved = workflow_client.post(
        f"/api/assignments/{workflow_scenario.subtask_assignment.id}/reassign",
        headers=auth_headers(workflow_scenario.assignee_a),
        json={"assignee_id": workflow_scenario.assignee_a.id},
    )
    assert reassign_approved.status_code == 409
    assert reassign_approved.json()["detail"]["code"] == "ASSIGNMENT_NOT_REASSIGNABLE"

    # Reassign to existing assignee on same task -> 409 ASSIGNEE_ALREADY_ASSIGNED
    reassign_dup = workflow_client.post(
        f"/api/assignments/{workflow_scenario.parent_assignment_a.id}/reassign",
        headers=auth_headers(workflow_scenario.assigner),
        json={"assignee_id": workflow_scenario.assignee_b.id},
    )
    assert reassign_dup.status_code == 409
    assert reassign_dup.json()["detail"]["code"] == "ASSIGNEE_ALREADY_ASSIGNED"

    # Reassign on subtask with frozen readonly context
    with workflow_sessions() as db:
        new_member = User(
            firebase_uid="ws-subtask-user-2",
            email="subtask2@example.test",
            display_name="Thành viên mới",
        )
        db.add(new_member)
        db.flush()
        db.add(
            WorkspaceMember(
                workspace_id=workflow_scenario.ws_internal.id,
                user_id=new_member.id,
                role="member",
                can_assign=False,
            )
        )
        # Re-open subtask_assignment to in_progress to test reassign
        sa = db.scalar(
            select(TaskAssignment).where(
                TaskAssignment.id == workflow_scenario.subtask_assignment.id
            )
        )
        assert sa is not None
        sa.status = "in_progress"
        db.commit()
        new_member_id = new_member.id

    reassign_ok = workflow_client.post(
        f"/api/assignments/{workflow_scenario.subtask_assignment.id}/reassign",
        headers=auth_headers(workflow_scenario.assignee_a),
        json={"assignee_id": new_member_id},
    )
    assert reassign_ok.status_code == 200, reassign_ok.text
    new_a_id = reassign_ok.json()["new_assignment"]["id"]
    with workflow_sessions() as db:
        new_a = db.scalar(select(TaskAssignment).where(TaskAssignment.id == new_a_id))
        assert new_a is not None
        new_draft = db.scalar(
            select(DocumentDraft).where(DocumentDraft.id == new_a.draft_id)
        )
        assert new_draft is not None
        assert (
            new_draft.field_values.get(workflow_scenario.field_readonly.field_key)
            == "Chiến dịch MHX 2026"
        )
        assert workflow_scenario.field_editable.field_key not in new_draft.field_values

    # Cascading cancel on root_task cancels active child subtask too
    cancel_res = workflow_client.post(
        f"/api/tasks/{workflow_scenario.root_task.id}/cancel",
        headers=auth_headers(workflow_scenario.assigner),
        json={},
    )
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == "cancelled"
    with workflow_sessions() as db:
        sub = db.scalar(select(Task).where(Task.id == workflow_scenario.subtask.id))
        assert sub is not None
        assert sub.status == "cancelled"
        cancel_events = list(
            db.scalars(
                select(ActivityEvent).where(ActivityEvent.event_type == "TaskCancelled")
            )
        )
        assert len(cancel_events) >= 2


def test_uc_b01_b02_template_eligibility_progress_counts_and_render_authorization(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    due_at = (datetime.now(UTC) + timedelta(days=2)).isoformat()

    # Unpublished template -> 422 TEMPLATE_NOT_ELIGIBLE
    with workflow_sessions() as db:
        draft_template = DocumentTemplate(
            owner_id=workflow_scenario.assigner.id,
            slug="to-trinh-draft-only",
            version=1,
            name="Tờ trình chưa xuất bản",
            source_type="preset",
            preset_id=workflow_scenario.template.preset_id,
            document_type_key="to_trinh",
            status="draft",
        )
        db.add(draft_template)
        db.commit()
        draft_template_id = draft_template.id

    not_published = workflow_client.post(
        f"/api/workspaces/{workflow_scenario.ws_superior.id}/tasks",
        headers=auth_headers(workflow_scenario.assigner),
        json={
            "template_id": draft_template_id,
            "title": "Dùng mẫu chưa xuất bản",
            "assignee_ids": [workflow_scenario.assignee_a.id],
            "due_at": due_at,
        },
    )
    assert not_published.status_code == 422
    assert not_published.json()["detail"]["code"] == "TEMPLATE_NOT_ELIGIBLE"

    foreign_template = workflow_client.post(
        f"/api/workspaces/{workflow_scenario.ws_superior.id}/tasks",
        headers=auth_headers(workflow_scenario.admin),
        json={
            "template_id": workflow_scenario.template.id,
            "title": "Dùng mẫu của người khác",
            "assignee_ids": [workflow_scenario.assignee_a.id],
            "due_at": due_at,
        },
    )
    assert foreign_template.status_code == 422, foreign_template.text
    error = foreign_template.json()["detail"]
    assert error["code"] == "TEMPLATE_NOT_ELIGIBLE"
    assert error["field_errors"][0]["field"] == "template_id"

    # Duplicate recipients -> 422 INVALID_ASSIGNEE
    duplicate = workflow_client.post(
        f"/api/workspaces/{workflow_scenario.ws_superior.id}/tasks",
        headers=auth_headers(workflow_scenario.assigner),
        json={
            "template_id": workflow_scenario.template.id,
            "title": "Người nhận trùng",
            "assignee_ids": [
                workflow_scenario.assignee_a.id,
                workflow_scenario.assignee_a.id,
            ],
            "due_at": due_at,
        },
    )
    assert duplicate.status_code == 422
    assert duplicate.json()["detail"]["code"] == "INVALID_ASSIGNEE"

    # Progress exposes all six Assignment statuses and no overdue before the deadline
    progress_res = workflow_client.get(
        f"/api/tasks/{workflow_scenario.root_task.id}/progress",
        headers=auth_headers(workflow_scenario.assigner),
    )
    assert progress_res.status_code == 200, progress_res.text
    progress = progress_res.json()
    assert set(progress["counts_by_status"]) == {
        "assigned",
        "in_progress",
        "submitted",
        "approved",
        "revision_needed",
        "cancelled",
    }
    assert progress["counts_by_status"]["in_progress"] == 1
    assert progress["counts_by_status"]["assigned"] == 1
    assert sum(progress["counts_by_status"].values()) == len(progress["assignments"])
    assert progress["overdue_count"] == 0
    assert all(item["overdue"] is False for item in progress["assignments"])

    # Past deadline flags both non-terminal Assignments as overdue
    with workflow_sessions() as db:
        root = db.scalar(select(Task).where(Task.id == workflow_scenario.root_task.id))
        assert root is not None
        root.due_at = datetime.now(UTC) - timedelta(days=1)
        db.commit()

    overdue_res = workflow_client.get(
        f"/api/tasks/{workflow_scenario.root_task.id}/progress",
        headers=auth_headers(workflow_scenario.assigner),
    )
    assert overdue_res.status_code == 200, overdue_res.text
    overdue = overdue_res.json()
    assert overdue["overdue_count"] == 2
    assert all(item["overdue"] is True for item in overdue["assignments"])

    # Preview / export of another Assignee's Draft is a 404, not a render
    preview_denied = workflow_client.post(
        f"/api/drafts/{workflow_scenario.parent_draft_a.id}/renders/preview",
        headers=auth_headers(workflow_scenario.assignee_b),
        json={"expected_version": workflow_scenario.parent_draft_a.version},
    )
    assert preview_denied.status_code == 404

    export_denied = workflow_client.post(
        f"/api/drafts/{workflow_scenario.parent_draft_a.id}/exports",
        headers=auth_headers(workflow_scenario.assignee_b),
        json={
            "expected_version": workflow_scenario.parent_draft_a.version,
            "format": "docx",
            "purpose": "draft_export",
        },
    )
    assert export_denied.status_code == 404


def test_uc_b08_cancel_rejects_concurrently_approved_assignment(
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    """A status change committed after our first read must still block cancel (row lock re-read)."""
    from fastapi import HTTPException

    from app.modules.tasks.service import cancel_assignment

    with workflow_sessions() as stale_db:
        # First read of the Assignment inside this transaction (status: in_progress).
        from app.modules.tasks.access import get_assignment_access

        access = get_assignment_access(
            stale_db,
            workflow_scenario.assigner.id,
            workflow_scenario.parent_assignment_a.id,
        )
        assert access is not None
        assert access.assignment.status == "in_progress"

        # Another reviewer approves the Assignment and commits.
        with workflow_sessions() as reviewer_db:
            approved = reviewer_db.scalar(
                select(TaskAssignment).where(
                    TaskAssignment.id == workflow_scenario.parent_assignment_a.id
                )
            )
            assert approved is not None
            approved.status = "approved"
            reviewer_db.commit()

        with pytest.raises(HTTPException) as excinfo:
            cancel_assignment(
                stale_db,
                workflow_scenario.assigner.id,
                workflow_scenario.parent_assignment_a.id,
            )
        assert excinfo.value.status_code == 409
        cancel_detail = excinfo.value.detail
        assert isinstance(cancel_detail, dict)
        assert cancel_detail["code"] == "ASSIGNMENT_NOT_CANCELABLE"
        stale_db.rollback()

    with workflow_sessions() as verify_db:
        final = verify_db.scalar(
            select(TaskAssignment).where(
                TaskAssignment.id == workflow_scenario.parent_assignment_a.id
            )
        )
        assert final is not None
        assert final.status == "approved"
