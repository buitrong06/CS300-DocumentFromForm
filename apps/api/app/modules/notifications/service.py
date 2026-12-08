"""In-app Inbox feed built from `activity_events` (DEC-026, UC Notifications).

The feed is computed at read time and never stores read/unread state. Every
event type is matched strictly to its target recipient, and active Workspace
membership is re-checked on each request, so removing a member immediately
hides that Workspace's history from them. Filtering happens in SQL so cursor
pagination stays deterministic (no rows are dropped after the page is sliced).
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, ColumnElement, Text, and_, cast, exists, or_, select, tuple_
from sqlalchemy.orm import Session, aliased

from app.contracts.workspace_workflow import NotificationView
from app.core.models import ActivityEvent, Task, TaskAssignment, User, WorkspaceMember
from app.shared.errors import raise_api_error
from app.shared.pagination import Page, build_page, decode_cursor

# TaskAssigned is audit-only: AssignmentCreated already tells the assignee.
INBOX_EVENT_TYPES = (
    "AssignmentCreated",
    "TaskCancelled",
    "AssignmentCancelled",
    "SubmissionCreated",
    "SubmissionApproved",
    "RevisionRequested",
    "TaskCommentCreated",
)


def _payload_text(key: str) -> ColumnElement[str]:
    return cast(ActivityEvent.payload[key].astext, Text)


def _is_assignee_of(user_id: int, assignment_id: ColumnElement[Any] | None) -> ColumnElement[bool]:
    conditions = [
        TaskAssignment.task_id == Task.id,
        TaskAssignment.assignee_id == user_id,
    ]
    if assignment_id is not None:
        conditions.append(TaskAssignment.id == assignment_id)
    else:
        conditions.append(TaskAssignment.status != "cancelled")
    return exists().where(*conditions)


def _targets_user(user_id: int) -> ColumnElement[bool]:
    """SQL predicate: this event's intended recipient is `user_id` (DEC-026 audience table)."""
    me = str(user_id)
    event_type = ActivityEvent.event_type
    payload_assignment = cast(_payload_text("assignment_id"), BigInteger)

    assignment_event = and_(
        event_type.in_(("AssignmentCreated", "AssignmentCancelled")),
        _payload_text("assignee_id") == me,
    )
    task_cancelled = and_(
        event_type == "TaskCancelled",
        ActivityEvent.payload.contains({"affected_assignee_ids": [user_id]}),
    )
    # Only the Task's Assigner is told about a new Submission, never a Workspace admin.
    submission_created = and_(
        event_type == "SubmissionCreated",
        _payload_text("assigner_id") == me,
        Task.assigner_id == user_id,
    )
    # Review outcomes go solely to the Assignment's own Assignee.
    submission_reviewed = and_(
        event_type.in_(("SubmissionApproved", "RevisionRequested")),
        _payload_text("assignee_id") == me,
        _is_assignee_of(user_id, payload_assignment),
    )
    # Shared channel: Assigner + non-cancelled Assignees. Private channel: only the
    # Assigner and that one Assignee, so siblings and non-participating admins see nothing.
    shared_comment = and_(
        event_type == "TaskCommentCreated",
        _payload_text("assignment_id").is_(None),
        or_(Task.assigner_id == user_id, _is_assignee_of(user_id, None)),
    )
    private_comment = and_(
        event_type == "TaskCommentCreated",
        _payload_text("assignment_id").is_not(None),
        or_(Task.assigner_id == user_id, _is_assignee_of(user_id, payload_assignment)),
    )
    return or_(
        assignment_event,
        task_cancelled,
        submission_created,
        submission_reviewed,
        shared_comment,
        private_comment,
    )


def _decode_position(cursor: str) -> tuple[datetime, int]:
    raw = decode_cursor(cursor)
    occurred_raw, event_id = raw.get("o"), raw.get("i")
    if (
        not isinstance(occurred_raw, str)
        or isinstance(event_id, bool)
        or not isinstance(event_id, int)
    ):
        raise_api_error(422, "INVALID_CURSOR", "Invalid pagination cursor.")
    try:
        occurred_at = datetime.fromisoformat(occurred_raw)
    except ValueError:
        raise_api_error(422, "INVALID_CURSOR", "Invalid pagination cursor.")
    if occurred_at.tzinfo is None:
        raise_api_error(422, "INVALID_CURSOR", "Invalid pagination cursor.")
    return occurred_at, event_id


def _int_or_none(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _to_view(event: ActivityEvent, task: Task, actor_name: str) -> NotificationView:
    payload = event.payload or {}
    task_href = f"/app/tasks/{task.id}"
    submission_id = _int_or_none(payload.get("submission_id"))
    code = f" {payload['public_code']}" if payload.get("public_code") else ""
    title_of_task = f"“{task.title}”"
    href = task_href

    match event.event_type:
        case "AssignmentCreated":
            title = f"{actor_name} đã giao cho bạn công việc {title_of_task}."
        case "TaskCancelled":
            title = f"{actor_name} đã hủy công việc {title_of_task}."
        case "AssignmentCancelled":
            title = f"{actor_name} đã hủy phần việc của bạn trong {title_of_task}."
        case "SubmissionCreated":
            title = f"{actor_name} đã nộp bài{code} cho {title_of_task}."
        case "SubmissionApproved":
            title = f"Bài nộp{code} của bạn đã được duyệt trong {title_of_task}."
        case "RevisionRequested":
            title = f"{actor_name} yêu cầu chỉnh sửa bài nộp{code} trong {title_of_task}."
        case "TaskCommentCreated":
            assignment_id = _int_or_none(payload.get("assignment_id"))
            if assignment_id is None:
                title = f"{actor_name} đã bình luận trong {title_of_task}."
                href = f"{task_href}?tab=discussion"
            else:
                title = f"{actor_name} đã nhắn riêng cho bạn trong {title_of_task}."
                href = f"{task_href}?tab=discussion&assignmentId={assignment_id}"
        case _:
            title = f"Cập nhật mới trong {title_of_task}."

    if event.event_type in {"SubmissionCreated", "SubmissionApproved", "RevisionRequested"}:
        if submission_id is not None:
            href = f"{task_href}/submissions/{submission_id}"

    return NotificationView(
        id=event.id,
        event_type=event.event_type,
        task_id=task.id,
        submission_id=submission_id,
        title=title,
        occurred_at=event.occurred_at,
        href=href,
    )


def list_notifications(
    db: Session,
    user_id: int,
    *,
    cursor: str | None,
    limit: int,
) -> Page[NotificationView]:
    position = _decode_position(cursor) if cursor else None

    caller_active = db.scalar(select(User.id).where(User.id == user_id, User.is_active.is_(True)))
    if caller_active is None:
        return Page(items=[], next_cursor=None)

    actor = aliased(User)
    stmt = (
        select(ActivityEvent, Task, actor.display_name)
        .join(Task, Task.id == ActivityEvent.task_id)
        .join(actor, actor.id == ActivityEvent.actor_id)
        # Read-time authorization: still an active member of the Task's Workspace.
        .join(
            WorkspaceMember,
            and_(
                WorkspaceMember.workspace_id == Task.workspace_id,
                WorkspaceMember.user_id == user_id,
            ),
        )
        .where(
            ActivityEvent.actor_id != user_id,
            ActivityEvent.event_type.in_(INBOX_EVENT_TYPES),
            _targets_user(user_id),
        )
        .order_by(ActivityEvent.occurred_at.desc(), ActivityEvent.id.desc())
        .limit(limit + 1)
    )
    if position is not None:
        stmt = stmt.where(tuple_(ActivityEvent.occurred_at, ActivityEvent.id) < tuple_(*position))

    rows = db.execute(stmt).all()
    views = [_to_view(event, task, actor_name) for event, task, actor_name in rows]
    return build_page(
        views,
        limit,
        lambda item: {"o": item.occurred_at.isoformat(), "i": item.id},
    )
