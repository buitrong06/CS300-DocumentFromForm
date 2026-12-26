"""In-app Inbox tests: GET /api/me/notifications (Owner: TV5, DEC-026)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.db import Base
from app.core.models import ActivityEvent, User, WorkspaceMember
from app.modules.notifications.events import (
    emit_assignment_cancelled,
    emit_assignment_created,
    emit_submission_created,
    emit_submission_reviewed,
    emit_task_assigned,
    emit_task_cancelled,
    emit_task_comment_created,
)
from tests.fixtures.workspace_workflow import (
    WorkflowScenario,
    auth_headers,
    workflow_client,
    workflow_scenario,
    workflow_sessions,
)

__all__ = ["workflow_client", "workflow_scenario", "workflow_sessions"]

Sessions = sessionmaker[Session]


def emit(sessions: Sessions, fn: Callable[..., ActivityEvent], **kwargs: Any) -> int:
    with sessions.begin() as db:
        event = fn(db, **kwargs)
        db.flush()
        return event.id


def feed(client: TestClient, user: User, **params: Any) -> Response:
    response: Response = client.get(
        "/api/me/notifications", headers=auth_headers(user), params=params
    )
    return response


def items(client: TestClient, user: User, **params: Any) -> list[dict[str, Any]]:
    response = feed(client, user, **params)
    assert response.status_code == 200, response.text
    return list(response.json()["items"])


def event_types(client: TestClient, user: User) -> list[str]:
    return [item["event_type"] for item in items(client, user)]


def seed_all_event_types(sessions: Sessions, s: WorkflowScenario) -> dict[str, int]:
    """One business change of each of the 7 types on the Root Task (WS A)."""
    root = {"workspace_id": s.ws_superior.id, "task_id": s.root_task.id}
    ids = {
        "TaskAssigned": emit(
            sessions,
            emit_task_assigned,
            actor_id=s.assigner.id,
            workspace_id=s.ws_superior.id,
            task_id=s.root_task.id,
            template_id=s.template.id,
            kind="task",
        ),
        "AssignmentCreated": emit(
            sessions,
            emit_assignment_created,
            actor_id=s.assigner.id,
            **root,
            assignment_id=s.parent_assignment_a.id,
            assignee_id=s.assignee_a.id,
        ),
        "SubmissionCreated": emit(
            sessions,
            emit_submission_created,
            actor_id=s.assignee_a.id,
            **root,
            assignment_id=s.parent_assignment_a.id,
            submission_id=s.sub_approved.id,
            public_code="SUB-2026-0002",
            assigner_id=s.assigner.id,
        ),
        "SubmissionApproved": emit(
            sessions,
            emit_submission_reviewed,
            actor_id=s.assigner.id,
            **root,
            assignment_id=s.parent_assignment_a.id,
            submission_id=s.sub_approved.id,
            public_code="SUB-2026-0002",
            assignee_id=s.assignee_a.id,
            review_id=1,
            decision="approved",
        ),
        "RevisionRequested": emit(
            sessions,
            emit_submission_reviewed,
            actor_id=s.assigner.id,
            **root,
            assignment_id=s.parent_assignment_a.id,
            submission_id=s.sub_revision_requested.id,
            public_code="SUB-2026-0001",
            assignee_id=s.assignee_a.id,
            review_id=2,
            decision="revision_requested",
        ),
        "SharedComment": emit(
            sessions,
            emit_task_comment_created,
            actor_id=s.assigner.id,
            **root,
            comment_id=1,
            assignment_id=None,
        ),
        "PrivateCommentToA": emit(
            sessions,
            emit_task_comment_created,
            actor_id=s.assigner.id,
            **root,
            comment_id=2,
            assignment_id=s.parent_assignment_a.id,
        ),
        "PrivateCommentFromB": emit(
            sessions,
            emit_task_comment_created,
            actor_id=s.assignee_b.id,
            **root,
            comment_id=3,
            assignment_id=s.assignment_b.id,
        ),
        "AssignmentCancelled": emit(
            sessions,
            emit_assignment_cancelled,
            actor_id=s.assigner.id,
            **root,
            assignment_id=s.assignment_b.id,
            assignee_id=s.assignee_b.id,
        ),
        "TaskCancelled": emit(
            sessions,
            emit_task_cancelled,
            actor_id=s.admin.id,
            **root,
            affected_assignee_ids=[s.assignee_a.id, s.assignee_b.id],
        ),
    }
    return ids


# --------------------------------------------------------------------------- persona isolation


def test_each_persona_sees_only_events_addressed_to_them(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    ids = seed_all_event_types(workflow_sessions, s)

    def seen(user: User) -> set[int]:
        return {item["id"] for item in items(workflow_client, user)}

    # TaskAssigned is audit-only and appears for nobody.
    everyone = (s.admin, s.assigner, s.assignee_a, s.assignee_b, s.subtask_assignee, s.outsider)
    assert all(ids["TaskAssigned"] not in seen(user) for user in everyone)

    assert seen(s.assignee_a) == {
        ids["AssignmentCreated"],  # actor is the Assigner
        ids["SubmissionApproved"],
        ids["RevisionRequested"],
        ids["SharedComment"],
        ids["PrivateCommentToA"],
        ids["TaskCancelled"],
    }
    assert seen(s.assignee_b) == {
        ids["SharedComment"],
        ids["AssignmentCancelled"],
        ids["TaskCancelled"],
    }
    # The Assigner sees the Submission, the shared reply and B's private message to them;
    # never their own actions (AssignmentCreated, reviews, own comments, cancellations).
    assert seen(s.assigner) == {ids["SubmissionCreated"], ids["PrivateCommentFromB"]}
    # A non-participating Workspace admin gets nothing: they cancelled the Task themselves
    # and are neither Assigner nor Assignee, so Submission/Comment events never reach them.
    assert seen(s.admin) == set()
    assert seen(s.subtask_assignee) == set()
    assert seen(s.outsider) == set()


def test_private_channel_comments_never_reach_sibling_assignees_or_admins(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    emit(
        workflow_sessions,
        emit_task_comment_created,
        actor_id=s.assigner.id,
        workspace_id=s.ws_superior.id,
        task_id=s.root_task.id,
        comment_id=10,
        assignment_id=s.assignment_b.id,
    )

    assert [i["event_type"] for i in items(workflow_client, s.assignee_b)] == ["TaskCommentCreated"]
    # Assignee A is on the same Task but is a sibling: the private message is invisible.
    assert items(workflow_client, s.assignee_a) == []
    assert items(workflow_client, s.admin) == []
    assert items(workflow_client, s.assigner) == []  # actor


def test_private_reply_goes_only_to_the_assigner(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    emit(
        workflow_sessions,
        emit_task_comment_created,
        actor_id=s.assignee_b.id,
        workspace_id=s.ws_superior.id,
        task_id=s.root_task.id,
        comment_id=11,
        assignment_id=s.assignment_b.id,
    )

    assert event_types(workflow_client, s.assigner) == ["TaskCommentCreated"]
    assert items(workflow_client, s.assignee_a) == []
    assert items(workflow_client, s.admin) == []


def test_submission_events_are_not_sent_to_non_participating_admins(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    emit(
        workflow_sessions,
        emit_submission_created,
        actor_id=s.assignee_b.id,
        workspace_id=s.ws_superior.id,
        task_id=s.root_task.id,
        assignment_id=s.assignment_b.id,
        submission_id=s.sub_approved.id,
        public_code="SUB-X",
        assigner_id=s.assigner.id,
    )
    emit(
        workflow_sessions,
        emit_submission_reviewed,
        actor_id=s.assigner.id,
        workspace_id=s.ws_superior.id,
        task_id=s.root_task.id,
        assignment_id=s.assignment_b.id,
        submission_id=s.sub_approved.id,
        public_code="SUB-X",
        assignee_id=s.assignee_b.id,
        review_id=1,
        decision="approved",
    )

    assert event_types(workflow_client, s.assigner) == ["SubmissionCreated"]
    assert event_types(workflow_client, s.assignee_b) == ["SubmissionApproved"]
    for user in (s.admin, s.assignee_a, s.subtask_assignee, s.outsider):
        assert items(workflow_client, user) == []


def test_self_actions_are_excluded(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    # The Assigner also assigns themselves: actor == recipient, so no notification.
    emit(
        workflow_sessions,
        emit_assignment_created,
        actor_id=s.assignee_a.id,
        workspace_id=s.ws_superior.id,
        task_id=s.root_task.id,
        assignment_id=s.parent_assignment_a.id,
        assignee_id=s.assignee_a.id,
    )
    emit(
        workflow_sessions,
        emit_task_cancelled,
        actor_id=s.assignee_a.id,
        workspace_id=s.ws_superior.id,
        task_id=s.root_task.id,
        affected_assignee_ids=[s.assignee_a.id],
    )

    assert items(workflow_client, s.assignee_a) == []


# --------------------------------------------------------------------------- payload / hrefs


def test_notification_shape_and_deep_links(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    ids = seed_all_event_types(workflow_sessions, s)
    task = s.root_task.id

    by_type: dict[str, dict[str, Any]] = {}
    for item in items(workflow_client, s.assignee_a):
        by_type.setdefault(item["event_type"], item)

    assert by_type["AssignmentCreated"]["href"] == f"/app/tasks/{task}"
    assert by_type["TaskCancelled"]["href"] == f"/app/tasks/{task}"
    assert by_type["SubmissionApproved"]["href"] == (
        f"/app/tasks/{task}/submissions/{s.sub_approved.id}"
    )
    assert by_type["SubmissionApproved"]["submission_id"] == s.sub_approved.id
    assert by_type["RevisionRequested"]["href"] == (
        f"/app/tasks/{task}/submissions/{s.sub_revision_requested.id}"
    )
    comments = [
        i for i in items(workflow_client, s.assignee_a) if i["event_type"] == "TaskCommentCreated"
    ]
    assert {c["href"] for c in comments} == {
        f"/app/tasks/{task}?tab=discussion",
        f"/app/tasks/{task}?tab=discussion&assignmentId={s.parent_assignment_a.id}",
    }
    for item in by_type.values():
        assert set(item) == {
            "id",
            "event_type",
            "task_id",
            "submission_id",
            "title",
            "occurred_at",
            "href",
        }
        assert item["task_id"] == task
        assert item["title"].strip()
    assert items(workflow_client, s.assigner)[0]["href"].startswith(f"/app/tasks/{task}")
    assert ids["SubmissionCreated"] in {i["id"] for i in items(workflow_client, s.assigner)}


def test_subtask_assignee_gets_the_subtask_notification_without_parent_task_details(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    emit(
        workflow_sessions,
        emit_assignment_created,
        actor_id=s.assignee_a.id,
        workspace_id=s.ws_internal.id,
        task_id=s.subtask.id,
        assignment_id=s.subtask_assignment.id,
        assignee_id=s.subtask_assignee.id,
    )

    [item] = items(workflow_client, s.subtask_assignee)
    assert item["task_id"] == s.subtask.id
    assert item["href"] == f"/app/tasks/{s.subtask.id}"
    assert s.subtask.title in item["title"]
    assert s.root_task.title not in item["title"]
    assert str(s.root_task.id) not in item["href"]


# --------------------------------------------------------------------------- membership


def test_removed_member_immediately_loses_the_workspace_history(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    seed_all_event_types(workflow_sessions, s)
    emit(
        workflow_sessions,
        emit_assignment_created,
        actor_id=s.assigner.id,
        workspace_id=s.ws_internal.id,
        task_id=s.subtask.id,
        assignment_id=s.subtask_assignment.id,
        assignee_id=s.assignee_a.id,  # synthetic: an event from the other Workspace
    )
    assert len(items(workflow_client, s.assignee_a)) == 7

    def remove(workspace_id: int) -> None:
        with workflow_sessions.begin() as db:
            member = db.scalars(
                select(WorkspaceMember).where(
                    WorkspaceMember.workspace_id == workspace_id,
                    WorkspaceMember.user_id == s.assignee_a.id,
                )
            ).one()
            db.delete(member)

    remove(s.ws_superior.id)
    # Only the other Workspace's item remains; all of Workspace A disappears at once.
    remaining = items(workflow_client, s.assignee_a)
    assert [item["task_id"] for item in remaining] == [s.subtask.id]

    remove(s.ws_internal.id)
    assert items(workflow_client, s.assignee_a) == []


def test_deactivated_user_is_refused(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    seed_all_event_types(workflow_sessions, s)
    with workflow_sessions.begin() as db:
        user = db.get(User, s.assignee_b.id)
        assert user is not None
        user.is_active = False

    # `CurrentUserId` already refuses deactivated accounts before the feed runs.
    response = feed(workflow_client, s.assignee_b)
    assert response.status_code == 403, response.text


# --------------------------------------------------------------------------- pagination


def test_cursor_pagination_is_deterministic_even_with_identical_timestamps(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    # One transaction => every row gets the same `occurred_at`; the id tie-breaker decides.
    created: list[int] = []
    with workflow_sessions.begin() as db:
        for _ in range(7):
            event = emit_assignment_created(
                db,
                actor_id=s.assigner.id,
                workspace_id=s.ws_superior.id,
                task_id=s.root_task.id,
                assignment_id=s.parent_assignment_a.id,
                assignee_id=s.assignee_a.id,
            )
            db.flush()
            created.append(event.id)

    pages: list[list[int]] = []
    cursor: str | None = None
    for _ in range(10):
        params: dict[str, Any] = {"limit": 3}
        if cursor:
            params["cursor"] = cursor
        response = feed(workflow_client, s.assignee_a, **params)
        assert response.status_code == 200, response.text
        body = response.json()
        pages.append([item["id"] for item in body["items"]])
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert [len(page) for page in pages] == [3, 3, 1]
    flattened = [event_id for page in pages for event_id in page]
    assert flattened == sorted(created, reverse=True)
    assert len(set(flattened)) == 7

    # Re-reading from the start yields the same order (stable, repeatable).
    again = [item["id"] for item in items(workflow_client, s.assignee_a, limit=100)]
    assert again == flattened


def test_new_events_do_not_shift_an_in_progress_cursor(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    for index in range(4):
        emit(
            workflow_sessions,
            emit_assignment_created,
            actor_id=s.assigner.id,
            workspace_id=s.ws_superior.id,
            task_id=s.root_task.id,
            assignment_id=s.parent_assignment_a.id + index,
            assignee_id=s.assignee_a.id,
        )
    first = feed(workflow_client, s.assignee_a, limit=2).json()
    emit(
        workflow_sessions,
        emit_assignment_created,
        actor_id=s.assigner.id,
        workspace_id=s.ws_superior.id,
        task_id=s.root_task.id,
        assignment_id=s.parent_assignment_a.id,
        assignee_id=s.assignee_a.id,
    )
    second = feed(workflow_client, s.assignee_a, limit=2, cursor=first["next_cursor"]).json()

    first_ids = {item["id"] for item in first["items"]}
    assert first["next_cursor"] is not None
    assert not first_ids & {item["id"] for item in second["items"]}
    assert len(second["items"]) == 2


@pytest.mark.parametrize(
    "cursor",
    [
        "not-base64!!",
        "e30",  # {}
        "W10",  # []
        "eyJvIjoiMjAyNi0wMS0wMVQwMDowMDowMCIsImkiOjF9",  # naive timestamp
        "eyJvIjoibm9wZSIsImkiOjF9",  # unparseable timestamp
        "eyJvIjoiMjAyNi0wMS0wMVQwMDowMDowMCswMDowMCIsImkiOiJ4In0",  # id not an int
    ],
)
def test_invalid_cursors_are_rejected(
    workflow_client: TestClient, workflow_scenario: WorkflowScenario, cursor: str
) -> None:
    response = feed(workflow_client, workflow_scenario.assignee_a, cursor=cursor)
    assert response.status_code == 422, response.text
    assert response.json()["detail"]["code"] == "INVALID_CURSOR"


@pytest.mark.parametrize("limit", [0, 101, -1])
def test_limit_is_bounded(
    workflow_client: TestClient, workflow_scenario: WorkflowScenario, limit: int
) -> None:
    assert feed(workflow_client, workflow_scenario.assignee_a, limit=limit).status_code == 422


def test_empty_feed_and_no_read_state(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: Sessions,
) -> None:
    s = workflow_scenario
    assert feed(workflow_client, s.outsider).json() == {"items": [], "next_cursor": None}

    seed_all_event_types(workflow_sessions, s)
    first = items(workflow_client, s.assignee_a)
    # Reading the feed has no side effects: no read/unread state exists in the MVP.
    assert items(workflow_client, s.assignee_a) == first
    assert not {"read", "is_read", "unread"} & set(first[0])
    assert not [name for name in Base.metadata.tables if "read" in name and "notification" in name]
