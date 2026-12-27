from __future__ import annotations

from collections import defaultdict
from contextlib import AbstractContextManager, nullcontext
from datetime import UTC, datetime
from typing import Any, cast

from pydantic import Field
from sqlalchemy import and_, exists, or_, select
from sqlalchemy.orm import Session, aliased

from app.contracts._base import ContractModel, EntityId
from app.contracts.workspace_workflow import (
    AssignmentStatus,
    AssignmentView,
    TaskDetail,
    TaskKind,
    TaskStatus,
    TaskSummary,
)
from app.core.models import (
    DocumentDraft,
    DocumentTemplate,
    Task,
    TaskAssignment,
    User,
    Workspace,
    WorkspaceMember,
)
from app.modules.notifications.events import (
    emit_assignment_cancelled,
    emit_assignment_created,
    emit_task_assigned,
    emit_task_cancelled,
)
from app.modules.tasks.access import get_assignment_access, get_task_access
from app.modules.tasks.scope import resolve_task_field_scope
from app.modules.workspaces.policy import require_can_assign, require_workspace_member
from app.shared.errors import FieldError, raise_api_error
from app.shared.pagination import (
    DEFAULT_PAGE_LIMIT,
    MAX_PAGE_LIMIT,
    Page,
    build_page,
    decode_cursor,
)

ALL_ASSIGNMENT_STATUSES: tuple[AssignmentStatus, ...] = (
    "assigned",
    "in_progress",
    "submitted",
    "approved",
    "revision_needed",
    "cancelled",
)


class CreateTaskRequest(ContractModel):
    template_id: EntityId
    title: str = Field(min_length=1, max_length=255)
    assignee_ids: list[EntityId]
    instructions: str | None = None
    due_at: datetime | None = None


class CreateTaskResponse(ContractModel):
    task: TaskSummary
    assignments: list[AssignmentView]


class AssignerTaskSummary(TaskSummary):
    """TaskSummary with the assigner identity used by Task cards."""

    assigner_id: int
    assigner_display_name: str


class MyAssignmentItem(ContractModel):
    task: AssignerTaskSummary
    assignment: AssignmentView


class SubtaskProgressSummary(ContractModel):
    task_id: EntityId
    counts_by_status: dict[AssignmentStatus, int]
    overdue_count: int


class TaskProgressResponse(ContractModel):
    assignments: list[AssignmentView]
    counts_by_status: dict[AssignmentStatus, int]
    overdue_count: int
    subtasks: list[SubtaskProgressSummary]


class ReassignRequest(ContractModel):
    assignee_id: EntityId


class ReassignResponse(ContractModel):
    cancelled_assignment: AssignmentView
    new_assignment: AssignmentView


def _tx(db: Session) -> AbstractContextManager[Any]:
    return nullcontext() if db.in_transaction() else db.begin()


def compute_overdue(
    task_status: str,
    due_at: datetime | None,
    assignment_status: str,
    now: datetime | None = None,
) -> bool:
    current = now or datetime.now(UTC)
    return (
        task_status == "active"
        and due_at is not None
        and due_at < current
        and assignment_status not in ("approved", "cancelled")
    )


def _to_task_summary(
    task: Task,
    workspace_name: str,
    template_name: str,
) -> TaskSummary:
    kind: TaskKind = "subtask" if task.parent_assignment_id is not None else "task"
    return TaskSummary(
        id=task.id,
        workspace_id=task.workspace_id,
        workspace_name=workspace_name,
        template_id=task.template_id,
        template_name=template_name,
        title=task.title,
        kind=kind,
        status=cast(TaskStatus, task.status),
        due_at=task.due_at,
        created_at=task.created_at,
    )


def _to_assigner_task_summary(
    task: Task,
    workspace_name: str,
    template_name: str,
    assigner_display_name: str,
) -> AssignerTaskSummary:
    summary = _to_task_summary(task, workspace_name, template_name)
    return AssignerTaskSummary(
        **summary.model_dump(),
        assigner_id=task.assigner_id,
        assigner_display_name=assigner_display_name,
    )


def _to_assignment_view(
    assignment: TaskAssignment,
    task: Task,
    *,
    assignee_display_name: str,
    now: datetime,
    viewer_id: int,
) -> AssignmentView:
    can_view_draft = viewer_id == assignment.assignee_id
    can_view_submission = can_view_draft or viewer_id == task.assigner_id
    return AssignmentView(
        id=assignment.id,
        task_id=assignment.task_id,
        assignee_id=assignment.assignee_id,
        assignee_display_name=assignee_display_name,
        status=cast(AssignmentStatus, assignment.status),
        overdue=compute_overdue(task.status, task.due_at, assignment.status, now),
        updated_at=assignment.updated_at,
        draft_id=assignment.draft_id if can_view_draft else None,
        latest_submission_id=(
            assignment.latest_submission_id if can_view_submission else None
        ),
    )


def _cursor_id(value: object) -> int:
    if type(value) is not int or not 0 < value <= 2**63 - 1:
        raise_api_error(422, "INVALID_CURSOR", "Invalid pagination cursor.")
    return value


def _cursor_timestamp(value: object) -> datetime:
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            pass
        else:
            if parsed.tzinfo is not None:
                return parsed
    raise_api_error(422, "INVALID_CURSOR", "Invalid pagination cursor.")


def _empty_counts() -> dict[AssignmentStatus, int]:
    return {status: 0 for status in ALL_ASSIGNMENT_STATUSES}


def _validate_due_at(due_at: datetime | None, now: datetime) -> None:
    if due_at is None:
        return
    if due_at.tzinfo is None or due_at <= now:
        raise_api_error(
            422,
            "INVALID_DEADLINE",
            "Hạn hoàn thành phải là thời điểm trong tương lai.",
            field_errors=[
                FieldError(
                    field="due_at",
                    code="INVALID_DEADLINE",
                    message="Hạn hoàn thành phải là thời điểm trong tương lai.",
                )
            ],
        )


def _cascade_cancel_subtasks(
    db: Session,
    *,
    actor_id: int,
    parent_assignment_ids: list[int],
    now: datetime,
) -> None:
    """Recursively cancel active child subtasks and their non-terminal assignments."""
    if not parent_assignment_ids:
        return

    subtasks = list(
        db.scalars(
            select(Task)
            .where(
                Task.parent_assignment_id.in_(parent_assignment_ids),
                Task.status == "active",
            )
            .order_by(Task.id.asc())
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )
    if not subtasks:
        return

    next_parent_assignment_ids: list[int] = []
    for subtask in subtasks:
        subtask.status = "cancelled"
        assignments = list(
            db.scalars(
                select(TaskAssignment)
                .where(TaskAssignment.task_id == subtask.id)
                .order_by(TaskAssignment.id.asc())
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
        affected_assignee_ids: list[int] = []
        for assignment in assignments:
            if assignment.status not in ("approved", "cancelled"):
                assignment.status = "cancelled"
                assignment.updated_at = now
                affected_assignee_ids.append(assignment.assignee_id)
                next_parent_assignment_ids.append(assignment.id)
        emit_task_cancelled(
            db,
            actor_id=actor_id,
            workspace_id=subtask.workspace_id,
            task_id=subtask.id,
            affected_assignee_ids=affected_assignee_ids,
        )

    db.flush()
    _cascade_cancel_subtasks(
        db,
        actor_id=actor_id,
        parent_assignment_ids=next_parent_assignment_ids,
        now=now,
    )


def create_root_task(
    db: Session,
    actor_id: int,
    workspace_id: int,
    request: CreateTaskRequest,
) -> CreateTaskResponse:
    now = datetime.now(UTC)
    with _tx(db):
        require_can_assign(db, actor_id, workspace_id)

        title = request.title.strip()
        if not title:
            raise_api_error(
                422,
                "INVALID_TITLE",
                "Tiêu đề công việc không được để trống.",
                field_errors=[
                    FieldError(
                        field="title",
                        code="INVALID_TITLE",
                        message="Tiêu đề công việc không được để trống.",
                    )
                ],
            )

        if not request.assignee_ids or len(set(request.assignee_ids)) != len(
            request.assignee_ids
        ):
            raise_api_error(
                422,
                "INVALID_ASSIGNEE",
                "Danh sách người nhận phải có ít nhất 1 người và không trùng lặp.",
                field_errors=[
                    FieldError(
                        field="assignee_ids",
                        code="INVALID_ASSIGNEE",
                        message="Danh sách người nhận phải có ít nhất 1 người và không trùng lặp.",
                    )
                ],
            )

        _validate_due_at(request.due_at, now)

        template = db.scalar(
            select(DocumentTemplate).where(DocumentTemplate.id == request.template_id)
        )
        if (
            template is None
            or template.status != "published"
            or template.owner_id != actor_id
            or template.is_one_off
        ):
            message = "Chỉ có thể giao việc bằng mẫu đã xuất bản do bạn sở hữu."
            raise_api_error(
                422,
                "TEMPLATE_NOT_ELIGIBLE",
                message,
                field_errors=[
                    FieldError(
                        field="template_id",
                        code="TEMPLATE_NOT_ELIGIBLE",
                        message=message,
                    )
                ],
            )

        workspace = db.scalar(select(Workspace).where(Workspace.id == workspace_id))
        if workspace is None:
            raise_api_error(
                404, "WORKSPACE_NOT_FOUND", "Không tìm thấy không gian làm việc."
            )

        member_rows = db.execute(
            select(WorkspaceMember, User)
            .join(User, User.id == WorkspaceMember.user_id)
            .where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id.in_(request.assignee_ids),
                User.is_active.is_(True),
            )
        ).all()
        users_by_id = {user.id: user for _, user in member_rows}
        invalid_ids = [uid for uid in request.assignee_ids if uid not in users_by_id]
        if invalid_ids:
            raise_api_error(
                422,
                "INVALID_ASSIGNEE",
                "Người nhận không phải thành viên đang hoạt động của không gian làm việc.",
                field_errors=[
                    FieldError(
                        field="assignee_ids",
                        code="INVALID_ASSIGNEE",
                        message=f"Người nhận không hợp lệ: {invalid_ids}",
                    )
                ],
            )

        task = Task(
            workspace_id=workspace_id,
            assigner_id=actor_id,
            template_id=template.id,
            parent_assignment_id=None,
            title=title,
            instructions=request.instructions,
            due_at=request.due_at,
            status="active",
        )
        db.add(task)
        db.flush()

        emit_task_assigned(
            db,
            actor_id=actor_id,
            workspace_id=workspace_id,
            task_id=task.id,
            template_id=template.id,
            kind="task",
        )

        assignment_views: list[AssignmentView] = []
        for assignee_id in request.assignee_ids:
            draft = DocumentDraft(
                template_id=template.id,
                owner_id=assignee_id,
                title=title,
                is_personal=False,
                field_values={},
                version=1,
            )
            db.add(draft)
            db.flush()

            assignment = TaskAssignment(
                task_id=task.id,
                assignee_id=assignee_id,
                draft_id=draft.id,
                status="assigned",
            )
            db.add(assignment)
            db.flush()

            emit_assignment_created(
                db,
                actor_id=actor_id,
                workspace_id=workspace_id,
                task_id=task.id,
                assignment_id=assignment.id,
                assignee_id=assignee_id,
            )

            assignment_views.append(
                _to_assignment_view(
                    assignment,
                    task,
                    assignee_display_name=users_by_id[assignee_id].display_name,
                    now=now,
                    viewer_id=actor_id,
                )
            )

        return CreateTaskResponse(
            task=_to_task_summary(task, workspace.name, template.name),
            assignments=assignment_views,
        )


def list_my_assignments(
    db: Session,
    user_id: int,
    *,
    workspace_id: int | None = None,
    status: AssignmentStatus | None = None,
    overdue: bool | None = None,
    cursor: str | None = None,
    limit: int = DEFAULT_PAGE_LIMIT,
) -> Page[MyAssignmentItem]:
    clamped_limit = max(1, min(limit, MAX_PAGE_LIMIT))
    now = datetime.now(UTC)
    with _tx(db):
        assigner_user = aliased(User)
        query = (
            select(
                TaskAssignment,
                Task,
                Workspace.name,
                DocumentTemplate.name,
                User.display_name,
                assigner_user.display_name,
            )
            .join(Task, Task.id == TaskAssignment.task_id)
            .join(Workspace, Workspace.id == Task.workspace_id)
            .join(DocumentTemplate, DocumentTemplate.id == Task.template_id)
            .join(User, User.id == TaskAssignment.assignee_id)
            .join(assigner_user, assigner_user.id == Task.assigner_id)
            .join(
                WorkspaceMember,
                and_(
                    WorkspaceMember.workspace_id == Task.workspace_id,
                    WorkspaceMember.user_id == user_id,
                ),
            )
            .where(TaskAssignment.assignee_id == user_id)
        )

        if workspace_id is not None:
            query = query.where(Task.workspace_id == workspace_id)
        if status is not None:
            query = query.where(TaskAssignment.status == status)
        if overdue is True:
            query = query.where(
                Task.status == "active",
                Task.due_at.is_not(None),
                Task.due_at < now,
                TaskAssignment.status.notin_(("approved", "cancelled")),
            )
        elif overdue is False:
            query = query.where(
                or_(
                    Task.status != "active",
                    Task.due_at.is_(None),
                    Task.due_at >= now,
                    TaskAssignment.status.in_(("approved", "cancelled")),
                )
            )

        if cursor is not None:
            payload = decode_cursor(cursor)
            cursor_id = _cursor_id(payload.get("id"))
            cursor_updated = _cursor_timestamp(payload.get("updated_at"))
            query = query.where(
                or_(
                    TaskAssignment.updated_at < cursor_updated,
                    and_(
                        TaskAssignment.updated_at == cursor_updated,
                        TaskAssignment.id < cursor_id,
                    ),
                )
            )

        rows = db.execute(
            query.order_by(
                TaskAssignment.updated_at.desc(), TaskAssignment.id.desc()
            ).limit(clamped_limit + 1)
        ).all()

        items = [
            MyAssignmentItem(
                task=_to_assigner_task_summary(
                    task, workspace_name, template_name, assigner_display_name
                ),
                assignment=_to_assignment_view(
                    assignment,
                    task,
                    assignee_display_name=display_name,
                    now=now,
                    viewer_id=user_id,
                ),
            )
            for (
                assignment,
                task,
                workspace_name,
                template_name,
                display_name,
                assigner_display_name,
            ) in rows
        ]
        return build_page(
            items,
            clamped_limit,
            lambda item: {
                "updated_at": item.assignment.updated_at.isoformat(),
                "id": item.assignment.id,
            },
        )


def get_task_detail(
    db: Session,
    user_id: int,
    task_id: int,
) -> TaskDetail:
    now = datetime.now(UTC)
    with _tx(db):
        access = get_task_access(db, user_id, task_id)
        if access is None:
            raise_api_error(404, "TASK_NOT_FOUND", "Không tìm thấy công việc.")

        row = db.execute(
            select(Workspace.name, DocumentTemplate.name, User.display_name)
            .select_from(Task)
            .join(Workspace, Workspace.id == Task.workspace_id)
            .join(DocumentTemplate, DocumentTemplate.id == Task.template_id)
            .join(User, User.id == Task.assigner_id)
            .where(Task.id == task_id)
        ).one()
        workspace_name, template_name, assigner_display_name = row

        my_assignment_view: AssignmentView | None = None
        if access.my_assignment is not None:
            assignee_name = db.scalar(
                select(User.display_name).where(
                    User.id == access.my_assignment.assignee_id
                )
            )
            my_assignment_view = _to_assignment_view(
                access.my_assignment,
                access.task,
                assignee_display_name=assignee_name or "",
                now=now,
                viewer_id=user_id,
            )

        return TaskDetail(
            task=_to_task_summary(access.task, workspace_name, template_name),
            instructions=access.task.instructions,
            assigner_id=access.task.assigner_id,
            assigner_display_name=assigner_display_name,
            my_assignment=my_assignment_view,
            capabilities=access.capabilities,
        )


def list_workspace_tasks(
    db: Session,
    user_id: int,
    workspace_id: int,
    *,
    status: TaskStatus | None = None,
    assignment_status: AssignmentStatus | None = None,
    overdue: bool | None = None,
    cursor: str | None = None,
    limit: int = DEFAULT_PAGE_LIMIT,
) -> Page[AssignerTaskSummary]:
    clamped_limit = max(1, min(limit, MAX_PAGE_LIMIT))
    now = datetime.now(UTC)
    with _tx(db):
        membership = require_workspace_member(db, user_id, workspace_id)
        is_admin = membership.role == "admin"

        assigner_user = aliased(User)
        query = (
            select(
                Task, Workspace.name, DocumentTemplate.name, assigner_user.display_name
            )
            .join(Workspace, Workspace.id == Task.workspace_id)
            .join(DocumentTemplate, DocumentTemplate.id == Task.template_id)
            .join(assigner_user, assigner_user.id == Task.assigner_id)
            .where(Task.workspace_id == workspace_id)
        )

        if not is_admin:
            query = query.where(
                or_(
                    Task.assigner_id == user_id,
                    exists(
                        select(TaskAssignment.id).where(
                            TaskAssignment.task_id == Task.id,
                            TaskAssignment.assignee_id == user_id,
                        )
                    ),
                )
            )

        if status is not None:
            query = query.where(Task.status == status)

        if assignment_status is not None or overdue is not None:
            assignment_conds: list[Any] = [TaskAssignment.task_id == Task.id]
            if not is_admin:
                # Regular members only filter by their own assignment unless they are the assigner.
                assignment_conds.append(
                    or_(
                        Task.assigner_id == user_id,
                        TaskAssignment.assignee_id == user_id,
                    )
                )
            if assignment_status is not None:
                assignment_conds.append(TaskAssignment.status == assignment_status)
            if overdue is True:
                assignment_conds.extend(
                    [
                        Task.status == "active",
                        Task.due_at.is_not(None),
                        Task.due_at < now,
                        TaskAssignment.status.notin_(("approved", "cancelled")),
                    ]
                )
            elif overdue is False:
                assignment_conds.append(
                    or_(
                        Task.status != "active",
                        Task.due_at.is_(None),
                        Task.due_at >= now,
                        TaskAssignment.status.in_(("approved", "cancelled")),
                    )
                )
            query = query.where(
                exists(select(TaskAssignment.id).where(*assignment_conds))
            )

        if cursor is not None:
            payload = decode_cursor(cursor)
            raw_due = payload.get("due_at")
            cursor_id = _cursor_id(payload.get("id"))
            cursor_created = _cursor_timestamp(payload.get("created_at"))
            if raw_due is None:
                query = query.where(
                    Task.due_at.is_(None),
                    or_(
                        Task.created_at < cursor_created,
                        and_(Task.created_at == cursor_created, Task.id < cursor_id),
                    ),
                )
            else:
                cursor_due = _cursor_timestamp(raw_due)
                query = query.where(
                    or_(
                        Task.due_at.is_(None),
                        Task.due_at > cursor_due,
                        and_(
                            Task.due_at == cursor_due,
                            or_(
                                Task.created_at < cursor_created,
                                and_(
                                    Task.created_at == cursor_created,
                                    Task.id < cursor_id,
                                ),
                            ),
                        ),
                    )
                )

        rows = db.execute(
            query.order_by(
                Task.due_at.asc().nulls_last(),
                Task.created_at.desc(),
                Task.id.desc(),
            ).limit(clamped_limit + 1)
        ).all()

        items = [
            _to_assigner_task_summary(
                task, workspace_name, template_name, assigner_display_name
            )
            for task, workspace_name, template_name, assigner_display_name in rows
        ]
        return build_page(
            items,
            clamped_limit,
            lambda item: {
                "due_at": item.due_at.isoformat() if item.due_at is not None else None,
                "created_at": item.created_at.isoformat(),
                "id": item.id,
            },
        )


def get_task_progress(
    db: Session,
    user_id: int,
    task_id: int,
) -> TaskProgressResponse:
    now = datetime.now(UTC)
    with _tx(db):
        access = get_task_access(db, user_id, task_id)
        if access is None:
            raise_api_error(404, "TASK_NOT_FOUND", "Không tìm thấy công việc.")
        if not access.capabilities.can_view_progress:
            raise_api_error(
                403, "FORBIDDEN", "Bạn không có quyền xem tiến độ công việc này."
            )

        rows = db.execute(
            select(TaskAssignment, User.display_name)
            .join(User, User.id == TaskAssignment.assignee_id)
            .where(TaskAssignment.task_id == task_id)
            .order_by(TaskAssignment.id.asc())
        ).all()

        counts = _empty_counts()
        overdue_count = 0
        assignment_views: list[AssignmentView] = []
        assignment_ids: list[int] = []
        for assignment, display_name in rows:
            assignment_ids.append(assignment.id)
            status_key = cast(AssignmentStatus, assignment.status)
            counts[status_key] += 1
            if compute_overdue(
                access.task.status, access.task.due_at, assignment.status, now
            ):
                overdue_count += 1
            assignment_views.append(
                _to_assignment_view(
                    assignment,
                    access.task,
                    assignee_display_name=display_name,
                    now=now,
                    viewer_id=user_id,
                )
            )

        subtasks_summary: list[SubtaskProgressSummary] = []
        if assignment_ids:
            visible_subtasks = list(
                db.scalars(
                    select(Task)
                    .join(
                        WorkspaceMember,
                        and_(
                            WorkspaceMember.workspace_id == Task.workspace_id,
                            WorkspaceMember.user_id == user_id,
                        ),
                    )
                    .where(
                        Task.parent_assignment_id.in_(assignment_ids),
                        or_(
                            Task.assigner_id == user_id,
                            WorkspaceMember.role == "admin",
                            exists(
                                select(TaskAssignment.id).where(
                                    TaskAssignment.task_id == Task.id,
                                    TaskAssignment.assignee_id == user_id,
                                )
                            ),
                        ),
                    )
                    .order_by(Task.id.asc())
                )
            )
            subtask_ids = [subtask.id for subtask in visible_subtasks]
            sub_assignments_by_task: dict[int, list[TaskAssignment]] = defaultdict(list)
            if subtask_ids:
                for sub_a in db.scalars(
                    select(TaskAssignment).where(
                        TaskAssignment.task_id.in_(subtask_ids)
                    )
                ):
                    sub_assignments_by_task[sub_a.task_id].append(sub_a)
            for subtask in visible_subtasks:
                sub_assignments = sub_assignments_by_task[subtask.id]
                sub_counts = _empty_counts()
                sub_overdue = 0
                for sub_a in sub_assignments:
                    sub_counts[cast(AssignmentStatus, sub_a.status)] += 1
                    if compute_overdue(
                        subtask.status, subtask.due_at, sub_a.status, now
                    ):
                        sub_overdue += 1
                subtasks_summary.append(
                    SubtaskProgressSummary(
                        task_id=subtask.id,
                        counts_by_status=sub_counts,
                        overdue_count=sub_overdue,
                    )
                )

        return TaskProgressResponse(
            assignments=assignment_views,
            counts_by_status=counts,
            overdue_count=overdue_count,
            subtasks=subtasks_summary,
        )


def cancel_task(
    db: Session,
    user_id: int,
    task_id: int,
) -> TaskSummary:
    now = datetime.now(UTC)
    with _tx(db):
        access = get_task_access(db, user_id, task_id)
        if access is None:
            raise_api_error(404, "TASK_NOT_FOUND", "Không tìm thấy công việc.")
        if not (access.is_assigner or access.is_workspace_admin):
            raise_api_error(403, "FORBIDDEN", "Bạn không có quyền hủy công việc này.")

        task = db.scalar(
            select(Task)
            .where(Task.id == task_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if task is None:
            raise_api_error(404, "TASK_NOT_FOUND", "Không tìm thấy công việc.")

        assignments = list(
            db.scalars(
                select(TaskAssignment)
                .where(TaskAssignment.task_id == task.id)
                .order_by(TaskAssignment.id.asc())
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )

        if task.status != "cancelled":
            task.status = "cancelled"
            affected_assignee_ids: list[int] = []
            cancelled_assignment_ids: list[int] = []
            for assignment in assignments:
                if assignment.status not in ("approved", "cancelled"):
                    assignment.status = "cancelled"
                    assignment.updated_at = now
                    affected_assignee_ids.append(assignment.assignee_id)
                    cancelled_assignment_ids.append(assignment.id)
            emit_task_cancelled(
                db,
                actor_id=user_id,
                workspace_id=task.workspace_id,
                task_id=task.id,
                affected_assignee_ids=affected_assignee_ids,
            )
            db.flush()
            _cascade_cancel_subtasks(
                db,
                actor_id=user_id,
                parent_assignment_ids=cancelled_assignment_ids,
                now=now,
            )

        workspace_name, template_name = db.execute(
            select(Workspace.name, DocumentTemplate.name)
            .select_from(Task)
            .join(Workspace, Workspace.id == Task.workspace_id)
            .join(DocumentTemplate, DocumentTemplate.id == Task.template_id)
            .where(Task.id == task.id)
        ).one()

        return _to_task_summary(task, workspace_name, template_name)


def cancel_assignment(
    db: Session,
    user_id: int,
    assignment_id: int,
) -> AssignmentView:
    now = datetime.now(UTC)
    with _tx(db):
        access = get_assignment_access(db, user_id, assignment_id)
        if access is None:
            raise_api_error(404, "ASSIGNMENT_NOT_FOUND", "Không tìm thấy phân công.")
        if not (access.is_assigner or access.is_workspace_admin):
            raise_api_error(403, "FORBIDDEN", "Bạn không có quyền hủy phân công này.")

        task = db.scalar(
            select(Task)
            .where(Task.id == access.task.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        assignment = db.scalar(
            select(TaskAssignment)
            .where(TaskAssignment.id == assignment_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if task is None or assignment is None:
            raise_api_error(404, "ASSIGNMENT_NOT_FOUND", "Không tìm thấy phân công.")

        if assignment.status in ("approved", "cancelled"):
            raise_api_error(
                409,
                "ASSIGNMENT_NOT_CANCELABLE",
                "Phân công đã hoàn tất hoặc đã bị hủy trước đó.",
            )

        assignment.status = "cancelled"
        assignment.updated_at = now
        emit_assignment_cancelled(
            db,
            actor_id=user_id,
            workspace_id=task.workspace_id,
            task_id=task.id,
            assignment_id=assignment.id,
            assignee_id=assignment.assignee_id,
        )
        db.flush()
        _cascade_cancel_subtasks(
            db,
            actor_id=user_id,
            parent_assignment_ids=[assignment.id],
            now=now,
        )

        assignee_name = db.scalar(
            select(User.display_name).where(User.id == assignment.assignee_id)
        )
        return _to_assignment_view(
            assignment,
            task,
            assignee_display_name=assignee_name or "",
            now=now,
            viewer_id=user_id,
        )


def reassign_assignment(
    db: Session,
    user_id: int,
    assignment_id: int,
    new_assignee_id: int,
) -> ReassignResponse:
    now = datetime.now(UTC)
    with _tx(db):
        access = get_assignment_access(db, user_id, assignment_id)
        if access is None:
            raise_api_error(404, "ASSIGNMENT_NOT_FOUND", "Không tìm thấy phân công.")
        if not (access.is_assigner or access.is_workspace_admin):
            raise_api_error(
                403, "FORBIDDEN", "Bạn không có quyền giao lại phân công này."
            )

        task = db.scalar(
            select(Task)
            .where(Task.id == access.task.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        assignment = db.scalar(
            select(TaskAssignment)
            .where(TaskAssignment.id == assignment_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if task is None or assignment is None:
            raise_api_error(404, "ASSIGNMENT_NOT_FOUND", "Không tìm thấy phân công.")

        old_draft = db.scalar(
            select(DocumentDraft)
            .where(DocumentDraft.id == assignment.draft_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if old_draft is None:
            raise_api_error(
                404, "DRAFT_NOT_FOUND", "Không tìm thấy bản nháp của phân công."
            )

        if assignment.status in ("approved", "cancelled") or task.status == "cancelled":
            raise_api_error(
                409,
                "ASSIGNMENT_NOT_REASSIGNABLE",
                "Không thể giao lại phân công đã duyệt hoặc đã hủy.",
            )

        member_row = db.execute(
            select(WorkspaceMember, User)
            .join(User, User.id == WorkspaceMember.user_id)
            .where(
                WorkspaceMember.workspace_id == task.workspace_id,
                WorkspaceMember.user_id == new_assignee_id,
                User.is_active.is_(True),
            )
        ).one_or_none()
        if member_row is None:
            raise_api_error(
                422,
                "INVALID_ASSIGNEE",
                "Người nhận mới không phải thành viên đang hoạt động của không gian làm việc.",
                field_errors=[
                    FieldError(
                        field="assignee_id",
                        code="INVALID_ASSIGNEE",
                        message="Người nhận mới không hợp lệ.",
                    )
                ],
            )
        _, new_user = member_row

        existing_for_user = db.scalar(
            select(TaskAssignment.id).where(
                TaskAssignment.task_id == task.id,
                TaskAssignment.assignee_id == new_assignee_id,
            )
        )
        if existing_for_user is not None:
            raise_api_error(
                409,
                "ASSIGNEE_ALREADY_ASSIGNED",
                "Người dùng này đã được giao trong công việc này.",
            )

        assignment.status = "cancelled"
        assignment.updated_at = now
        emit_assignment_cancelled(
            db,
            actor_id=user_id,
            workspace_id=task.workspace_id,
            task_id=task.id,
            assignment_id=assignment.id,
            assignee_id=assignment.assignee_id,
        )
        db.flush()
        _cascade_cancel_subtasks(
            db,
            actor_id=user_id,
            parent_assignment_ids=[assignment.id],
            now=now,
        )

        new_field_values: dict[str, Any] = {}
        if task.parent_assignment_id is not None:
            scope = resolve_task_field_scope(db, task.id, task.template_id)
            new_field_values = {
                key: value
                for key, value in old_draft.field_values.items()
                if key in scope.readonly_field_keys
            }

        new_draft = DocumentDraft(
            template_id=task.template_id,
            owner_id=new_assignee_id,
            title=old_draft.title,
            is_personal=False,
            field_values=new_field_values,
            version=1,
        )
        db.add(new_draft)
        db.flush()

        new_assignment = TaskAssignment(
            task_id=task.id,
            assignee_id=new_assignee_id,
            draft_id=new_draft.id,
            status="assigned",
        )
        db.add(new_assignment)
        db.flush()

        emit_assignment_created(
            db,
            actor_id=user_id,
            workspace_id=task.workspace_id,
            task_id=task.id,
            assignment_id=new_assignment.id,
            assignee_id=new_assignee_id,
        )

        old_assignee_name = db.scalar(
            select(User.display_name).where(User.id == assignment.assignee_id)
        )

        return ReassignResponse(
            cancelled_assignment=_to_assignment_view(
                assignment,
                task,
                assignee_display_name=old_assignee_name or "",
                now=now,
                viewer_id=user_id,
            ),
            new_assignment=_to_assignment_view(
                new_assignment,
                task,
                assignee_display_name=new_user.display_name,
                now=now,
                viewer_id=user_id,
            ),
        )
