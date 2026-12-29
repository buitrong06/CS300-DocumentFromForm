from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, cast
from uuid import uuid4

from fastapi import status
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.contracts.submissions import SubmissionCreateRequest, SubmissionSnapshot
from app.contracts.validation import (
    FindingKind,
    FindingStatus,
    GateDecision,
    ValidationFinding,
    ValidationResult,
)
from app.contracts.workspace_workflow import (
    AssignmentStatus,
    AssignmentView,
    ReviewDecision,
    ReviewView,
    SubmissionCapabilities,
    SubmissionDetail,
)
from app.core.models import (
    DocumentDraft,
    Submission,
    SubmissionReview,
    Task,
    TaskAssignment,
    User,
    WorkspaceMember,
)
from app.modules.llm.schemas import SEMANTIC_CHECK_RESULT_VERSION
from app.modules.notifications.events import (
    emit_submission_created,
    emit_submission_reviewed,
)
from app.modules.submissions.queries import get_visible_submission
from app.modules.submissions.schemas import (
    ReviewCreateRequest,
    ReviewCreateResponse,
    SubmissionCreateResponse,
    SubmissionHistoryItem,
)
from app.modules.tasks.access import get_assignment_access
from app.modules.tasks.scope import resolve_task_field_scope
from app.modules.templates.lifecycle import fields_for_template
from app.modules.validation.service import validate_draft
from app.shared.errors import FieldError, raise_api_error
from app.shared.pagination import Page, build_page, decode_cursor


def _merge_cached_semantic_findings(
    validation: ValidationResult,
    draft: DocumentDraft,
    *,
    editable_field_keys: frozenset[str] | set[str],
) -> ValidationResult:
    """Attach same-version cached advisory AI findings without calling an LLM."""
    raw = draft.last_check_result
    if (
        not isinstance(raw, dict)
        or raw.get("result_version") != SEMANTIC_CHECK_RESULT_VERSION
        or raw.get("draft_version") != draft.version
    ):
        return validation
    raw_findings = raw.get("findings")
    if not isinstance(raw_findings, list) or not raw_findings:
        return validation
    advisory: list[ValidationFinding] = []
    for item in raw_findings:
        if not isinstance(item, dict):
            continue
        try:
            parsed = ValidationFinding.model_validate(item)
        except Exception:
            continue
        if (
            parsed.kind is FindingKind.SEMANTIC_CRITERION
            and parsed.status is not FindingStatus.FAILED
            and parsed.field_key in editable_field_keys
        ):
            advisory.append(parsed)
    if not advisory:
        return validation
    replaced_fields = {item.field_key for item in advisory}
    kept = [
        item
        for item in validation.findings
        if not (
            item.kind is FindingKind.SEMANTIC_CRITERION
            and item.field_key in replaced_fields
        )
    ]
    merged_findings = [*kept, *advisory]
    warning_codes = [
        item.code
        for item in merged_findings
        if item.status in {FindingStatus.WARNING, FindingStatus.UNCERTAIN}
        and item.code not in validation.gate.blocking_codes
    ]
    return validation.model_copy(
        update={
            "findings": merged_findings,
            "gate": validation.gate.model_copy(update={"warning_codes": warning_codes}),
        }
    )


def _normalize_verification_summary(
    raw: dict[str, Any],
    *,
    submission: Submission,
    draft_id_fallback: int,
) -> ValidationResult:
    if {
        "draft_id",
        "draft_version",
        "checked_field_keys",
        "findings",
        "gate",
    }.issubset(raw):
        return ValidationResult.model_validate(raw)

    raw_gate = raw.get("gate")
    gate_dict = raw_gate if isinstance(raw_gate, dict) else {}
    submit_allowed = bool(gate_dict.get("submit_allowed", True))
    final_export_allowed = bool(gate_dict.get("final_export_allowed", submit_allowed))
    blocking_codes = [str(item) for item in gate_dict.get("blocking_codes", [])]
    warning_codes = [str(item) for item in gate_dict.get("warning_codes", [])]
    raw_findings = raw.get("findings")
    findings = (
        [ValidationFinding.model_validate(item) for item in raw_findings]
        if isinstance(raw_findings, list)
        else []
    )
    return ValidationResult(
        draft_id=int(raw.get("draft_id", draft_id_fallback)),
        draft_version=int(raw.get("draft_version", submission.source_draft_version)),
        checked_field_keys=list(
            raw.get("checked_field_keys", list(submission.field_values_snapshot.keys()))
        ),
        findings=findings,
        gate=GateDecision(
            final_export_allowed=final_export_allowed,
            submit_allowed=submit_allowed,
            blocking_codes=blocking_codes,
            warning_codes=warning_codes,
        ),
    )


def _field_labels_for_snapshot(
    db: Session, template_id: int, field_values_snapshot: dict[str, Any]
) -> dict[str, str]:
    """Map each snapshotted field_key to its human-readable Field label."""
    labels = {
        field.field_key: field.label
        for field in fields_for_template(db, template_id)
        if field.label
    }
    return {
        key: labels.get(key, key)
        for key in field_values_snapshot.keys()
    }


def build_submission_snapshot(
    submission: Submission,
    *,
    draft_id_fallback: int = 1,
    field_labels: dict[str, str] | None = None,
) -> SubmissionSnapshot:
    return SubmissionSnapshot(
        id=submission.id,
        public_code=submission.public_code,
        task_id=submission.task_id,
        assignment_id=submission.assignment_id,
        submitted_by=submission.submitted_by,
        template_id=submission.template_id,
        source_draft_version=submission.source_draft_version,
        field_values_snapshot=dict(submission.field_values_snapshot),
        field_labels_snapshot=field_labels or {},
        verification_summary=_normalize_verification_summary(
            submission.verification_summary,
            submission=submission,
            draft_id_fallback=draft_id_fallback,
        ),
        created_at=submission.created_at,
    )


def build_review_view(review: SubmissionReview) -> ReviewView:
    return ReviewView(
        id=review.id,
        submission_id=review.submission_id,
        reviewer_id=review.reviewer_id,
        decision=cast(ReviewDecision, review.decision),
        feedback=review.feedback,
        created_at=review.created_at,
    )


def build_assignment_view(
    assignment: TaskAssignment,
    task: Task,
    *,
    assignee_display_name: str,
    viewer_id: int,
    now: datetime,
) -> AssignmentView:
    overdue = (
        task.status == "active"
        and task.due_at is not None
        and task.due_at < now
        and assignment.status not in ("approved", "cancelled")
    )
    can_access_draft = viewer_id == assignment.assignee_id
    can_access_submission = viewer_id in (task.assigner_id, assignment.assignee_id)
    return AssignmentView(
        id=assignment.id,
        task_id=assignment.task_id,
        assignee_id=assignment.assignee_id,
        assignee_display_name=assignee_display_name,
        status=cast(AssignmentStatus, assignment.status),
        overdue=overdue,
        updated_at=assignment.updated_at,
        draft_id=assignment.draft_id if can_access_draft else None,
        latest_submission_id=assignment.latest_submission_id if can_access_submission else None,
    )


def create_submission(
    db: Session,
    user_id: int,
    payload: SubmissionCreateRequest,
) -> SubmissionCreateResponse:
    """Execute UC-B04 Submit atomically under Task -> Assignment -> Draft lock order."""
    with db.begin():
        access = get_assignment_access(db, user_id, payload.assignment_id)
        if access is None or not (access.is_assigner or access.is_assignee):
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "ASSIGNMENT_NOT_FOUND",
                "Assignment not found.",
            )
        if not access.is_assignee:
            raise_api_error(
                status.HTTP_403_FORBIDDEN,
                "FORBIDDEN",
                "Only the assigned recipient may submit this assignment.",
            )

        # Strict lock ordering: Task -> TaskAssignment -> DocumentDraft
        task = db.scalar(
            select(Task)
            .where(Task.id == access.task.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        assignment = db.scalar(
            select(TaskAssignment)
            .where(TaskAssignment.id == access.assignment.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if task is None or assignment is None:
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "ASSIGNMENT_NOT_FOUND",
                "Assignment not found.",
            )
        draft = db.scalar(
            select(DocumentDraft)
            .where(DocumentDraft.id == assignment.draft_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if draft is None or assignment.assignee_id != user_id:
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "ASSIGNMENT_NOT_FOUND",
                "Assignment not found.",
            )

        membership = db.scalar(
            select(WorkspaceMember.id).where(
                WorkspaceMember.workspace_id == task.workspace_id,
                WorkspaceMember.user_id == user_id,
            )
        )
        assignee = db.get(User, user_id)
        if membership is None or assignee is None or not assignee.is_active:
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "ASSIGNMENT_NOT_FOUND",
                "Assignment not found.",
            )

        if task.status == "cancelled" or assignment.status == "cancelled":
            raise_api_error(
                status.HTTP_409_CONFLICT,
                "ASSIGNMENT_CANCELLED",
                "Cannot submit a cancelled task or assignment.",
            )
        if task.parent_assignment_id is not None:
            parent_status = db.scalar(
                select(TaskAssignment.status).where(
                    TaskAssignment.id == task.parent_assignment_id
                )
            )
            if parent_status == "cancelled":
                raise_api_error(
                    status.HTTP_409_CONFLICT,
                    "ASSIGNMENT_CANCELLED",
                    "Cannot submit when the parent assignment is cancelled.",
                )

        if assignment.status == "approved":
            raise_api_error(
                status.HTTP_409_CONFLICT,
                "ASSIGNMENT_ALREADY_APPROVED",
                "This assignment has already been approved.",
            )

        if draft.version != payload.expected_draft_version:
            raise_api_error(
                status.HTTP_409_CONFLICT,
                "DRAFT_VERSION_CONFLICT",
                "The draft changed before submission. Reload and try again.",
            )

        scope = resolve_task_field_scope(db, task.id, task.template_id)
        all_fields = fields_for_template(db, task.template_id)
        editable_fields = [
            field for field in all_fields if field.field_key in scope.editable_field_keys
        ]

        validation = validate_draft(draft, editable_fields)
        if not validation.gate.submit_allowed:
            raise_api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "SUBMISSION_BLOCKED",
                "Submission is blocked by validation errors.",
                validation=validation,
            )
        validation = _merge_cached_semantic_findings(
            validation,
            draft,
            editable_field_keys=scope.editable_field_keys,
        )

        snapshot_values = {
            key: value
            for key, value in draft.field_values.items()
            if key in scope.editable_field_keys
        }

        now = datetime.now(UTC)
        public_code = f"SUB-{now.year}-{uuid4().hex[:8].upper()}"

        submission = Submission(
            public_code=public_code,
            task_id=task.id,
            assignment_id=assignment.id,
            submitted_by=user_id,
            template_id=task.template_id,
            source_draft_version=draft.version,
            field_values_snapshot=snapshot_values,
            verification_summary=validation.model_dump(mode="json"),
            created_at=now,
        )
        db.add(submission)
        db.flush()

        assignment.latest_submission_id = submission.id
        assignment.status = "submitted"
        assignment.updated_at = now

        emit_submission_created(
            db,
            actor_id=user_id,
            workspace_id=task.workspace_id,
            task_id=task.id,
            assignment_id=assignment.id,
            submission_id=submission.id,
            public_code=submission.public_code,
            assigner_id=task.assigner_id,
        )
        db.flush()

        return SubmissionCreateResponse(
            submission=build_submission_snapshot(
                submission,
                draft_id_fallback=draft.id,
                field_labels=_field_labels_for_snapshot(db, task.template_id, snapshot_values),
            ),
            assignment=build_assignment_view(
                assignment,
                task,
                assignee_display_name=assignee.display_name,
                viewer_id=user_id,
                now=now,
            ),
        )


def list_assignment_submissions(
    db: Session,
    user_id: int,
    assignment_id: int,
    *,
    cursor: str | None,
    limit: int,
) -> Page[SubmissionHistoryItem]:
    """List immutable Submissions on an Assignment newest-first (UC-B05)."""
    with db.begin():
        access = get_assignment_access(db, user_id, assignment_id)
        if access is None or not (access.is_assigner or access.is_assignee):
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "ASSIGNMENT_NOT_FOUND",
                "Assignment not found.",
            )

        cursor_dt: datetime | None = None
        cursor_id: int | None = None
        if cursor is not None:
            parsed = decode_cursor(cursor)
            try:
                raw_dt = parsed["created_at"]
                raw_id = parsed["id"]
                if not isinstance(raw_dt, str) or isinstance(raw_id, bool):
                    raise ValueError("Invalid cursor fields")
                cursor_dt = datetime.fromisoformat(raw_dt)
                cursor_id = int(raw_id)
            except (KeyError, TypeError, ValueError):
                raise_api_error(
                    status.HTTP_422_UNPROCESSABLE_CONTENT,
                    "INVALID_CURSOR",
                    "Invalid pagination cursor.",
                )

        latest_id = access.assignment.latest_submission_id
        stmt = (
            select(Submission, SubmissionReview)
            .outerjoin(SubmissionReview, SubmissionReview.submission_id == Submission.id)
            .where(Submission.assignment_id == assignment_id)
        )
        if cursor_dt is not None and cursor_id is not None:
            stmt = stmt.where(
                or_(
                    Submission.created_at < cursor_dt,
                    and_(
                        Submission.created_at == cursor_dt,
                        Submission.id < cursor_id,
                    ),
                )
            )
        stmt = stmt.order_by(Submission.created_at.desc(), Submission.id.desc()).limit(limit + 1)
        rows = db.execute(stmt).all()

        items = [
            SubmissionHistoryItem(
                id=sub.id,
                public_code=sub.public_code,
                assignment_id=sub.assignment_id,
                source_draft_version=sub.source_draft_version,
                created_at=sub.created_at,
                is_latest=(sub.id == latest_id),
                review=build_review_view(rev) if rev is not None else None,
            )
            for sub, rev in rows
        ]
        return build_page(
            items,
            limit,
            cursor_for=lambda item: {
                "created_at": item.created_at.isoformat(),
                "id": item.id,
            },
        )


def get_submission_detail(
    db: Session,
    user_id: int,
    submission_id: int,
) -> SubmissionDetail:
    """Return full SubmissionDetail with role-specific capabilities (UC-B05)."""
    with db.begin():
        submission = get_visible_submission(db, user_id, submission_id)
        if submission is None:
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "SUBMISSION_NOT_FOUND",
                "Submission not found.",
            )

        task = db.get(Task, submission.task_id)
        assignment = db.get(TaskAssignment, submission.assignment_id)
        if task is None or assignment is None:
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "SUBMISSION_NOT_FOUND",
                "Submission not found.",
            )

        review = db.scalar(
            select(SubmissionReview).where(SubmissionReview.submission_id == submission.id)
        )
        is_latest = assignment.latest_submission_id == submission.id
        is_assigner = task.assigner_id == user_id
        can_review = (
            is_assigner
            and is_latest
            and review is None
            and task.status == "active"
            and assignment.status not in ("approved", "cancelled")
        )
        can_export = is_assigner

        return SubmissionDetail(
            submission=build_submission_snapshot(
                submission,
                draft_id_fallback=assignment.draft_id,
                field_labels=_field_labels_for_snapshot(
                    db, submission.template_id, submission.field_values_snapshot
                ),
            ),
            review=build_review_view(review) if review is not None else None,
            is_latest=is_latest,
            capabilities=SubmissionCapabilities(
                can_review=can_review,
                can_export=can_export,
            ),
        )


def review_submission(
    db: Session,
    user_id: int,
    submission_id: int,
    payload: ReviewCreateRequest,
) -> ReviewCreateResponse:
    """Record an Assigner Review on the latest Submission under row lock (UC-B05, DEC-010)."""
    normalized_feedback = payload.feedback.strip() if payload.feedback is not None else ""

    with db.begin():
        submission = get_visible_submission(db, user_id, submission_id)
        if submission is None:
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "SUBMISSION_NOT_FOUND",
                "Submission not found.",
            )

        # Strict lock ordering: Task -> TaskAssignment
        task = db.scalar(select(Task).where(Task.id == submission.task_id).with_for_update())
        assignment = db.scalar(
            select(TaskAssignment)
            .where(TaskAssignment.id == submission.assignment_id)
            .with_for_update()
        )
        if task is None or assignment is None:
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "SUBMISSION_NOT_FOUND",
                "Submission not found.",
            )

        membership = db.scalar(
            select(WorkspaceMember.id).where(
                WorkspaceMember.workspace_id == task.workspace_id,
                WorkspaceMember.user_id == user_id,
            )
        )
        if membership is None:
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "SUBMISSION_NOT_FOUND",
                "Submission not found.",
            )

        if task.assigner_id != user_id:
            raise_api_error(
                status.HTTP_403_FORBIDDEN,
                "FORBIDDEN",
                "Only the task assigner may review submissions.",
            )

        if payload.decision == "revision_requested" and not normalized_feedback:
            raise_api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "FEEDBACK_REQUIRED",
                "Feedback is required when requesting a revision.",
                field_errors=[
                    FieldError(
                        field="feedback",
                        code="FEEDBACK_REQUIRED",
                        message="Vui lòng nhập nhận xét yêu cầu chỉnh sửa.",
                    )
                ],
            )

        if task.status == "cancelled" or assignment.status == "cancelled":
            raise_api_error(
                status.HTTP_409_CONFLICT,
                "ASSIGNMENT_CANCELLED",
                "Cannot review a cancelled task or assignment.",
            )

        if submission.id != assignment.latest_submission_id:
            raise_api_error(
                status.HTTP_409_CONFLICT,
                "SUBMISSION_NOT_LATEST",
                "A newer submission exists. Reload and review the latest snapshot.",
            )

        existing_review = db.scalar(
            select(SubmissionReview.id).where(SubmissionReview.submission_id == submission.id)
        )
        if existing_review is not None:
            raise_api_error(
                status.HTTP_409_CONFLICT,
                "REVIEW_ALREADY_EXISTS",
                "This submission has already been reviewed.",
            )

        assignee = db.get(User, assignment.assignee_id)
        if assignee is None:
            raise_api_error(
                status.HTTP_404_NOT_FOUND,
                "SUBMISSION_NOT_FOUND",
                "Assignee record not found.",
            )

        now = datetime.now(UTC)
        review = SubmissionReview(
            submission_id=submission.id,
            assignment_id=assignment.id,
            reviewer_id=user_id,
            decision=payload.decision,
            feedback=normalized_feedback or None,
            created_at=now,
        )
        db.add(review)
        db.flush()

        assignment.status = (
            "approved" if payload.decision == "approved" else "revision_needed"
        )
        assignment.updated_at = now

        emit_submission_reviewed(
            db,
            actor_id=user_id,
            workspace_id=task.workspace_id,
            task_id=task.id,
            assignment_id=assignment.id,
            submission_id=submission.id,
            public_code=submission.public_code,
            assignee_id=assignment.assignee_id,
            review_id=review.id,
            decision=payload.decision,
        )
        db.flush()

        return ReviewCreateResponse(
            review=build_review_view(review),
            assignment=build_assignment_view(
                assignment,
                task,
                assignee_display_name=assignee.display_name,
                viewer_id=user_id,
                now=now,
            ),
        )
