from __future__ import annotations

from contextlib import AbstractContextManager, nullcontext
from copy import deepcopy
from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import Field
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.contracts._base import ContractModel, EntityId
from app.contracts.workspace_workflow import (
    AssignmentStatus,
    AssignmentView,
    FieldAccessMode,
    TaskKind,
    TaskStatus,
    TaskSummary,
    WarningView,
)
from app.core.models import (
    DocumentDraft,
    DocumentTemplate,
    Task,
    TaskAssignment,
    TaskFieldScope,
    TemplateField,
    User,
    Workspace,
    WorkspaceMember,
)
from app.modules.notifications.events import emit_assignment_created, emit_task_assigned
from app.modules.tasks.access import AssignmentAccess, get_assignment_access
from app.modules.tasks.scope import resolve_task_field_scope
from app.modules.tasks.service import _validate_due_at
from app.modules.workspaces.policy import require_can_assign
from app.shared.errors import FieldError, raise_api_error
from app.shared.pagination import (
    DEFAULT_PAGE_LIMIT,
    MAX_PAGE_LIMIT,
    Page,
    build_page,
    decode_cursor,
)


class SubtaskFieldOption(ContractModel):
    template_field_id: EntityId
    field_key: str
    label: str
    allowed_access_modes: list[FieldAccessMode]


class SubtaskWorkspaceOption(ContractModel):
    id: EntityId
    name: str


class SiblingSubtaskOption(ContractModel):
    task_id: EntityId
    workspace_id: EntityId
    title: str
    editable_template_field_ids: list[EntityId]


class SubtaskOptionsResponse(ContractModel):
    fields: list[SubtaskFieldOption]
    workspaces: list[SubtaskWorkspaceOption]
    sibling_subtasks: list[SiblingSubtaskOption]
    parent_due_at: datetime | None = None


class CreateSubtaskRequest(ContractModel):
    workspace_id: EntityId
    title: str = Field(min_length=1, max_length=255)
    assignee_ids: list[EntityId]
    editable_template_field_ids: list[EntityId]
    readonly_template_field_ids: list[EntityId] = Field(default_factory=list)
    instructions: str | None = None
    due_at: datetime | None = None


class CreateSubtaskResponse(ContractModel):
    task: TaskSummary
    assignments: list[AssignmentView]
    warnings: list[WarningView]


def _tx(db: Session) -> AbstractContextManager[Any]:
    return nullcontext() if db.in_transaction() else db.begin()


def _require_parent_access(
    db: Session,
    user_id: int,
    parent_assignment_id: int,
    *,
    require_assignee: bool,
) -> AssignmentAccess:
    access = get_assignment_access(db, user_id, parent_assignment_id)
    if access is None:
        raise_api_error(404, "ASSIGNMENT_NOT_FOUND", "Không tìm thấy phân công.")
    if require_assignee and not access.is_assignee:
        raise_api_error(
            403,
            "NOT_ASSIGNMENT_ASSIGNEE",
            "Chỉ người được giao phân công mới có quyền tạo việc con.",
        )
    if not (access.is_assignee or access.is_assigner or access.is_workspace_admin):
        raise_api_error(404, "ASSIGNMENT_NOT_FOUND", "Không tìm thấy phân công.")
    return access


def _visible_subtask_filter(user_id: int) -> Any:
    """Filter Subtasks to those in a Workspace where the caller has active visibility."""
    return and_(
        WorkspaceMember.workspace_id == Task.workspace_id,
        WorkspaceMember.user_id == user_id,
        or_(
            Task.assigner_id == user_id,
            WorkspaceMember.role == "admin",
            select(TaskAssignment.id)
            .where(
                TaskAssignment.task_id == Task.id,
                TaskAssignment.assignee_id == user_id,
            )
            .exists(),
        ),
    )


def _to_task_summary(
    task: Task,
    workspace_name: str,
    template_name: str,
) -> TaskSummary:
    kind: TaskKind = "subtask" if task.parent_assignment_id is not None else "task"
    status_val: TaskStatus = "cancelled" if task.status == "cancelled" else "active"
    return TaskSummary(
        id=task.id,
        workspace_id=task.workspace_id,
        workspace_name=workspace_name,
        template_id=task.template_id,
        template_name=template_name,
        title=task.title,
        kind=kind,
        status=status_val,
        due_at=task.due_at,
        created_at=task.created_at,
    )


def list_subtasks(
    db: Session,
    user_id: int,
    parent_assignment_id: int,
    *,
    status: TaskStatus | None = None,
    cursor: str | None = None,
    limit: int = DEFAULT_PAGE_LIMIT,
) -> Page[TaskSummary]:
    """List Subtasks under parent_assignment_id visible to the caller."""
    bounded_limit = max(1, min(limit, MAX_PAGE_LIMIT))
    with _tx(db):
        _require_parent_access(db, user_id, parent_assignment_id, require_assignee=False)

        stmt = (
            select(Task, Workspace.name, DocumentTemplate.name)
            .join(Workspace, Workspace.id == Task.workspace_id)
            .join(DocumentTemplate, DocumentTemplate.id == Task.template_id)
            .join(WorkspaceMember, WorkspaceMember.workspace_id == Task.workspace_id)
            .where(
                Task.parent_assignment_id == parent_assignment_id,
                _visible_subtask_filter(user_id),
            )
        )
        if status is not None:
            stmt = stmt.where(Task.status == status)

        if cursor is not None:
            payload = decode_cursor(cursor)
            raw_created_at = payload.get("created_at")
            raw_id = payload.get("id")
            if not isinstance(raw_created_at, str) or not isinstance(raw_id, int):
                raise_api_error(422, "INVALID_CURSOR", "Con trỏ phân trang không hợp lệ.")
            try:
                cursor_dt = datetime.fromisoformat(raw_created_at)
            except ValueError:
                raise_api_error(422, "INVALID_CURSOR", "Con trỏ phân trang không hợp lệ.")
            stmt = stmt.where(
                or_(
                    Task.created_at < cursor_dt,
                    and_(Task.created_at == cursor_dt, Task.id < raw_id),
                )
            )

        rows = list(
            db.execute(
                stmt.order_by(Task.created_at.desc(), Task.id.desc()).limit(bounded_limit + 1)
            ).all()
        )
        summaries = [
            _to_task_summary(task, workspace_name, template_name)
            for task, workspace_name, template_name in rows
        ]
        return build_page(
            summaries,
            bounded_limit,
            cursor_for=lambda item: {"created_at": item.created_at.isoformat(), "id": item.id},
        )


def get_subtask_options(
    db: Session,
    user_id: int,
    parent_assignment_id: int,
) -> SubtaskOptionsResponse:
    """Return delegable field options, assignable workspaces, and active sibling subtasks."""
    with _tx(db):
        access = _require_parent_access(db, user_id, parent_assignment_id, require_assignee=True)
        parent_task = access.task

        parent_scope = resolve_task_field_scope(db, parent_task.id, parent_task.template_id)
        template_fields = {
            f.id: f
            for f in db.scalars(
                select(TemplateField).where(TemplateField.template_id == parent_task.template_id)
            )
        }

        field_options: list[SubtaskFieldOption] = []
        for item in parent_scope.field_access:
            tf = template_fields.get(item.template_field_id)
            if tf is None:
                continue
            allowed_modes: list[FieldAccessMode] = (
                ["editable", "readonly"] if item.access_mode == "editable" else ["readonly"]
            )
            field_options.append(
                SubtaskFieldOption(
                    template_field_id=tf.id,
                    field_key=tf.field_key,
                    label=tf.label,
                    allowed_access_modes=allowed_modes,
                )
            )

        ws_rows = db.execute(
            select(Workspace.id, Workspace.name)
            .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
            .where(
                WorkspaceMember.user_id == user_id,
                or_(WorkspaceMember.role == "admin", WorkspaceMember.can_assign.is_(True)),
            )
            .order_by(Workspace.name.asc(), Workspace.id.asc())
        ).all()
        workspaces = [SubtaskWorkspaceOption(id=ws_id, name=ws_name) for ws_id, ws_name in ws_rows]

        sibling_tasks = list(
            db.scalars(
                select(Task)
                .join(WorkspaceMember, WorkspaceMember.workspace_id == Task.workspace_id)
                .where(
                    Task.parent_assignment_id == parent_assignment_id,
                    Task.status == "active",
                    _visible_subtask_filter(user_id),
                )
                .order_by(Task.created_at.desc(), Task.id.desc())
            )
        )
        sibling_ids = [t.id for t in sibling_tasks]
        editable_by_task: dict[int, list[int]] = {tid: [] for tid in sibling_ids}
        if sibling_ids:
            scope_rows = db.execute(
                select(TaskFieldScope.task_id, TaskFieldScope.template_field_id)
                .where(
                    TaskFieldScope.task_id.in_(sibling_ids),
                    TaskFieldScope.access_mode == "editable",
                )
                .order_by(TaskFieldScope.template_field_id.asc())
            ).all()
            for st_id, tf_id in scope_rows:
                editable_by_task[st_id].append(tf_id)

        siblings = [
            SiblingSubtaskOption(
                task_id=t.id,
                workspace_id=t.workspace_id,
                title=t.title,
                editable_template_field_ids=editable_by_task.get(t.id, []),
            )
            for t in sibling_tasks
        ]

        return SubtaskOptionsResponse(
            fields=field_options,
            workspaces=workspaces,
            sibling_subtasks=siblings,
            parent_due_at=parent_task.due_at,
        )


def create_subtask(
    db: Session,
    user_id: int,
    parent_assignment_id: int,
    request: CreateSubtaskRequest,
) -> CreateSubtaskResponse:
    """Create a cross-workspace Subtask with monotonic scope narrowing and frozen readonly."""
    clean_title = request.title.strip()
    if not clean_title:
        raise_api_error(
            422,
            "INVALID_SUBTASK_TITLE",
            "Tiêu đề việc con không được để trống.",
            field_errors=[
                FieldError(
                    field="title",
                    code="required",
                    message="Tiêu đề việc con không được để trống.",
                )
            ],
        )
    _validate_due_at(request.due_at, datetime.now(UTC))

    with _tx(db):
        access = _require_parent_access(db, user_id, parent_assignment_id, require_assignee=True)

        # Lock parent hierarchy in strict order: Task -> Assignment -> Draft.
        parent_task = db.scalar(
            select(Task)
            .where(Task.id == access.task.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        parent_assignment = db.scalar(
            select(TaskAssignment)
            .where(TaskAssignment.id == parent_assignment_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if parent_task is None or parent_assignment is None:
            raise_api_error(404, "ASSIGNMENT_NOT_FOUND", "Không tìm thấy phân công.")
        parent_draft = db.scalar(
            select(DocumentDraft)
            .where(DocumentDraft.id == parent_assignment.draft_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if parent_draft is None:
            raise_api_error(404, "DRAFT_NOT_FOUND", "Không tìm thấy bản nháp gốc.")

        if parent_task.status == "cancelled" or parent_assignment.status == "cancelled":
            raise_api_error(
                409,
                "PARENT_ASSIGNMENT_CANCELLED",
                "Không thể tạo việc con từ công việc hoặc phân công đã hủy.",
            )

        require_can_assign(db, user_id, request.workspace_id)
        workspace = db.scalar(select(Workspace).where(Workspace.id == request.workspace_id))
        template = db.scalar(
            select(DocumentTemplate).where(DocumentTemplate.id == parent_task.template_id)
        )
        if workspace is None or template is None:
            raise_api_error(
                404, "RESOURCE_NOT_FOUND", "Không tìm thấy không gian làm việc hoặc mẫu."
            )

        # Validate assignee_ids: non-empty, unique, active members of target workspace_id.
        if not request.assignee_ids or len(set(request.assignee_ids)) != len(request.assignee_ids):
            raise_api_error(
                422,
                "INVALID_ASSIGNEE",
                "Danh sách người nhận việc phải hợp lệ và không trùng lặp.",
                field_errors=[
                    FieldError(
                        field="assignee_ids",
                        code="invalid_assignee",
                        message="Cần chọn ít nhất một người nhận hợp lệ và không trùng lặp.",
                    )
                ],
            )

        member_users = list(
            db.execute(
                select(User)
                .join(WorkspaceMember, WorkspaceMember.user_id == User.id)
                .where(
                    WorkspaceMember.workspace_id == request.workspace_id,
                    WorkspaceMember.user_id.in_(request.assignee_ids),
                    User.is_active.is_(True),
                )
            ).scalars()
        )
        users_by_id = {u.id: u for u in member_users}
        if len(users_by_id) != len(request.assignee_ids):
            raise_api_error(
                422,
                "INVALID_ASSIGNEE",
                "Tất cả người nhận phải là thành viên đang hoạt động "
                "trong không gian làm việc đích.",
                field_errors=[
                    FieldError(
                        field="assignee_ids",
                        code="invalid_assignee",
                        message=(
                            "Có người nhận không thuộc không gian làm việc đích "
                            "hoặc đã ngừng hoạt động."
                        ),
                    )
                ],
            )

        # Validate monotonic field scope narrowing (DEC-026).
        parent_scope = resolve_task_field_scope(db, parent_task.id, parent_task.template_id)
        editable_ids = request.editable_template_field_ids
        readonly_ids = request.readonly_template_field_ids

        if not editable_ids:
            raise_api_error(
                422,
                "INVALID_FIELD_SCOPE",
                "Việc con phải có ít nhất một trường được phép chỉnh sửa.",
                field_errors=[
                    FieldError(
                        field="editable_template_field_ids",
                        code="required",
                        message="Phải chọn ít nhất một trường chỉnh sửa.",
                    )
                ],
            )
        if len(set(editable_ids)) != len(editable_ids):
            raise_api_error(
                422,
                "INVALID_FIELD_SCOPE",
                "Danh sách trường chỉnh sửa chứa phần tử trùng lặp.",
                field_errors=[
                    FieldError(
                        field="editable_template_field_ids",
                        code="duplicate",
                        message="Không được lặp lại cùng một trường.",
                    )
                ],
            )
        if len(set(readonly_ids)) != len(readonly_ids):
            raise_api_error(
                422,
                "INVALID_FIELD_SCOPE",
                "Danh sách trường chỉ đọc chứa phần tử trùng lặp.",
                field_errors=[
                    FieldError(
                        field="readonly_template_field_ids",
                        code="duplicate",
                        message="Không được lặp lại cùng một trường.",
                    )
                ],
            )
        overlap_edit_ro = set(editable_ids) & set(readonly_ids)
        if overlap_edit_ro:
            raise_api_error(
                422,
                "INVALID_FIELD_SCOPE",
                "Một trường không thể vừa là chỉnh sửa vừa là chỉ đọc.",
                field_errors=[
                    FieldError(
                        field="readonly_template_field_ids",
                        code="disjoint_required",
                        message="Trường chỉnh sửa và trường chỉ đọc phải tách biệt.",
                    )
                ],
            )

        invalid_editable = set(editable_ids) - parent_scope.editable_field_ids
        if invalid_editable:
            raise_api_error(
                422,
                "INVALID_FIELD_SCOPE",
                "Không thể gán quyền chỉnh sửa cho trường chỉ đọc "
                "hoặc ngoài phạm vi công việc cha.",
                field_errors=[
                    FieldError(
                        field="editable_template_field_ids",
                        code="scope_escalation",
                        message="Có trường không nằm trong phạm vi chỉnh sửa của công việc cha.",
                    )
                ],
            )

        invalid_readonly = set(readonly_ids) - parent_scope.visible_field_ids
        if invalid_readonly:
            raise_api_error(
                422,
                "INVALID_FIELD_SCOPE",
                "Không thể chia sẻ trường nằm ngoài phạm vi công việc cha.",
                field_errors=[
                    FieldError(
                        field="readonly_template_field_ids",
                        code="out_of_scope",
                        message="Có trường không nằm trong phạm vi của công việc cha.",
                    )
                ],
            )

        # Compute non-blocking warnings (FIELD_OVERLAP & DUE_AFTER_PARENT).
        warnings: list[WarningView] = []
        active_siblings = list(
            db.scalars(
                select(Task)
                .join(WorkspaceMember, WorkspaceMember.workspace_id == Task.workspace_id)
                .where(
                    Task.parent_assignment_id == parent_assignment_id,
                    Task.status == "active",
                    _visible_subtask_filter(user_id),
                )
            )
        )
        if active_siblings:
            sibling_ids = [s.id for s in active_siblings]
            sibling_scope_rows = db.execute(
                select(TaskFieldScope.task_id, TaskFieldScope.template_field_id).where(
                    TaskFieldScope.task_id.in_(sibling_ids),
                    TaskFieldScope.access_mode == "editable",
                    TaskFieldScope.template_field_id.in_(editable_ids),
                )
            ).all()
            if sibling_scope_rows:
                overlapping_field_ids = sorted({tf_id for _, tf_id in sibling_scope_rows})
                overlapping_task_ids = sorted({st_id for st_id, _ in sibling_scope_rows})
                warnings.append(
                    WarningView(
                        code="FIELD_OVERLAP",
                        message=(
                            "Một số trường chỉnh sửa đang trùng với việc con khác đang hoạt động."
                        ),
                        template_field_ids=overlapping_field_ids,
                        task_ids=overlapping_task_ids,
                    )
                )

        if (
            request.due_at is not None
            and parent_task.due_at is not None
            and request.due_at > parent_task.due_at
        ):
            warnings.append(
                WarningView(
                    code="DUE_AFTER_PARENT",
                    message="Hạn hoàn thành của việc con muộn hơn hạn của công việc cha.",
                )
            )

        # Create the Subtask, field scopes, Assignments, isolated Drafts, and events.
        clean_instructions = (
            request.instructions.strip()
            if request.instructions is not None and request.instructions.strip()
            else None
        )
        subtask = Task(
            workspace_id=request.workspace_id,
            assigner_id=user_id,
            template_id=parent_task.template_id,
            parent_assignment_id=parent_assignment_id,
            title=clean_title,
            instructions=clean_instructions,
            due_at=request.due_at,
            status="active",
        )
        db.add(subtask)
        db.flush()

        for tf_id in editable_ids:
            db.add(
                TaskFieldScope(
                    task_id=subtask.id,
                    template_id=parent_task.template_id,
                    template_field_id=tf_id,
                    access_mode="editable",
                )
            )
        for tf_id in readonly_ids:
            db.add(
                TaskFieldScope(
                    task_id=subtask.id,
                    template_id=parent_task.template_id,
                    template_field_id=tf_id,
                    access_mode="readonly",
                )
            )

        readonly_key_rows = (
            list(
                db.scalars(
                    select(TemplateField.field_key).where(
                        TemplateField.template_id == parent_task.template_id,
                        TemplateField.id.in_(readonly_ids),
                    )
                )
            )
            if readonly_ids
            else []
        )
        frozen_readonly_values: dict[str, Any] = {
            key: deepcopy(parent_draft.field_values[key])
            for key in readonly_key_rows
            if key in parent_draft.field_values
        }

        now = datetime.now(UTC)
        assignment_views: list[AssignmentView] = []
        for assignee_id in request.assignee_ids:
            child_draft = DocumentDraft(
                template_id=parent_task.template_id,
                owner_id=assignee_id,
                title=clean_title,
                is_personal=False,
                field_values=deepcopy(frozen_readonly_values),
                version=1,
            )
            db.add(child_draft)
            db.flush()

            assignment = TaskAssignment(
                task_id=subtask.id,
                assignee_id=assignee_id,
                draft_id=child_draft.id,
                status="assigned",
            )
            db.add(assignment)
            db.flush()

            emit_assignment_created(
                db,
                actor_id=user_id,
                workspace_id=request.workspace_id,
                task_id=subtask.id,
                assignment_id=assignment.id,
                assignee_id=assignee_id,
            )

            assignee_user = users_by_id[assignee_id]
            assignment_status: Literal["assigned"] = "assigned"
            typed_status: AssignmentStatus = assignment_status
            is_overdue = subtask.due_at is not None and now > subtask.due_at
            assignment_views.append(
                AssignmentView(
                    id=assignment.id,
                    task_id=subtask.id,
                    assignee_id=assignee_id,
                    assignee_display_name=assignee_user.display_name,
                    status=typed_status,
                    overdue=is_overdue,
                    updated_at=assignment.updated_at,
                    draft_id=child_draft.id,
                    latest_submission_id=None,
                )
            )

        emit_task_assigned(
            db,
            actor_id=user_id,
            workspace_id=request.workspace_id,
            task_id=subtask.id,
            template_id=parent_task.template_id,
            kind="subtask",
        )
        db.flush()

        return CreateSubtaskResponse(
            task=_to_task_summary(subtask, workspace.name, template.name),
            assignments=assignment_views,
            warnings=warnings,
        )
