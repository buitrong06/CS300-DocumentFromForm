from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.workspace_workflow import AssignmentEditorContext
from app.core.models import (
    DocumentDraft,
    DocumentTemplate,
    Task,
    TaskAssignment,
    TemplateField,
    User,
    WorkspaceMember,
)
from app.modules.drafts.schemas import (
    DraftEditorView,
    DraftSavePayload,
    DraftSummary,
    DraftView,
    RenameDraftRequest,
)
from app.modules.tasks.scope import TaskFieldScopeSet, resolve_task_field_scope
from app.modules.templates.lifecycle import (
    TemplateFieldView,
    fields_for_template,
    template_field_view,
)
from app.modules.validation.service import validate_draft, validate_field
from app.shared.errors import FieldError, raise_api_error


class DraftConflictError(Exception):
    pass


class DraftValidationError(ValueError):
    pass


@dataclass(frozen=True)
class AccessibleDraft:
    draft: DocumentDraft
    template: DocumentTemplate
    task: Task | None
    assignment: TaskAssignment | None
    scope: TaskFieldScopeSet | None


def create_personal_draft(
    db: Session, owner_id: int, template_id: int, title: str
) -> DocumentDraft | None:
    with db.begin():
        template = db.scalar(
            select(DocumentTemplate)
            .where(
                DocumentTemplate.id == template_id,
                DocumentTemplate.owner_id == owner_id,
                DocumentTemplate.status == "published",
                DocumentTemplate.is_one_off.is_(False),
            )
            .with_for_update()
        )
        if template is None:
            return None
        draft = DocumentDraft(
            template_id=template.id,
            owner_id=owner_id,
            title=title,
            is_personal=True,
            field_values={},
            version=1,
        )
        db.add(draft)
        db.flush()
        return draft


def get_owned_draft(
    db: Session, owner_id: int, draft_id: int, *, for_update: bool = False
) -> tuple[DocumentDraft, DocumentTemplate] | None:
    query = (
        select(DocumentDraft, DocumentTemplate)
        .join(DocumentTemplate, DocumentDraft.template_id == DocumentTemplate.id)
        .where(
            DocumentDraft.id == draft_id,
            DocumentDraft.owner_id == owner_id,
            DocumentDraft.deleted_at.is_(None),
        )
    )
    if for_update:
        query = query.with_for_update(of=DocumentDraft)
    return db.execute(query).one_or_none()


def resolve_accessible_draft(
    db: Session,
    user_id: int,
    draft_id: int,
    *,
    for_update: bool = False,
) -> AccessibleDraft | None:
    """Resolve personal or assigned Draft access; lock order is Task -> Assignment -> Draft."""
    row = db.execute(
        select(DocumentDraft, DocumentTemplate)
        .join(DocumentTemplate, DocumentDraft.template_id == DocumentTemplate.id)
        .where(
            DocumentDraft.id == draft_id,
            DocumentDraft.deleted_at.is_(None),
            select(User.id)
            .where(User.id == user_id, User.is_active.is_(True))
            .exists(),
        )
        .execution_options(populate_existing=True)
    ).one_or_none()
    if row is None:
        return None
    draft, template = row

    if draft.is_personal:
        if draft.owner_id != user_id:
            return None
        if for_update:
            locked = db.scalar(
                select(DocumentDraft)
                .where(DocumentDraft.id == draft_id, DocumentDraft.deleted_at.is_(None))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if locked is None:
                return None
            draft = locked
        return AccessibleDraft(
            draft=draft,
            template=template,
            task=None,
            assignment=None,
            scope=None,
        )

    assignment = db.scalar(
        select(TaskAssignment).where(TaskAssignment.draft_id == draft.id)
    )
    if assignment is None or assignment.assignee_id != user_id:
        return None

    task = db.scalar(select(Task).where(Task.id == assignment.task_id))
    if task is None:
        return None

    membership = db.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == task.workspace_id,
            WorkspaceMember.user_id == user_id,
        )
    )
    if membership is None:
        return None

    if for_update:
        locked_task = db.scalar(
            select(Task)
            .where(Task.id == task.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        locked_assignment = db.scalar(
            select(TaskAssignment)
            .where(TaskAssignment.id == assignment.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        locked_draft = db.scalar(
            select(DocumentDraft)
            .where(DocumentDraft.id == draft.id, DocumentDraft.deleted_at.is_(None))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if locked_task is None or locked_assignment is None or locked_draft is None:
            return None
        task = locked_task
        assignment = locked_assignment
        draft = locked_draft

    scope = resolve_task_field_scope(db, task.id, task.template_id)
    return AccessibleDraft(
        draft=draft,
        template=template,
        task=task,
        assignment=assignment,
        scope=scope,
    )


def list_personal_drafts(db: Session, owner_id: int) -> list[DraftSummary]:
    with db.begin():
        rows = db.execute(
            select(DocumentDraft, DocumentTemplate.name)
            .join(DocumentTemplate, DocumentDraft.template_id == DocumentTemplate.id)
            .where(
                DocumentDraft.owner_id == owner_id,
                DocumentDraft.is_personal,
                DocumentDraft.deleted_at.is_(None),
            )
            .order_by(DocumentDraft.updated_at.desc(), DocumentDraft.id.desc())
        )
        return [
            DraftSummary(
                id=draft.id,
                template_id=draft.template_id,
                template_name=template_name,
                title=draft.title,
                version=draft.version,
                created_at=draft.created_at,
                updated_at=draft.updated_at,
            )
            for draft, template_name in rows
        ]


def editor_view(
    db: Session,
    draft: DocumentDraft,
    template: DocumentTemplate,
    *,
    accessible: AccessibleDraft | None = None,
) -> DraftEditorView:
    fields = fields_for_template(db, template.id)
    scope = accessible.scope if accessible is not None else None
    task = accessible.task if accessible is not None else None
    assignment = accessible.assignment if accessible is not None else None

    if scope is not None and scope.is_scoped:
        visible_fields = [
            field for field in fields if field.id in scope.visible_field_ids
        ]
        editable_fields = [
            field for field in fields if field.id in scope.editable_field_ids
        ]
        visible_values = {
            key: str(value)
            for key, value in draft.field_values.items()
            if key in scope.visible_field_keys
        }
    else:
        visible_fields = fields
        editable_fields = fields
        visible_values = {key: str(value) for key, value in draft.field_values.items()}

    validation = validate_draft(draft, editable_fields)
    required = [field for field in editable_fields if field.is_required]
    unmet = {
        finding.field_key
        for finding in validation.findings
        if finding.code.startswith(("required.", "type."))
    }
    required_complete = sum(field.field_key not in unmet for field in required)

    assignment_context: AssignmentEditorContext | None = None
    if task is not None and assignment is not None and scope is not None:
        assignment_context = AssignmentEditorContext(
            task_id=task.id,
            assignment_id=assignment.id,
            workspace_id=task.workspace_id,
            can_submit=(
                task.status == "active"
                and assignment.status not in ("approved", "cancelled")
            ),
            field_access=list(scope.field_access),
        )

    return DraftEditorView(
        draft=DraftView(
            id=draft.id,
            template_id=draft.template_id,
            title=draft.title,
            is_personal=draft.is_personal,
            field_values=visible_values,
            version=draft.version,
            updated_at=draft.updated_at,
        ),
        template_name=template.name,
        fields=[
            TemplateFieldView.model_validate(template_field_view(field))
            for field in visible_fields
        ],
        validation=validation,
        required_complete=required_complete,
        required_total=len(required),
        assignment_context=assignment_context,
    )


def get_editor_view(
    db: Session, owner_id: int, draft_id: int
) -> DraftEditorView | None:
    with db.begin():
        accessible = resolve_accessible_draft(db, owner_id, draft_id)
        if accessible is None:
            return None
        return editor_view(
            db, accessible.draft, accessible.template, accessible=accessible
        )


def save_draft(
    db: Session, owner_id: int, draft_id: int, payload: DraftSavePayload
) -> DraftEditorView | None:
    with db.begin():
        accessible = resolve_accessible_draft(db, owner_id, draft_id, for_update=True)
        if accessible is None:
            return None
        draft = accessible.draft
        template = accessible.template
        assignment = accessible.assignment
        scope = accessible.scope

        if draft.version != payload.expected_version:
            raise DraftConflictError

        fields = fields_for_template(db, template.id)
        now = datetime.now(UTC)

        if scope is not None and scope.is_scoped:
            out_of_scope = sorted(
                set(payload.field_values) - set(scope.editable_field_keys)
            )
            if out_of_scope:
                raise_api_error(
                    422,
                    "FIELD_OUT_OF_SCOPE",
                    f"Các trường ngoài phạm vi chỉnh sửa: {', '.join(out_of_scope)}",
                    field_errors=[
                        FieldError(
                            field=key,
                            code="FIELD_OUT_OF_SCOPE",
                            message="Trường này không thuộc phạm vi chỉnh sửa của việc con.",
                        )
                        for key in out_of_scope
                    ],
                )
            editable_fields = [
                field for field in fields if field.id in scope.editable_field_ids
            ]
            validate_payload_fields(editable_fields, payload.field_values)
            merged_values = {
                key: value
                for key, value in draft.field_values.items()
                if key in scope.readonly_field_keys
            }
            merged_values.update(payload.field_values)
            draft.field_values = merged_values
        else:
            validate_payload_fields(fields, payload.field_values)
            draft.field_values = payload.field_values

        draft.version += 1
        draft.updated_at = now

        if assignment is not None and assignment.status in (
            "assigned",
            "revision_needed",
        ):
            assignment.status = "in_progress"
            assignment.updated_at = now

        db.flush()
        return editor_view(db, draft, template, accessible=accessible)


def rename_personal_draft(
    db: Session, owner_id: int, draft_id: int, payload: RenameDraftRequest
) -> DraftSummary | None:
    """Rename an active personal Draft owned by ``owner_id``."""
    with db.begin():
        row = db.execute(
            select(DocumentDraft, DocumentTemplate.name)
            .join(DocumentTemplate, DocumentDraft.template_id == DocumentTemplate.id)
            .where(
                DocumentDraft.id == draft_id,
                DocumentDraft.owner_id == owner_id,
                DocumentDraft.is_personal.is_(True),
                DocumentDraft.deleted_at.is_(None),
            )
            .with_for_update(of=DocumentDraft)
        ).one_or_none()
        if row is None:
            return None
        draft, template_name = row
        if (
            payload.expected_version is not None
            and draft.version != payload.expected_version
        ):
            raise DraftConflictError

        now = datetime.now(UTC)
        draft.title = payload.title
        draft.version += 1
        draft.updated_at = now
        db.flush()
        return DraftSummary(
            id=draft.id,
            template_id=draft.template_id,
            template_name=template_name,
            title=draft.title,
            version=draft.version,
            created_at=draft.created_at,
            updated_at=draft.updated_at,
        )


def soft_delete_personal_draft(db: Session, owner_id: int, draft_id: int) -> bool:
    """Soft-delete an active personal Draft owned by ``owner_id``."""
    with db.begin():
        draft = db.scalar(
            select(DocumentDraft)
            .where(
                DocumentDraft.id == draft_id,
                DocumentDraft.owner_id == owner_id,
                DocumentDraft.is_personal.is_(True),
                DocumentDraft.deleted_at.is_(None),
            )
            .with_for_update()
        )
        if draft is None:
            return False
        now = datetime.now(UTC)
        draft.deleted_at = now
        draft.updated_at = now
        db.flush()
        return True


def validate_payload_fields(
    fields: list[TemplateField], values: dict[str, str]
) -> None:
    field_by_key = {field.field_key: field for field in fields}
    unknown = sorted(set(values) - set(field_by_key))
    if unknown:
        raise DraftValidationError(f"Unknown Field keys: {', '.join(unknown)}")
    type_failures = [
        finding.message
        for field in fields
        for finding in validate_field(field, values.get(field.field_key)).copy()
        if finding.code.startswith("type.")
    ]
    if type_failures:
        raise DraftValidationError(" ".join(type_failures))
