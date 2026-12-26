from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.contracts import (
    CommentMentionView,
    NotificationView,
    TaskCommentView,
    WorkspaceCapabilities,
    WorkspaceMembershipView,
    WorkspaceView,
)
from app.core.models import TaskComment
from app.modules.notifications.events import (
    emit_assignment_cancelled,
    emit_assignment_created,
    emit_submission_created,
    emit_submission_reviewed,
    emit_task_assigned,
    emit_task_cancelled,
    emit_task_comment_created,
)
from app.shared.errors import FieldError, raise_api_error
from app.shared.pagination import build_page, decode_cursor, encode_cursor
from tests.fixtures.workspace_workflow import (
    WorkflowScenario,
    auth_headers,
    workflow_client,
    workflow_scenario,
    workflow_sessions,
)

__all__ = ["workflow_client", "workflow_scenario", "workflow_sessions"]


def test_raise_api_error_emits_structured_detail() -> None:
    with pytest.raises(HTTPException) as exc_info:
        raise_api_error(
            422,
            "FIELD_OUT_OF_SCOPE",
            "Không được sửa trường chỉ đọc.",
            field_errors=[FieldError(field="ten_chuong_trinh", code="readonly", message="Chỉ đọc")],
        )

    exc = exc_info.value
    detail: Any = exc.detail
    assert exc.status_code == 422
    assert detail == {
        "code": "FIELD_OUT_OF_SCOPE",
        "message": "Không được sửa trường chỉ đọc.",
        "field_errors": [
            {"field": "ten_chuong_trinh", "code": "readonly", "message": "Chỉ đọc"}
        ],
    }


def test_cursor_roundtrip_and_invalid_cursor_rejected() -> None:
    encoded = encode_cursor({"sort": "2026-12-03T07:00:00Z", "id": 42})
    assert decode_cursor(encoded) == {"sort": "2026-12-03T07:00:00Z", "id": 42}

    page = build_page([10, 20, 30], limit=2, cursor_for=lambda item: {"id": item})
    assert page.items == [10, 20]
    assert page.next_cursor == encode_cursor({"id": 20})

    last_page = build_page([10, 20], limit=2, cursor_for=lambda item: {"id": item})
    assert last_page.next_cursor is None

    for bad_cursor in ("", "   ", "!!!not-base64!!!", encode_cursor({"id": 1})[:-3] + "___"):
        with pytest.raises(HTTPException) as exc_info:
            decode_cursor(bad_cursor)
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == "INVALID_CURSOR"  # type: ignore[index]


def test_frozen_group_b_contracts_validate() -> None:
    now = datetime.now(UTC)
    ws = WorkspaceView(
        id=1,
        slug="ban-to-chuc",
        name="Ban Tổ chức",
        created_at=now,
        membership=WorkspaceMembershipView(role="admin", can_assign=True),
        capabilities=WorkspaceCapabilities(can_manage_members=True, can_assign=True),
    )
    assert ws.capabilities.can_manage_members is True

    comment = TaskCommentView(
        id=5,
        task_id=10,
        assignment_id=20,
        author_id=3,
        author_display_name="Trưởng ban Bình",
        body="😀 Hỏi @Kinh phí",
        mentions=[
            CommentMentionView(
                offset=6,
                length=9,
                type="field",
                id=60,
                field_key="kinh_phi_du_kien",
                label="Kinh phí dự kiến",
            )
        ],
        created_at=now,
    )
    assert comment.assignment_id == 20

    notif = NotificationView(
        id=9,
        event_type="AssignmentCancelled",
        task_id=10,
        submission_id=None,
        title="Công việc đã bị hủy",
        occurred_at=now,
        href="/app/tasks/10",
    )
    assert notif.submission_id is None


def test_workflow_scenario_and_two_channel_comment_fk_on_postgres(
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
) -> None:
    # Shared & private comments on matching task/assignment succeed.
    with workflow_sessions.begin() as db:
        shared_comment = TaskComment(
            task_id=workflow_scenario.root_task.id,
            assignment_id=None,
            author_id=workflow_scenario.assigner.id,
            body="Thảo luận chung toàn Task",
            mentions=[],
        )
        private_comment = TaskComment(
            task_id=workflow_scenario.root_task.id,
            assignment_id=workflow_scenario.parent_assignment_a.id,
            author_id=workflow_scenario.assigner.id,
            body="Trao đổi riêng với Chi",
            mentions=[],
        )
        db.add_all([shared_comment, private_comment])
        db.flush()

        # Verify typed activity_events emitters persist valid rows.
        events = [
            emit_task_assigned(
                db,
                actor_id=workflow_scenario.assigner.id,
                workspace_id=workflow_scenario.ws_superior.id,
                task_id=workflow_scenario.root_task.id,
                template_id=workflow_scenario.template.id,
                kind="task",
            ),
            emit_assignment_created(
                db,
                actor_id=workflow_scenario.assigner.id,
                workspace_id=workflow_scenario.ws_superior.id,
                task_id=workflow_scenario.root_task.id,
                assignment_id=workflow_scenario.parent_assignment_a.id,
                assignee_id=workflow_scenario.assignee_a.id,
            ),
            emit_task_cancelled(
                db,
                actor_id=workflow_scenario.admin.id,
                workspace_id=workflow_scenario.ws_superior.id,
                task_id=workflow_scenario.root_task.id,
                affected_assignee_ids=[workflow_scenario.assignee_b.id],
            ),
            emit_assignment_cancelled(
                db,
                actor_id=workflow_scenario.admin.id,
                workspace_id=workflow_scenario.ws_superior.id,
                task_id=workflow_scenario.root_task.id,
                assignment_id=workflow_scenario.assignment_b.id,
                assignee_id=workflow_scenario.assignee_b.id,
            ),
            emit_submission_created(
                db,
                actor_id=workflow_scenario.subtask_assignee.id,
                workspace_id=workflow_scenario.ws_internal.id,
                task_id=workflow_scenario.subtask.id,
                assignment_id=workflow_scenario.subtask_assignment.id,
                submission_id=workflow_scenario.sub_approved.id,
                public_code=workflow_scenario.sub_approved.public_code,
                assigner_id=workflow_scenario.assignee_a.id,
            ),
            emit_submission_reviewed(
                db,
                actor_id=workflow_scenario.assignee_a.id,
                workspace_id=workflow_scenario.ws_internal.id,
                task_id=workflow_scenario.subtask.id,
                assignment_id=workflow_scenario.subtask_assignment.id,
                submission_id=workflow_scenario.sub_approved.id,
                public_code=workflow_scenario.sub_approved.public_code,
                assignee_id=workflow_scenario.subtask_assignee.id,
                review_id=1,
                decision="approved",
            ),
            emit_task_comment_created(
                db,
                actor_id=workflow_scenario.assigner.id,
                workspace_id=workflow_scenario.ws_superior.id,
                task_id=workflow_scenario.root_task.id,
                comment_id=private_comment.id,
                assignment_id=private_comment.assignment_id,
            ),
        ]
        db.flush()
        assert len(events) == 7

    # DEC-026 composite FK must reject a comment pairing root_task with subtask_assignment.
    with pytest.raises(IntegrityError):
        with workflow_sessions.begin() as db:
            db.add(
                TaskComment(
                    task_id=workflow_scenario.root_task.id,
                    assignment_id=workflow_scenario.subtask_assignment.id,
                    author_id=workflow_scenario.assigner.id,
                    body="Cross-task assignment mismatch",
                    mentions=[],
                )
            )

    assert auth_headers(workflow_scenario.assigner) == {
        "Authorization": f"Bearer dev:{workflow_scenario.assigner.firebase_uid}"
    }
