from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import select, tuple_
from sqlalchemy.orm import Session
from sqlalchemy.sql import Select

from app.contracts._base import ContractModel, EntityId
from app.contracts.workspace_workflow import (
    CommentMentionInput,
    CommentMentionView,
    MentionType,
    TaskCommentView,
)
from app.core.models import Submission, Task, TaskAssignment, TaskComment, TemplateField, User
from app.modules.notifications.events import emit_task_comment_created
from app.modules.submissions.queries import get_visible_submission
from app.modules.tasks.access import TaskAccess, get_task_access
from app.modules.tasks.scope import resolve_task_field_scope
from app.shared.errors import raise_api_error
from app.shared.pagination import Page, build_page, decode_cursor


class MentionOption(ContractModel):
    type: MentionType
    id: EntityId
    label: str


def _require_channel(
    db: Session, actor_id: int, task_id: int, assignment_id: int | None
) -> TaskAccess:
    access = get_task_access(db, actor_id, task_id)
    if (
        access is None
        or not access.capabilities.can_view_discussion
        or (not access.is_assigner and access.my_assignment is None)
    ):
        raise_api_error(404, "DISCUSSION_NOT_FOUND", "Discussion channel not found.")
    if assignment_id is not None:
        assignment = db.get(TaskAssignment, assignment_id)
        if (
            assignment is None
            or assignment.task_id != task_id
            or (not access.is_assigner and assignment.assignee_id != actor_id)
        ):
            raise_api_error(404, "DISCUSSION_NOT_FOUND", "Discussion channel not found.")
    return access


def _visible_fields(db: Session, task: Task) -> Select[TemplateField]:
    stmt = select(TemplateField).where(TemplateField.template_id == task.template_id)
    if task.parent_assignment_id is not None:
        scope = resolve_task_field_scope(db, task.id, task.template_id)
        stmt = stmt.where(TemplateField.id.in_(scope.visible_field_ids))
    return stmt


def _comment_view(comment: TaskComment, author_name: str) -> TaskCommentView:
    return TaskCommentView(
        id=comment.id,
        task_id=comment.task_id,
        assignment_id=comment.assignment_id,
        author_id=comment.author_id,
        author_display_name=author_name,
        body=comment.body,
        mentions=[
            CommentMentionView.model_validate(mention)
            for mention in comment.mentions
            if comment.assignment_id is not None or mention.get("type") == "field"
        ],
        created_at=comment.created_at.astimezone(UTC),
    )


def _decode_position(cursor: str, context: dict[str, object]) -> tuple[int, datetime | None]:
    payload = decode_cursor(cursor)
    after = payload.pop("id", None)
    timestamp = payload.pop("created_at", None) if context["list"] == "comments" else None
    if payload != context or type(after) is not int or not 0 < after <= 2**63 - 1:
        raise_api_error(422, "INVALID_CURSOR", "Invalid cursor for this discussion list.")
    if context["list"] != "comments":
        return after, None
    try:
        if isinstance(timestamp, str):
            created_at = datetime.fromisoformat(timestamp)
            if created_at.utcoffset() is not None:
                return after, created_at
    except ValueError:
        pass
    raise_api_error(422, "INVALID_CURSOR", "Invalid comment timestamp in cursor.")


def list_comments(
    db: Session,
    actor_id: int,
    task_id: int,
    assignment_id: int | None,
    limit: int,
    cursor: str | None,
) -> Page[TaskCommentView]:
    context: dict[str, object] = {
        "list": "comments",
        "actor": actor_id,
        "task": task_id,
        "assignment": assignment_id,
    }
    with db.begin():
        _require_channel(db, actor_id, task_id, assignment_id)
        stmt = (
            select(TaskComment, User.display_name)
            .join(User, User.id == TaskComment.author_id)
            .where(TaskComment.task_id == task_id, TaskComment.assignment_id == assignment_id)
        )
        if cursor is not None:
            after, timestamp = _decode_position(cursor, context)
            stmt = stmt.where(tuple_(TaskComment.created_at, TaskComment.id) > (timestamp, after))
        rows = db.execute(stmt.order_by(TaskComment.created_at, TaskComment.id).limit(limit + 1))
        items = [_comment_view(comment, author) for comment, author in rows]
        return build_page(
            items,
            limit,
            lambda item: {**context, "created_at": item.created_at.isoformat(), "id": item.id},
        )


def _resolve_mentions(
    db: Session,
    actor_id: int,
    task: Task,
    assignment_id: int | None,
    body: str,
    mentions: list[CommentMentionInput],
) -> list[CommentMentionView]:
    field_ids = {mention.id for mention in mentions if mention.type == "field"}
    fields = {}
    if field_ids:
        fields = {
            field.id: field
            for field in db.scalars(
                _visible_fields(db, task).where(TemplateField.id.in_(field_ids))
            )
        }
    previous_end = 0
    enriched: list[CommentMentionView] = []
    for mention in sorted(mentions, key=lambda item: item.offset):
        end = mention.offset + mention.length
        if mention.offset < previous_end or end > len(body):
            raise_api_error(422, "INVALID_MENTION", "Mention spans overlap or exceed the comment.")
        previous_end = end
        if mention.type == "field":
            field = fields.get(mention.id)
            if field is None:
                raise_api_error(422, "INVALID_MENTION", "The Field is outside the visible scope.")
            enriched.append(
                CommentMentionView(
                    **mention.model_dump(),
                    field_key=field.field_key,
                    label=field.label,
                )
            )
        else:
            if assignment_id is None:
                raise_api_error(
                    422, "INVALID_MENTION", "Submission mentions require a private channel."
                )
            submission = get_visible_submission(db, actor_id, mention.id)
            if (
                submission is None
                or submission.task_id != task.id
                or submission.assignment_id != assignment_id
            ):
                raise_api_error(422, "INVALID_MENTION", "The Submission is outside this channel.")
            enriched.append(
                CommentMentionView(**mention.model_dump(), public_code=submission.public_code)
            )
    return enriched


def create_comment(
    db: Session,
    actor_id: int,
    task_id: int,
    assignment_id: int | None,
    body: str,
    mentions: list[CommentMentionInput],
) -> TaskCommentView:
    with db.begin():
        access = _require_channel(db, actor_id, task_id, assignment_id)
        task = db.scalar(
            select(Task)
            .where(Task.id == task_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if task is None:
            raise_api_error(404, "DISCUSSION_NOT_FOUND", "Discussion channel not found.")
        if task.status != "active" or not access.capabilities.can_comment:
            raise_api_error(403, "DISCUSSION_READ_ONLY", "This discussion is read-only.")
        if not body.strip() or "\x00" in body:
            raise_api_error(422, "INVALID_COMMENT", "Enter a valid comment.")
        resolved = _resolve_mentions(db, actor_id, task, assignment_id, body, mentions)
        author_name = db.scalar(select(User.display_name).where(User.id == actor_id))
        if author_name is None:
            raise_api_error(404, "DISCUSSION_NOT_FOUND", "Discussion channel not found.")
        comment = TaskComment(
            task_id=task_id,
            assignment_id=assignment_id,
            author_id=actor_id,
            body=body,
            mentions=[mention.model_dump(exclude_none=True) for mention in resolved],
        )
        db.add(comment)
        db.flush()
        emit_task_comment_created(
            db,
            actor_id=actor_id,
            workspace_id=task.workspace_id,
            task_id=task_id,
            comment_id=comment.id,
            assignment_id=assignment_id,
        )
        return _comment_view(comment, author_name)


def list_mention_options(
    db: Session,
    actor_id: int,
    task_id: int,
    assignment_id: int | None,
    mention_type: MentionType,
    q: str | None,
    limit: int,
    cursor: str | None,
) -> Page[MentionOption]:
    search = (q or "").strip()
    context: dict[str, object] = {
        "list": "mentions",
        "actor": actor_id,
        "task": task_id,
        "assignment": assignment_id,
        "type": mention_type,
        "q": search,
    }
    with db.begin():
        access = _require_channel(db, actor_id, task_id, assignment_id)
        if mention_type == "submission" and assignment_id is None:
            raise_api_error(
                422, "INVALID_MENTION", "Submission mentions require a private channel."
            )
        if "\x00" in search:
            raise_api_error(422, "INVALID_MENTION", "Invalid mention search.")
        after = _decode_position(cursor, context)[0] if cursor is not None else 0
        if mention_type == "field":
            fields = _visible_fields(db, access.task).where(TemplateField.id > after)
            if search:
                fields = fields.where(TemplateField.label.icontains(search, autoescape=True))
            rows = db.scalars(fields.order_by(TemplateField.id).limit(limit + 1))
            items = [MentionOption(type="field", id=row.id, label=row.label) for row in rows]
        else:
            submissions = select(Submission).where(
                Submission.task_id == task_id,
                Submission.assignment_id == assignment_id,
                Submission.id > after,
            )
            if search:
                submissions = submissions.where(
                    Submission.public_code.icontains(search, autoescape=True)
                )
            submissions_rows = db.scalars(submissions.order_by(Submission.id).limit(limit + 1))
            items = [
                MentionOption(type="submission", id=row.id, label=row.public_code)
                for row in submissions_rows
            ]
        return build_page(items, limit, lambda item: {**context, "id": item.id})
