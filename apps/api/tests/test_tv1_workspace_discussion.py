from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from threading import Event, get_ident

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import event, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.contracts.workspace_workflow import FieldAccessItem, TaskCapabilities
from app.core.models import (
    ActivityEvent,
    DocumentDraft,
    Submission,
    Task,
    TaskAssignment,
    TaskComment,
    TaskFieldScope,
    TemplateField,
    User,
    Workspace,
    WorkspaceMember,
)
from app.modules.tasks import comments_service
from app.modules.tasks.access import TaskAccess
from app.modules.tasks.scope import TaskFieldScopeSet
from app.modules.workspaces.policy import require_can_assign
from tests.fixtures.workspace_workflow import (
    WorkflowScenario,
    auth_headers,
    workflow_client,
    workflow_scenario,
    workflow_sessions,
)

__all__ = ["workflow_client", "workflow_scenario", "workflow_sessions"]


def test_uc_b01_create_workspace_and_page_authorized_memberships(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
) -> None:
    actor = auth_headers(workflow_scenario.outsider)
    first = workflow_client.post("/api/workspaces", headers=actor, json={"name": "Đội Cộng Tác"})
    second = workflow_client.post("/api/workspaces", headers=actor, json={"name": "Đội Cộng Tác"})
    assert first.status_code == second.status_code == 201
    workspace = first.json()
    assert workspace["slug"] == "doi-cong-tac"
    assert second.json()["slug"] != workspace["slug"]
    assert workspace["membership"] == {"role": "admin", "can_assign": True}
    assert workspace["capabilities"] == {"can_manage_members": True, "can_assign": True}
    path = f"/api/workspaces/{workspace['id']}"
    assert workflow_client.get(path, headers=actor).json() == workspace
    assert (
        workflow_client.get(path, headers=auth_headers(workflow_scenario.admin)).status_code == 404
    )
    result = workflow_client.get("/api/workspaces", headers=actor, params={"limit": 1}).json()
    assert result["items"] == [workspace]
    page2 = workflow_client.get(
        "/api/workspaces",
        headers=actor,
        params={"limit": 1, "cursor": result["next_cursor"]},
    ).json()
    assert page2 == {"items": [second.json()], "next_cursor": None}


def test_uc_b01_invalid_workspace_name_reports_the_field(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
) -> None:
    response = workflow_client.post(
        "/api/workspaces",
        headers=auth_headers(workflow_scenario.outsider),
        json={"name": " \t "},
    )
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "INVALID_WORKSPACE_NAME"
    assert detail["field_errors"] == [
        {"field": "name", "code": detail["code"], "message": detail["message"]},
    ]


def test_uc_b01_admin_assignment_capability_comes_from_the_role(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    workspace_id = scenario.ws_superior.id
    actor = auth_headers(scenario.admin)
    path = f"/api/workspaces/{workspace_id}"
    changed = workflow_client.patch(
        f"{path}/members/{scenario.admin.id}",
        headers=actor,
        json={"can_assign": False},
    )
    assert changed.status_code == 200
    assert changed.json()["role"] == "admin" and changed.json()["can_assign"] is False
    workspace = workflow_client.get(path, headers=actor).json()
    assert workspace["membership"]["can_assign"] is False
    assert workspace["capabilities"]["can_assign"] is True
    with workflow_sessions() as db:
        assert require_can_assign(db, scenario.admin.id, workspace_id).role == "admin"


def test_uc_b01_can_assign_checks_the_target_workspace(
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    with workflow_sessions() as db:
        assert require_can_assign(db, scenario.assigner.id, scenario.ws_superior.id).can_assign
        assert (
            require_can_assign(db, scenario.assignee_a.id, scenario.ws_internal.id).role == "admin"
        )
        with pytest.raises(HTTPException) as forbidden:
            require_can_assign(db, scenario.assignee_a.id, scenario.ws_superior.id)
        assert forbidden.value.status_code == 403
        with pytest.raises(HTTPException) as outside:
            require_can_assign(db, scenario.assigner.id, scenario.ws_internal.id)
        assert outside.value.status_code == 404


def test_uc_b01_manage_members_permissions_and_revoke_workspace_access(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    workspace = f"/api/workspaces/{scenario.ws_superior.id}"
    members = f"{workspace}/members"
    target = f"{members}/{scenario.outsider.id}"
    admin = auth_headers(scenario.admin)
    assigner = auth_headers(scenario.assigner)
    outsider = auth_headers(scenario.outsider)
    payload = {"email": scenario.outsider.email}

    assert workflow_client.get(members, headers=assigner).status_code == 200
    assert workflow_client.get(members, headers=outsider).status_code == 404
    assert workflow_client.post(members, headers=assigner, json=payload).status_code == 403
    assert workflow_client.post(members, headers=outsider, json=payload).status_code == 404
    assert (
        workflow_client.patch(target, headers=assigner, json={"can_assign": True}).status_code
        == 403
    )
    assert workflow_client.delete(target, headers=assigner).status_code == 403

    for email in ("not-an-email", "unknown@example.test"):
        response = workflow_client.post(members, headers=admin, json={"email": email})
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "MEMBER_NOT_ELIGIBLE"
    with workflow_sessions.begin() as db:
        db.execute(update(User).where(User.id == scenario.outsider.id).values(is_active=False))
    inactive = workflow_client.post(members, headers=admin, json=payload)
    assert inactive.status_code == 422
    assert inactive.json()["detail"]["code"] == "MEMBER_NOT_ELIGIBLE"
    with workflow_sessions.begin() as db:
        db.execute(update(User).where(User.id == scenario.outsider.id).values(is_active=True))

    added = workflow_client.post(members, headers=admin, json=payload)
    assert added.status_code == 201
    assert added.json() == {
        "user_id": scenario.outsider.id,
        "display_name": scenario.outsider.display_name,
        "role": "member",
        "can_assign": False,
        "is_active": True,
    }
    duplicate = workflow_client.post(members, headers=admin, json=payload)
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"]["code"] == "MEMBER_ALREADY_EXISTS"
    assert workflow_client.get(workspace, headers=outsider).json()["capabilities"] == {
        "can_manage_members": False,
        "can_assign": False,
    }
    updated = workflow_client.patch(target, headers=admin, json={"can_assign": True})
    assert updated.status_code == 200 and updated.json()["can_assign"] is True
    assert workflow_client.get(workspace, headers=outsider).json()["capabilities"]["can_assign"]
    last_admin = workflow_client.delete(f"{members}/{scenario.admin.id}", headers=admin)
    assert last_admin.status_code == 409
    assert last_admin.json()["detail"]["code"] == "LAST_WORKSPACE_ADMIN"

    removed = workflow_client.delete(target, headers=admin)
    assert removed.status_code == 204 and removed.content == b""
    assert workflow_client.get(workspace, headers=outsider).status_code == 404
    assert workflow_client.get(members, headers=outsider).status_code == 404


def test_uc_b01_member_cursor_is_bound_to_workspace_actor_and_active_filter(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    with workflow_sessions.begin() as db:
        db.execute(update(User).where(User.id == scenario.assignee_b.id).values(is_active=False))
    members = f"/api/workspaces/{scenario.ws_superior.id}/members"
    admin = auth_headers(scenario.admin)
    page = workflow_client.get(members, headers=admin, params={"active": True, "limit": 1}).json()
    cursor = page["next_cursor"]
    next_page = workflow_client.get(
        members, headers=admin, params={"active": True, "cursor": cursor}
    )
    assert next_page.status_code == 200
    assert all(row["is_active"] for row in next_page.json()["items"])
    assert workflow_client.get(members, headers=admin, params={"active": False}).json()[
        "items"
    ] == [
        {
            "user_id": scenario.assignee_b.id,
            "display_name": scenario.assignee_b.display_name,
            "role": "member",
            "can_assign": False,
            "is_active": False,
        },
    ]
    for headers, params in (
        (admin, {"cursor": cursor}),
        (auth_headers(scenario.assignee_a), {"active": True, "cursor": cursor}),
        (admin, {"active": True, "cursor": "broken"}),
    ):
        response = workflow_client.get(members, headers=headers, params=params)
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "INVALID_CURSOR"


def test_uc_b01_concurrent_admin_removal_preserves_an_admin(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    workspace_id = scenario.ws_superior.id
    with workflow_sessions.begin() as db:
        db.execute(
            update(WorkspaceMember)
            .where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == scenario.assigner.id,
            )
            .values(role="admin")
        )

    def remove(actor: User, target: User) -> int:
        response = workflow_client.delete(
            f"/api/workspaces/{workspace_id}/members/{target.id}",
            headers=auth_headers(actor),
        )
        return int(response.status_code)

    with ThreadPoolExecutor(max_workers=2) as workers:
        first = workers.submit(remove, scenario.admin, scenario.assigner)
        second = workers.submit(remove, scenario.assigner, scenario.admin)
        assert sorted([first.result(), second.result()]) == [204, 404]
    with workflow_sessions() as db:
        assert (
            len(
                db.scalars(
                    select(WorkspaceMember).where(
                        WorkspaceMember.workspace_id == workspace_id,
                        WorkspaceMember.role == "admin",
                    )
                ).all()
            )
            == 1
        )


def test_uc_b01_membership_write_rechecks_admin_role_after_workspace_lock(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    workspace_id = scenario.ws_superior.id
    waiting = Event()
    guard_thread = get_ident()

    def observe_lock(_conn: object, _cursor: object, statement: str, *_args: object) -> None:
        if get_ident() != guard_thread and "FOR UPDATE" in statement:
            waiting.set()

    with workflow_sessions() as db:
        engine = db.get_bind()
        event.listen(engine, "before_cursor_execute", observe_lock)
        try:
            with ThreadPoolExecutor(max_workers=1) as worker:
                with db.begin():
                    db.scalar(
                        select(Workspace.id).where(Workspace.id == workspace_id).with_for_update()
                    )
                    # Publish the role changes while the API request waits for this lock.
                    db.execute(
                        update(WorkspaceMember)
                        .where(
                            WorkspaceMember.workspace_id == workspace_id,
                            WorkspaceMember.user_id == scenario.assigner.id,
                        )
                        .values(role="admin")
                    )
                    db.execute(
                        update(WorkspaceMember)
                        .where(
                            WorkspaceMember.workspace_id == workspace_id,
                            WorkspaceMember.user_id == scenario.admin.id,
                        )
                        .values(role="member")
                    )
                    pending = worker.submit(
                        workflow_client.patch,
                        f"/api/workspaces/{workspace_id}/members/{scenario.assignee_b.id}",
                        headers=auth_headers(scenario.admin),
                        json={"can_assign": True},
                    )
                    assert waiting.wait(timeout=10)
                response = pending.result(timeout=10)
        finally:
            event.remove(engine, "before_cursor_execute", observe_lock)
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "WORKSPACE_ADMIN_REQUIRED"
    with workflow_sessions() as db:
        target = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == scenario.assignee_b.id,
            )
        )
        assert target is not None and not target.can_assign


@pytest.fixture
def task_collaborators(monkeypatch: pytest.MonkeyPatch) -> None:
    """Use the handoff interfaces until the TV2 and TV4 implementations are merged."""

    def task_access(db: Session, user_id: int, task_id: int) -> TaskAccess | None:
        task = db.get(Task, task_id)
        if task is None:
            return None
        member = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == task.workspace_id,
                WorkspaceMember.user_id == user_id,
            )
        )
        if member is None:
            return None
        own = db.scalar(
            select(TaskAssignment).where(
                TaskAssignment.task_id == task.id,
                TaskAssignment.assignee_id == user_id,
            )
        )
        assigner = task.assigner_id == user_id
        admin = member.role == "admin"
        if not (assigner or admin or own is not None):
            return None
        participant = assigner or own is not None
        return TaskAccess(
            task,
            member,
            assigner,
            admin,
            own,
            TaskCapabilities(
                can_cancel=assigner or admin,
                can_view_progress=assigner or admin,
                can_view_submissions=participant,
                can_create_subtask=own is not None,
                can_apply=participant,
                can_view_discussion=participant,
                can_comment=participant and task.status == "active",
            ),
        )

    def task_scope(db: Session, task_id: int, template_id: int) -> TaskFieldScopeSet:
        rows = db.execute(
            select(TaskFieldScope, TemplateField)
            .join(
                TemplateField,
                TemplateField.id == TaskFieldScope.template_field_id,
            )
            .where(TaskFieldScope.task_id == task_id, TemplateField.template_id == template_id)
        )
        items = tuple(
            FieldAccessItem(
                template_field_id=field.id,
                field_key=field.field_key,
                access_mode="editable" if scope.access_mode == "editable" else "readonly",
            )
            for scope, field in rows
        )
        return TaskFieldScopeSet(
            True,
            frozenset(item.template_field_id for item in items if item.access_mode == "editable"),
            frozenset(item.field_key for item in items if item.access_mode == "editable"),
            frozenset(item.template_field_id for item in items if item.access_mode == "readonly"),
            frozenset(item.field_key for item in items if item.access_mode == "readonly"),
            items,
        )

    monkeypatch.setattr(comments_service, "get_task_access", task_access)
    monkeypatch.setattr(comments_service, "resolve_task_field_scope", task_scope)


@pytest.mark.usefixtures("task_collaborators")
def test_uc_b07_removing_member_revokes_discussion_but_preserves_task_history(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    member_id = scenario.subtask_assignee.id
    actor = auth_headers(scenario.subtask_assignee)
    path = f"/api/tasks/{scenario.subtask.id}/comments"
    private = {"assignment_id": scenario.subtask_assignment.id}
    assert workflow_client.get(path, headers=actor, params=private).status_code == 200
    assert (
        workflow_client.post(
            path,
            headers=actor,
            json={**private, "body": "Cần làm rõ yêu cầu."},
        ).status_code
        == 201
    )

    removed = workflow_client.delete(
        f"/api/workspaces/{scenario.ws_internal.id}/members/{member_id}",
        headers=auth_headers(scenario.assignee_a),
    )
    assert removed.status_code == 204 and not removed.content
    for channel in ({}, private):
        assert workflow_client.get(path, headers=actor, params=channel).status_code == 404
        assert (
            workflow_client.post(
                path,
                headers=actor,
                json={**channel, "body": "Thử đăng sau khi bị gỡ."},
            ).status_code
            == 404
        )

    with workflow_sessions() as db:
        user = db.get(User, member_id)
        task = db.get(Task, scenario.subtask.id)
        assignment = db.get(TaskAssignment, scenario.subtask_assignment.id)
        draft = db.get(DocumentDraft, scenario.subtask_draft.id)
        submission = db.get(Submission, scenario.sub_approved.id)
        assert user is not None and user.is_active
        assert task is not None and task.status == scenario.subtask.status
        assert assignment is not None and assignment.assignee_id == member_id
        assert draft is not None and draft.owner_id == member_id
        assert submission is not None and submission.assignment_id == assignment.id
        assert submission.field_values_snapshot == scenario.sub_approved.field_values_snapshot


@pytest.mark.usefixtures("task_collaborators")
def test_uc_b07_channel_history_isolation_unicode_and_events(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    task_id = scenario.root_task.id
    path = f"/api/tasks/{task_id}/comments"
    options = f"/api/tasks/{task_id}/mention-options"
    assigner, a, b = map(
        auth_headers, (scenario.assigner, scenario.assignee_a, scenario.assignee_b)
    )
    field = scenario.field_editable
    assignment_id = scenario.assignment_b.id
    shared = workflow_client.post(
        path,
        headers=assigner,
        json={
            "body": "😀 Hỏi @Kinh phí",
            "mentions": [{"offset": 6, "length": 9, "type": "field", "id": field.id}],
        },
    )
    assert shared.status_code == 201
    assert shared.json()["mentions"][0] == {
        "offset": 6,
        "length": 9,
        "type": "field",
        "id": field.id,
        "field_key": field.field_key,
        "label": field.label,
        "public_code": None,
    }
    ordinary = workflow_client.post(path, headers=a, json={"body": "Nhắc @văn bản thường"})
    assert ordinary.status_code == 201 and ordinary.json()["mentions"] == []
    private = workflow_client.post(
        path, headers=b, json={"body": "Riêng", "assignment_id": assignment_id}
    )
    assert private.status_code == 201 and private.json()["assignment_id"] == assignment_id

    # Identical timestamps exercise the stable ID tie-breaker and channel-bound cursor.
    with workflow_sessions.begin() as db:
        db.execute(update(TaskComment).values(created_at=datetime(2026, 12, 4, tzinfo=UTC)))
        events = db.scalars(
            select(ActivityEvent)
            .where(
                ActivityEvent.event_type == "TaskCommentCreated",
            )
            .order_by(ActivityEvent.id)
        ).all()
        assert [event.payload for event in events] == [
            {"comment_id": shared.json()["id"], "assignment_id": None},
            {"comment_id": ordinary.json()["id"], "assignment_id": None},
            {"comment_id": private.json()["id"], "assignment_id": assignment_id},
        ]

    assert (
        workflow_client.get(path, headers=a).json() == workflow_client.get(path, headers=b).json()
    )
    page = workflow_client.get(path, headers=assigner, params={"limit": 1}).json()
    assert [item["id"] for item in page["items"]] == [shared.json()["id"]]
    cursor = page["next_cursor"]
    next_page = workflow_client.get(path, headers=assigner, params={"limit": 1, "cursor": cursor})
    assert next_page.status_code == 200
    assert next_page.json()["items"][0]["id"] == ordinary.json()["id"]

    channel = {"assignment_id": assignment_id}
    for headers in (assigner, b):
        history = workflow_client.get(path, headers=headers, params=channel).json()["items"]
        assert [item["body"] for item in history] == ["Riêng"]
    assert (
        workflow_client.get(
            path, headers=assigner, params={**channel, "cursor": cursor}
        ).status_code
        == 422
    )
    for headers in (a, auth_headers(scenario.admin), auth_headers(scenario.outsider)):
        assert workflow_client.get(path, headers=headers, params=channel).status_code == 404
        assert (
            workflow_client.get(
                options, headers=headers, params={**channel, "type": "field"}
            ).status_code
            == 404
        )
        assert (
            workflow_client.post(
                path, headers=headers, json={**channel, "body": "test"}
            ).status_code
            == 404
        )
    for person in (scenario.admin, scenario.outsider):
        assert workflow_client.get(path, headers=auth_headers(person)).status_code == 404


@pytest.mark.usefixtures("task_collaborators")
def test_uc_b07_scoped_fields_private_submissions_and_read_only_cancellation(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    task = scenario.subtask
    comments = f"/api/tasks/{task.id}/comments"
    options = f"/api/tasks/{task.id}/mention-options"
    actor = auth_headers(scenario.subtask_assignee)
    private = {"assignment_id": scenario.subtask_assignment.id}
    result = workflow_client.get(options, headers=actor, params={"type": "field"}).json()
    assert {item["id"] for item in result["items"]} == {
        scenario.field_readonly.id,
        scenario.field_editable.id,
    }
    search = workflow_client.get(
        options,
        headers=actor,
        params={
            "type": "field",
            "q": scenario.field_editable.label.lower(),
        },
    ).json()
    assert [item["id"] for item in search["items"]] == [scenario.field_editable.id]
    submissions = workflow_client.get(
        options, headers=actor, params={**private, "type": "submission"}
    )
    assert submissions.status_code == 200
    assert {item["id"] for item in submissions.json()["items"]} == {
        scenario.sub_approved.id,
        scenario.sub_revision_requested.id,
    }
    wrong_channel = {"assignment_id": scenario.parent_assignment_a.id}
    assert workflow_client.get(comments, headers=actor, params=wrong_channel).status_code == 404

    submission = {"offset": 0, "length": 4, "type": "submission", "id": scenario.sub_approved.id}
    hidden = {"offset": 0, "length": 4, "type": "field", "id": scenario.field_hidden.id}
    for payload in (
        {"body": "@abc", "mentions": [submission]},
        {"body": "@abc", "mentions": [hidden]},
        {"body": "@abc", "mentions": [{**hidden, "offset": -1}]},
        {"body": "😀a", "mentions": [{**hidden, "id": scenario.field_editable.id, "length": 3}]},
        {**private, "body": "@abc", "mentions": [submission, submission]},
    ):
        invalid = workflow_client.post(comments, headers=actor, json=payload)
        assert invalid.status_code == 422
        assert invalid.json()["detail"]["code"] == "INVALID_MENTION"
    missing_assignment = workflow_client.get(options, headers=actor, params={"type": "submission"})
    assert missing_assignment.status_code == 422
    blank = workflow_client.post(comments, headers=actor, json={"body": " "})
    assert blank.status_code == 422 and blank.json()["detail"]["code"] == "INVALID_COMMENT"
    accepted = workflow_client.post(
        comments,
        headers=actor,
        json={
            **private,
            "body": "@abc",
            "mentions": [submission],
        },
    )
    assert accepted.status_code == 201
    assert accepted.json()["mentions"][0]["public_code"] == scenario.sub_approved.public_code
    # The Subtask Assigner can read that Submission but cannot mention it in a different Task.
    unrelated = workflow_client.post(
        f"/api/tasks/{scenario.root_task.id}/comments",
        headers=auth_headers(scenario.assignee_a),
        json={
            "assignment_id": scenario.parent_assignment_a.id,
            "body": "@abc",
            "mentions": [submission],
        },
    )
    assert unrelated.status_code == 422
    assert unrelated.json()["detail"]["code"] == "INVALID_MENTION"
    with workflow_sessions.begin() as db:
        db.execute(update(Task).where(Task.id == task.id).values(status="cancelled"))
    denied = workflow_client.post(comments, headers=actor, json={**private, "body": "New"})
    assert denied.status_code == 403
    assert workflow_client.get(comments, headers=actor, params=private).json()["items"] == [
        accepted.json()
    ]


def test_uc_b07_mention_options_authorization_and_submission_search(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
) -> None:
    """Sibling assignee and non-participating admin get 404; q filters submissions by code."""
    scenario = workflow_scenario
    root_options = f"/api/tasks/{scenario.root_task.id}/mention-options"
    private_a = {"assignment_id": scenario.parent_assignment_a.id, "type": "field"}

    # Sibling assignee cannot read another assignment's private mention options.
    assert (
        workflow_client.get(
            root_options, headers=auth_headers(scenario.assignee_b), params=private_a
        ).status_code
        == 404
    )
    # Non-participating workspace admin cannot read task mention options.
    assert (
        workflow_client.get(
            root_options, headers=auth_headers(scenario.admin), params={"type": "field"}
        ).status_code
        == 404
    )

    sub_options = f"/api/tasks/{scenario.subtask.id}/mention-options"
    sub_private = {
        "assignment_id": scenario.subtask_assignment.id,
        "type": "submission",
        "q": scenario.sub_approved.public_code,
    }
    matched = workflow_client.get(
        sub_options, headers=auth_headers(scenario.subtask_assignee), params=sub_private
    )
    assert matched.status_code == 200
    assert [item["id"] for item in matched.json()["items"]] == [scenario.sub_approved.id]

    empty = workflow_client.get(
        sub_options,
        headers=auth_headers(scenario.subtask_assignee),
        params={**sub_private, "q": "NO-SUCH-SUBMISSION"},
    )
    assert empty.status_code == 200
    assert empty.json()["items"] == []
