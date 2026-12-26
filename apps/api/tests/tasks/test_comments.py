from __future__ import annotations

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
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
    WorkspaceMember,
)
from app.modules.tasks import comments_service
from app.modules.tasks.access import TaskAccess
from app.modules.tasks.scope import TaskFieldScopeSet
from tests.fixtures.workspace_workflow import (
    WorkflowScenario,
    auth_headers,
    workflow_client,
    workflow_scenario,
    workflow_sessions,
)

__all__ = ["workflow_client", "workflow_scenario", "workflow_sessions"]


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

