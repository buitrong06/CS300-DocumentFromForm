from __future__ import annotations

from typing import Literal

from sqlalchemy.orm import Session

from app.core.models import ActivityEvent


def emit_task_assigned(
    db: Session,
    *,
    actor_id: int,
    workspace_id: int,
    task_id: int,
    template_id: int,
    kind: Literal["task", "subtask"],
) -> ActivityEvent:
    """Record a TaskAssigned audit event (not fanned out to Inbox)."""
    event = ActivityEvent(
        workspace_id=workspace_id,
        task_id=task_id,
        actor_id=actor_id,
        event_type="TaskAssigned",
        entity_type="task",
        entity_id=task_id,
        payload={"template_id": template_id, "kind": kind},
    )
    db.add(event)
    return event


def emit_assignment_created(
    db: Session,
    *,
    actor_id: int,
    workspace_id: int,
    task_id: int,
    assignment_id: int,
    assignee_id: int,
) -> ActivityEvent:
    """Record an AssignmentCreated event targeting assignee_id in Inbox."""
    event = ActivityEvent(
        workspace_id=workspace_id,
        task_id=task_id,
        actor_id=actor_id,
        event_type="AssignmentCreated",
        entity_type="assignment",
        entity_id=assignment_id,
        payload={"assignment_id": assignment_id, "assignee_id": assignee_id},
    )
    db.add(event)
    return event


def emit_task_cancelled(
    db: Session,
    *,
    actor_id: int,
    workspace_id: int,
    task_id: int,
    affected_assignee_ids: list[int],
) -> ActivityEvent:
    """Record a TaskCancelled event targeting affected assignees in Inbox (DEC-026)."""
    event = ActivityEvent(
        workspace_id=workspace_id,
        task_id=task_id,
        actor_id=actor_id,
        event_type="TaskCancelled",
        entity_type="task",
        entity_id=task_id,
        payload={"affected_assignee_ids": affected_assignee_ids},
    )
    db.add(event)
    return event


def emit_assignment_cancelled(
    db: Session,
    *,
    actor_id: int,
    workspace_id: int,
    task_id: int,
    assignment_id: int,
    assignee_id: int,
) -> ActivityEvent:
    """Record an AssignmentCancelled event targeting assignee_id in Inbox (DEC-026)."""
    event = ActivityEvent(
        workspace_id=workspace_id,
        task_id=task_id,
        actor_id=actor_id,
        event_type="AssignmentCancelled",
        entity_type="assignment",
        entity_id=assignment_id,
        payload={"assignment_id": assignment_id, "assignee_id": assignee_id},
    )
    db.add(event)
    return event


def emit_submission_created(
    db: Session,
    *,
    actor_id: int,
    workspace_id: int,
    task_id: int,
    assignment_id: int,
    submission_id: int,
    public_code: str,
    assigner_id: int,
) -> ActivityEvent:
    """Record a SubmissionCreated event targeting task.assigner_id in Inbox."""
    event = ActivityEvent(
        workspace_id=workspace_id,
        task_id=task_id,
        actor_id=actor_id,
        event_type="SubmissionCreated",
        entity_type="submission",
        entity_id=submission_id,
        payload={
            "assignment_id": assignment_id,
            "submission_id": submission_id,
            "public_code": public_code,
            "assigner_id": assigner_id,
        },
    )
    db.add(event)
    return event


def emit_submission_reviewed(
    db: Session,
    *,
    actor_id: int,
    workspace_id: int,
    task_id: int,
    assignment_id: int,
    submission_id: int,
    public_code: str,
    assignee_id: int,
    review_id: int,
    decision: Literal["approved", "revision_requested"],
) -> ActivityEvent:
    """Record a SubmissionApproved or RevisionRequested event targeting assignee_id in Inbox."""
    event_type = "SubmissionApproved" if decision == "approved" else "RevisionRequested"
    event = ActivityEvent(
        workspace_id=workspace_id,
        task_id=task_id,
        actor_id=actor_id,
        event_type=event_type,
        entity_type="submission",
        entity_id=submission_id,
        payload={
            "assignment_id": assignment_id,
            "submission_id": submission_id,
            "public_code": public_code,
            "assignee_id": assignee_id,
            "review_id": review_id,
        },
    )
    db.add(event)
    return event


def emit_task_comment_created(
    db: Session,
    *,
    actor_id: int,
    workspace_id: int,
    task_id: int,
    comment_id: int,
    assignment_id: int | None,
) -> ActivityEvent:
    """Record a TaskCommentCreated event for shared or private channel (DEC-026)."""
    event = ActivityEvent(
        workspace_id=workspace_id,
        task_id=task_id,
        actor_id=actor_id,
        event_type="TaskCommentCreated",
        entity_type="task_comment",
        entity_id=comment_id,
        payload={"comment_id": comment_id, "assignment_id": assignment_id},
    )
    db.add(event)
    return event
