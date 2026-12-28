from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.validation import FindingKind, FindingStatus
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
from app.modules.drafts.rich_text import RichTextError, extract_editable_text
from app.modules.drafts.schemas import (
    CorrectionSuggestionsRequest,
    CorrectionSuggestionsView,
    DraftEditorView,
    DraftSavePayload,
    DraftSummary,
    DraftView,
    RenameDraftRequest,
    SemanticCheckRequest,
    SemanticCheckView,
)
from app.modules.llm.proofread_service import ProofreadingService
from app.modules.llm.schemas import (
    SEMANTIC_CHECK_RESULT_VERSION,
    ProofreadFieldTask,
    SemanticCriterionTask,
)
from app.modules.llm.service import SemanticVerificationService
from app.modules.tasks.scope import TaskFieldScopeSet, resolve_task_field_scope
from app.modules.templates.lifecycle import (
    TemplateFieldView,
    fields_for_template,
    template_field_view,
)
from app.modules.validation.service import validate_draft, validate_field, visible_text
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
        checklist_approved=template.checklist_approved,
        fields=[
            TemplateFieldView.model_validate(template_field_view(field))
            for field in visible_fields
        ],
        validation=validation,
        required_complete=required_complete,
        required_total=len(required),
        assignment_context=assignment_context,
        semantic_check=parse_semantic_check(
            draft,
            allowed_field_keys={field.field_key for field in editable_fields},
        ),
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


def parse_semantic_check(
    draft: DocumentDraft,
    *,
    allowed_field_keys: set[str] | None = None,
) -> SemanticCheckView | None:
    """Safely deserialize cached semantic check payload stored on document_drafts."""
    raw = draft.last_check_result
    if not isinstance(raw, dict):
        return None
    payload = dict(raw)
    result_version = payload.pop("result_version", None)
    try:
        view = SemanticCheckView.model_validate(
            {
                **payload,
                "cached": True,
                "is_stale": (
                    result_version != SEMANTIC_CHECK_RESULT_VERSION
                    or raw.get("draft_version") != draft.version
                ),
            }
        )
    except Exception:
        return None
    filtered_findings = [
        finding
        for finding in view.findings
        if finding.kind is FindingKind.SEMANTIC_CRITERION
        and finding.status is not FindingStatus.FAILED
        and (allowed_field_keys is None or finding.field_key in allowed_field_keys)
    ]
    return view.model_copy(update={"findings": filtered_findings})


def build_semantic_tasks(
    fields: list[TemplateField],
    field_values: dict[str, Any],
    *,
    field_keys: set[str] | None = None,
) -> list[SemanticCriterionTask]:
    """Build deduplicated SemanticCriterionTask items from editable draft fields."""
    tasks: list[SemanticCriterionTask] = []
    seen_pairs: set[tuple[str, str]] = set()
    for field in fields:
        if field_keys is not None and field.field_key not in field_keys:
            continue
        if not field.semantic_criteria:
            continue
        raw_value = field_values.get(field.field_key)
        try:
            text_value = visible_text(field.field_type, raw_value).strip()
        except RichTextError:
            continue
        if not text_value:
            continue
        for idx, item in enumerate(field.semantic_criteria):
            if not isinstance(item, dict):
                continue
            if item.get("check_at") not in (None, "draft"):
                continue
            criterion_text = item.get("description") or item.get("criterion")
            if not isinstance(criterion_text, str) or not criterion_text.strip():
                continue
            raw_id = item.get("id")
            base_id = str(raw_id).strip() if raw_id is not None and str(raw_id).strip() else (
                f"criterion_{idx}"
            )
            criterion_id = base_id
            suffix = 1
            while (field.field_key, criterion_id) in seen_pairs:
                criterion_id = f"{base_id}_{suffix}"
                suffix += 1
            seen_pairs.add((field.field_key, criterion_id))
            tasks.append(
                SemanticCriterionTask(
                    field_key=field.field_key,
                    label=field.label,
                    criterion_id=criterion_id,
                    criterion=criterion_text.strip(),
                    value=text_value,
                )
            )
    return tasks


def run_draft_semantic_check(
    db: Session,
    owner_id: int,
    draft_id: int,
    payload: SemanticCheckRequest,
    semantic_service: SemanticVerificationService,
) -> SemanticCheckView | None:
    """Run advisory semantic checks outside DB transactions and cache same-version results."""
    requested_keys = (
        {key.strip() for key in payload.field_keys if key.strip()}
        if payload.field_keys is not None
        else None
    )
    is_full_check = requested_keys is None

    # Short DB tx #1: read metadata, scope, plain-text values, and check cache.
    with db.begin():
        accessible = resolve_accessible_draft(db, owner_id, draft_id)
        if accessible is None:
            return None
        draft = accessible.draft
        template = accessible.template
        scope = accessible.scope
        all_fields = fields_for_template(db, template.id)
        editable_fields = (
            [field for field in all_fields if field.id in scope.editable_field_ids]
            if scope is not None and scope.is_scoped
            else all_fields
        )
        editable_keys = {field.field_key for field in editable_fields}
        expected_version = draft.version
        tasks = build_semantic_tasks(
            editable_fields,
            draft.field_values,
            field_keys=requested_keys,
        )
        cache_key = semantic_service.compute_cache_key(tasks)
        if is_full_check and not payload.force:
            cached = parse_semantic_check(draft, allowed_field_keys=editable_keys)
            if (
                cached is not None
                and not cached.is_stale
                and cached.cache_key == cache_key
            ):
                return cached

    # Outside DB transaction: run 4-tier LLM pipeline without holding locks.
    result = semantic_service.verify(tasks)
    checked_at = datetime.now(UTC)
    safe_findings = [
        finding
        for finding in result.findings
        if finding.kind is FindingKind.SEMANTIC_CRITERION
        and finding.status is not FindingStatus.FAILED
        and finding.field_key in editable_keys
    ]
    stored_payload: dict[str, Any] = {
        "result_version": SEMANTIC_CHECK_RESULT_VERSION,
        "draft_version": expected_version,
        "cache_key": result.cache_key,
        "provider": result.provider,
        "model": result.model,
        "guard_provider": result.guard_provider,
        "prompt_version": result.prompt_version,
        "checked_at": checked_at.isoformat(),
        "findings": [finding.model_dump(mode="json") for finding in safe_findings],
        "diagnostics": list(result.diagnostics),
    }

    is_stale = False
    if is_full_check and not result.has_incomplete_assessments:
        # Short DB tx #2: persist only complete checks if draft version did not advance.
        with db.begin():
            fresh = db.scalar(
                select(DocumentDraft)
                .where(DocumentDraft.id == draft_id, DocumentDraft.deleted_at.is_(None))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if fresh is None or fresh.version != expected_version:
                is_stale = True
            else:
                fresh.last_check_result = stored_payload
                db.flush()

    return SemanticCheckView(
        draft_version=expected_version,
        cache_key=result.cache_key,
        provider=result.provider,
        model=result.model,
        guard_provider=result.guard_provider,
        prompt_version=result.prompt_version,
        checked_at=checked_at,
        findings=safe_findings,
        diagnostics=list(result.diagnostics),
        cached=False,
        is_stale=is_stale,
    )


_PROOFREAD_FIELD_TYPES = frozenset({"short_text", "long_text"})


def _has_non_empty_theo_de_nghi(
    fields: list[TemplateField], field_values: dict[str, Any]
) -> bool:
    for other in fields:
        if other.field_key != "theo_de_nghi":
            continue
        try:
            return bool(visible_text(other.field_type, field_values.get("theo_de_nghi")).strip())
        except RichTextError:
            return False
    return False


def build_proofread_tasks(
    fields: list[TemplateField],
    field_values: dict[str, Any],
    *,
    field_keys: set[str] | None = None,
) -> list[ProofreadFieldTask]:
    """Build ProofreadFieldTask items from editable text Draft fields."""
    has_theo_de_nghi = _has_non_empty_theo_de_nghi(fields, field_values)
    tasks: list[ProofreadFieldTask] = []
    for field in fields:
        if field.field_type not in _PROOFREAD_FIELD_TYPES:
            continue
        if field_keys is not None and field.field_key not in field_keys:
            continue
        raw_value = field_values.get(field.field_key)
        try:
            editable_text = extract_editable_text(field.field_type, raw_value)
        except RichTextError:
            continue
        if not editable_text.strip():
            continue
        format_rules: list[str] = []
        for rule in field.automatic_rules:
            if not isinstance(rule, dict) or rule.get("rule_type") != "format":
                continue
            rule_val = rule.get("value")
            if not isinstance(rule_val, str) or not rule_val.strip():
                continue
            resolved = (
                "can_cu:semicolon_end"
                if field.field_key == "can_cu" and has_theo_de_nghi and rule_val == "can_cu"
                else rule_val.strip()
            )
            format_rules.append(resolved)
        tasks.append(
            ProofreadFieldTask(
                field_key=field.field_key,
                label=field.label,
                field_type=field.field_type,
                value=editable_text,
                format_rules=format_rules,
            )
        )
    return tasks


def run_draft_correction_suggestions(
    db: Session,
    owner_id: int,
    draft_id: int,
    payload: CorrectionSuggestionsRequest,
    proofreading_service: ProofreadingService,
) -> CorrectionSuggestionsView | None:
    """Run UC-A08 minor-fix proofreading outside DB transactions without mutating the Draft."""
    requested_keys = (
        {key.strip() for key in payload.field_keys if key.strip()}
        if payload.field_keys is not None
        else None
    )

    # Short DB tx #1: verify authorization, resolve editable scope, and extract text.
    with db.begin():
        accessible = resolve_accessible_draft(db, owner_id, draft_id)
        if accessible is None:
            return None
        draft = accessible.draft
        template = accessible.template
        scope = accessible.scope
        all_fields = fields_for_template(db, template.id)
        editable_fields = (
            [field for field in all_fields if field.id in scope.editable_field_ids]
            if scope is not None and scope.is_scoped
            else all_fields
        )
        editable_keys = {field.field_key for field in editable_fields}
        expected_version = draft.version
        tasks = build_proofread_tasks(
            editable_fields,
            draft.field_values,
            field_keys=requested_keys,
        )

    # Outside DB transaction: run deterministic rules + optional guarded LLM proofreader.
    result = proofreading_service.proofread(tasks)
    checked_at = datetime.now(UTC)
    safe_suggestions = [
        suggestion
        for suggestion in result.suggestions
        if suggestion.field_key in editable_keys
    ]

    # Short read-only DB tx #2: detect concurrent Draft edits without mutating the row.
    with db.begin():
        fresh_version = db.scalar(
            select(DocumentDraft.version)
            .where(DocumentDraft.id == draft_id, DocumentDraft.deleted_at.is_(None))
            .execution_options(populate_existing=True)
        )
        is_stale = fresh_version is None or fresh_version != expected_version

    return CorrectionSuggestionsView(
        draft_version=expected_version,
        provider=result.provider,
        model=result.model,
        guard_provider=result.guard_provider,
        prompt_version=result.prompt_version,
        llm_status=result.llm_status,
        checked_at=checked_at,
        suggestions=safe_suggestions,
        diagnostics=list(result.diagnostics),
        is_stale=is_stale,
    )
