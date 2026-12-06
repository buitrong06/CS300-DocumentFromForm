"""`UC-B06` manual Apply (DEC-010, DEC-017).

Two entry modes share one eligibility rule (`_eligible_sources`):

* Parent Assignee: target is the caller's own Assignment Draft; sources are approved
  Submissions of Subtasks delegated from that Assignment.
* Root Assigner: target is one of the caller's Personal Drafts with the same template;
  sources are approved Submissions on Root Tasks the caller created on that template.

Apply is always an explicit user action: it touches exactly one field of the target
Draft and never mutates source Submissions or any Assignment/Task status (DEC-010).
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any, NoReturn

from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from app.contracts.submissions import ApplyMode, ApplyRequest
from app.core.models import (
    DocumentDraft,
    FieldApplyLog,
    FieldApplySource,
    Submission,
    SubmissionReview,
    Task,
    TaskAssignment,
    TemplateField,
    User,
    WorkspaceMember,
)
from app.modules.submissions.apply_schemas import (
    ApplyContribution,
    ApplyFieldOption,
    ApplyOptions,
    ApplyResult,
    ApplyTargetDraft,
    ApplyTargetOption,
)
from app.modules.tasks.scope import resolve_task_field_scope
from app.modules.templates.lifecycle import fields_for_template
from app.modules.validation.service import validate_field
from app.shared.errors import FieldError, raise_api_error


def _target_not_found() -> NoReturn:
    raise_api_error(404, "APPLY_TARGET_NOT_FOUND", "Apply target not found.")


def _is_active_user(db: Session, user_id: int) -> bool:
    active = db.scalar(select(User.id).where(User.id == user_id, User.is_active.is_(True)))
    return active is not None


def _is_active_member(db: Session, user_id: int, workspace_id: int) -> bool:
    if not _is_active_user(db, user_id):
        return False
    return (
        db.scalar(
            select(WorkspaceMember.id).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == user_id,
            )
        )
        is not None
    )


def _eligible_sources(
    db: Session,
    user_id: int,
    *,
    template_id: int,
    parent_assignment_id: int | None,
    source_task_ids: Sequence[int] | None = None,
    submission_ids: Sequence[int] | None = None,
) -> list[Submission]:
    """Approved Submissions the caller may apply from (never reads Draft or Assignment state).

    `parent_assignment_id` set → Parent Assignee mode (Subtasks under that Assignment).
    `parent_assignment_id` None → Root Assigner mode (the caller's own Root Tasks).
    The caller must still be an active member of each source Task's Workspace.
    """
    stmt = (
        select(Submission)
        .join(Task, Task.id == Submission.task_id)
        .join(
            SubmissionReview,
            and_(
                SubmissionReview.submission_id == Submission.id,
                SubmissionReview.decision == "approved",
            ),
        )
        .join(
            WorkspaceMember,
            and_(
                WorkspaceMember.workspace_id == Task.workspace_id,
                WorkspaceMember.user_id == user_id,
            ),
        )
        .where(Task.template_id == template_id, Submission.template_id == template_id)
        .order_by(Submission.id.asc())
    )
    if parent_assignment_id is not None:
        stmt = stmt.where(Task.parent_assignment_id == parent_assignment_id)
    else:
        stmt = stmt.where(Task.parent_assignment_id.is_(None), Task.assigner_id == user_id)
    if source_task_ids is not None:
        stmt = stmt.where(Task.id.in_(set(source_task_ids)))
    if submission_ids is not None:
        stmt = stmt.where(Submission.id.in_(set(submission_ids)))
    return list(db.scalars(stmt))


def _build_fields(
    db: Session,
    draft: DocumentDraft,
    sources: Sequence[Submission],
    editable_field_ids: frozenset[int] | None,
) -> list[ApplyFieldOption]:
    current_values = draft.field_values or {}
    options: list[ApplyFieldOption] = []
    for field in fields_for_template(db, draft.template_id):
        if editable_field_ids is not None and field.id not in editable_field_ids:
            continue
        contributions = [
            ApplyContribution(
                submission_id=source.id,
                source_task_id=source.task_id,
                public_code=source.public_code,
                value=source.field_values_snapshot[field.field_key],
            )
            for source in sources
            if field.field_key in source.field_values_snapshot
        ]
        if not contributions:
            continue
        options.append(
            ApplyFieldOption(
                template_field_id=field.id,
                field_key=field.field_key,
                label=field.label,
                current_value=current_values.get(field.field_key),
                contributions=contributions,
            )
        )
    return options


def get_apply_options(
    db: Session,
    user_id: int,
    task_id: int,
    *,
    target_draft_id: int | None,
    source_task_ids: Sequence[int] | None,
) -> ApplyOptions:
    task = db.get(Task, task_id)
    if task is None or not _is_active_member(db, user_id, task.workspace_id):
        raise_api_error(404, "TASK_NOT_FOUND", "Task not found.")

    assignment = db.scalar(
        select(TaskAssignment).where(
            TaskAssignment.task_id == task.id, TaskAssignment.assignee_id == user_id
        )
    )

    if assignment is not None:
        if task.status == "cancelled" or assignment.status == "cancelled":
            raise_api_error(409, "ASSIGNMENT_CANCELLED", "This assignment was cancelled.")
        draft = db.get(DocumentDraft, assignment.draft_id)
        if draft is None or (target_draft_id is not None and target_draft_id != draft.id):
            raise_api_error(404, "APPLY_TARGET_NOT_FOUND", "Apply target not found.")
        scope = resolve_task_field_scope(db, task.id, task.template_id)
        sources = _eligible_sources(
            db,
            user_id,
            template_id=draft.template_id,
            parent_assignment_id=assignment.id,
            source_task_ids=source_task_ids,
        )
        return ApplyOptions(
            mode="parent_assignee",
            template_id=draft.template_id,
            target_draft=ApplyTargetDraft(
                id=draft.id, template_id=draft.template_id, version=draft.version
            ),
            targets=[],
            fields=_build_fields(db, draft, sources, scope.editable_field_ids),
        )

    if task.parent_assignment_id is None and task.assigner_id == user_id:
        personal_drafts = list(
            db.scalars(
                select(DocumentDraft)
                .where(
                    DocumentDraft.owner_id == user_id,
                    DocumentDraft.is_personal.is_(True),
                    DocumentDraft.deleted_at.is_(None),
                    DocumentDraft.template_id == task.template_id,
                )
                .order_by(DocumentDraft.updated_at.desc(), DocumentDraft.id.desc())
            )
        )
        chosen: DocumentDraft | None = None
        if target_draft_id is not None:
            chosen = next((item for item in personal_drafts if item.id == target_draft_id), None)
            if chosen is None:
                raise_api_error(404, "APPLY_TARGET_NOT_FOUND", "Apply target not found.")
        fields: list[ApplyFieldOption] = []
        if chosen is not None:
            sources = _eligible_sources(
                db,
                user_id,
                template_id=task.template_id,
                parent_assignment_id=None,
                source_task_ids=source_task_ids,
            )
            fields = _build_fields(db, chosen, sources, None)
        return ApplyOptions(
            mode="root_assigner",
            template_id=task.template_id,
            target_draft=(
                ApplyTargetDraft(
                    id=chosen.id, template_id=chosen.template_id, version=chosen.version
                )
                if chosen is not None
                else None
            ),
            targets=[
                ApplyTargetOption(id=item.id, title=item.title, version=item.version)
                for item in personal_drafts
            ],
            fields=fields,
        )

    # Admins and other non-participants get the same 404 as outsiders (DEC-026).
    raise_api_error(404, "TASK_NOT_FOUND", "Task not found.")


def _invalid_source(errors: list[FieldError]) -> None:
    raise_api_error(
        422,
        "INVALID_APPLY_SOURCE",
        "One or more source submissions cannot be applied to this field.",
        field_errors=errors,
    )


def apply_to_draft(db: Session, user_id: int, payload: ApplyRequest) -> ApplyResult:
    """Apply one field atomically under Task -> Assignment -> Draft lock order."""
    with db.begin():
        probe = db.execute(
            select(TaskAssignment.id, TaskAssignment.task_id).where(
                TaskAssignment.draft_id == payload.parent_draft_id
            )
        ).one_or_none()

        task: Task | None = None
        assignment: TaskAssignment | None = None
        if probe is not None:
            task = db.scalar(select(Task).where(Task.id == probe.task_id).with_for_update())
            assignment = db.scalar(
                select(TaskAssignment).where(TaskAssignment.id == probe.id).with_for_update()
            )
            if task is None or assignment is None or assignment.assignee_id != user_id:
                _target_not_found()

        draft = db.scalar(
            select(DocumentDraft)
            .where(
                DocumentDraft.id == payload.parent_draft_id,
                DocumentDraft.deleted_at.is_(None),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if draft is None:
            _target_not_found()
        if assignment is None and not (draft.is_personal and draft.owner_id == user_id):
            _target_not_found()

        if task is not None and assignment is not None:
            if not _is_active_member(db, user_id, task.workspace_id):
                _target_not_found()
            parent_status = (
                db.scalar(
                    select(TaskAssignment.status).where(
                        TaskAssignment.id == task.parent_assignment_id
                    )
                )
                if task.parent_assignment_id is not None
                else None
            )
            if (
                task.status == "cancelled"
                or assignment.status == "cancelled"
                or parent_status == "cancelled"
            ):
                raise_api_error(409, "ASSIGNMENT_CANCELLED", "This assignment was cancelled.")
        elif not _is_active_user(db, user_id):
            _target_not_found()

        if draft.version != payload.expected_parent_draft_version:
            raise_api_error(
                409,
                "DRAFT_VERSION_CONFLICT",
                "The target draft changed. Reload it and confirm the apply again.",
            )

        field = db.get(TemplateField, payload.target_template_field_id)
        if field is None or field.template_id != draft.template_id:
            raise_api_error(
                422, "FIELD_OUT_OF_SCOPE", "The target field does not belong to this draft."
            )
        if task is not None:
            scope = resolve_task_field_scope(db, task.id, task.template_id)
            if field.id not in scope.editable_field_ids:
                raise_api_error(
                    422, "FIELD_OUT_OF_SCOPE", "The target field is not editable on this draft."
                )

        eligible = {
            source.id: source
            for source in _eligible_sources(
                db,
                user_id,
                template_id=draft.template_id,
                parent_assignment_id=assignment.id if assignment is not None else None,
                submission_ids=payload.source_submission_ids,
            )
        }
        errors: list[FieldError] = []
        for index, source_id in enumerate(payload.source_submission_ids):
            source = eligible.get(source_id)
            if source is None:
                errors.append(
                    FieldError(
                        field=f"source_submission_ids[{index}]",
                        code="SOURCE_NOT_ELIGIBLE",
                        message="Source is missing, not approved, or outside your apply scope.",
                    )
                )
            elif field.field_key not in source.field_values_snapshot:
                errors.append(
                    FieldError(
                        field=f"source_submission_ids[{index}]",
                        code="SOURCE_MISSING_FIELD",
                        message="Source submission does not contain the target field.",
                    )
                )
        if errors:
            _invalid_source(errors)

        sources = [eligible[source_id] for source_id in payload.source_submission_ids]
        value = _resolve_value_after(payload, sources, field)

        values: dict[str, Any] = dict(draft.field_values or {})
        value_before = values.get(field.field_key)
        values[field.field_key] = value
        version_before = draft.version
        draft.field_values = values
        draft.version = version_before + 1
        draft.updated_at = datetime.now(UTC)

        log = FieldApplyLog(
            parent_draft_id=draft.id,
            target_template_field_id=field.id,
            parent_draft_version_before=version_before,
            parent_draft_version_after=draft.version,
            value_before=value_before,
            value_after=value,
            apply_mode=payload.apply_mode.value,
            applied_by=user_id,
        )
        db.add(log)
        db.flush()
        db.add_all(
            FieldApplySource(apply_log_id=log.id, source_submission_id=source.id)
            for source in sources
        )
        db.flush()
        return ApplyResult(
            draft_id=draft.id,
            draft_version=draft.version,
            field_key=field.field_key,
            value_after=value,
            apply_log_id=log.id,
        )


def _resolve_value_after(
    payload: ApplyRequest, sources: Sequence[Submission], field: TemplateField
) -> str:
    if payload.apply_mode == ApplyMode.DIRECT:
        if len(sources) != 1:
            _invalid_source(
                [
                    FieldError(
                        field="source_submission_ids",
                        code="DIRECT_NEEDS_ONE_SOURCE",
                        message="Direct apply requires exactly one source submission.",
                    )
                ]
            )
        # The server copies the approved snapshot value; the client's value_after is ignored.
        copied = sources[0].field_values_snapshot[field.field_key]
        if not isinstance(copied, str):
            _invalid_source(
                [
                    FieldError(
                        field="source_submission_ids[0]",
                        code="SOURCE_VALUE_NOT_TEXT",
                        message="Source value is not a text value and cannot be copied.",
                    )
                ]
            )
        value = str(copied)
        code = "INVALID_APPLY_SOURCE"
    else:
        if not isinstance(payload.value_after, str) or not payload.value_after.strip():
            raise_api_error(
                422,
                "INVALID_APPLY_VALUE",
                "value_after must be a non-empty string for combine and rewrite.",
                field_errors=[
                    FieldError(
                        field="value_after",
                        code="VALUE_NOT_TEXT",
                        message="Provide the final text for this field.",
                    )
                ],
            )
        value = payload.value_after
        code = "INVALID_APPLY_VALUE"

    # Same format gate the Draft editor applies on save (incl. rich-text JSON for long_text).
    failures = [
        finding.message
        for finding in validate_field(field, value)
        if finding.code.startswith("type.")
    ]
    if failures:
        raise_api_error(
            422,
            code,
            " ".join(failures),
            field_errors=[
                FieldError(field="value_after", code="VALUE_FORMAT", message=message)
                for message in failures
            ],
        )
    return value
