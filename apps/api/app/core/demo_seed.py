"""Development-only demo catalog loaded after the thin baseline seed.

Alembic stays schema-only. This module publishes the PA02 Template library,
the Đoàn FormattingPreset, and a small Group B walkthrough for the four
existing `dev-user-*` personas.
"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

import yaml
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.contracts.submissions import SubmissionCreateRequest
from app.contracts.templates import TemplateSourceType
from app.contracts.workspace_workflow import CommentMentionInput
from app.core.config import REPO_ROOT, Settings, get_settings
from app.core.models import (
    DocumentDraft,
    DocumentTemplate,
    FormattingPreset,
    Task,
    TaskAssignment,
    TemplateField,
    User,
    Workspace,
    WorkspaceMember,
)
from app.core.sample_presets import BASE_SLUG, load_sample_files, resolve_sample
from app.modules.drafts.schemas import DraftSavePayload
from app.modules.drafts.service import save_draft
from app.modules.submissions.schemas import ReviewCreateRequest
from app.modules.submissions.service import create_submission, review_submission
from app.modules.tasks.comments_service import create_comment
from app.modules.tasks.service import CreateTaskRequest, create_root_task
from app.modules.tasks.subtasks_service import CreateSubtaskRequest, create_subtask
from app.modules.templates.lifecycle import publish_template
from app.modules.templates.schemas import CandidateStatus
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.store import FormGenerationStore
from app.shared.storage import ObjectStore, get_object_store

SEED_TEMPLATE_DIR = REPO_ROOT / "docs" / "seed" / "templates"
MANIFEST_PATH = SEED_TEMPLATE_DIR / "manifest.yaml"
DEMO_DOAN_SLUG = "doan-tncs-hcm"
DEMO_INTERNAL_WORKSPACE_SLUG = "demo-doi-noi-bo"
DEMO_WORKFLOW_TEMPLATE_SLUG = "demo-pa02-vb-04"
DEMO_PARENT_TASK_TITLES = {
    "in_progress": "Demo: tờ trình đang soạn",
    "submitted": "Demo: tờ trình chờ duyệt",
    "revision_needed": "Demo: tờ trình cần chỉnh",
    "approved": "Demo: tờ trình đã duyệt",
}
DEMO_SUBTASK_TITLE = "Demo: điền kinh phí dự kiến"
DEMO_DRAFT_TITLES = ("Demo nháp BM-01", "Demo nháp VB-01", "Demo nháp NĐ30-07")
DEMO_DRAFT_TEMPLATE_SLUGS = ("demo-pa02-bm-01", "demo-pa02-vb-01", "demo-pa02-nd30-07")

_DEV_USERS = {
    "admin": "dev-user-001",
    "member_a": "dev-user-002",
    "member_b": "dev-user-003",
    "outsider": "dev-user-004",
}


class DemoSeedError(RuntimeError):
    pass


def assert_demo_seed_allowed(settings: Settings) -> None:
    if settings.app_env == "production":
        raise DemoSeedError("demo_seed refuses to run when APP_ENV=production")


def _mapping(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def load_template_manifest(path: Path = MANIFEST_PATH) -> list[dict[str, Any]]:
    if not path.is_file():
        raise DemoSeedError(f"Missing demo template manifest: {path}")
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    entries = data.get("templates") if isinstance(data, dict) else None
    if not isinstance(entries, list) or len(entries) != 20:
        raise DemoSeedError(f"Manifest at {path} must list exactly 20 templates")
    return entries


def _user_by_uid(session: Session, firebase_uid: str) -> User:
    user = session.scalar(select(User).where(User.firebase_uid == firebase_uid))
    if user is None:
        raise DemoSeedError("Baseline seed is missing; run `python -m app.core.seed` first")
    return user


def _require_baseline_preset(session: Session) -> FormattingPreset:
    preset = session.scalar(
        select(FormattingPreset).where(
            FormattingPreset.slug == BASE_SLUG,
            FormattingPreset.is_builtin.is_(True),
        )
    )
    if preset is None:
        raise DemoSeedError(
            "Baseline ND30 preset is missing; run `python -m app.core.seed` first"
        )
    return preset


def ensure_doan_preset(session: Session) -> FormattingPreset:
    existing = session.scalar(
        select(FormattingPreset).where(
            FormattingPreset.slug == DEMO_DOAN_SLUG,
            FormattingPreset.version == 1,
        )
    )
    if existing is not None:
        return existing
    base = _require_baseline_preset(session)
    owner = _user_by_uid(session, _DEV_USERS["admin"])
    for sample in load_sample_files():
        meta = _mapping(sample.get("meta"))
        if str(meta.get("id")) != DEMO_DOAN_SLUG:
            continue
        blocks = resolve_sample(sample, base)
        preset = FormattingPreset(
            slug=DEMO_DOAN_SLUG,
            version=1,
            name=str(meta.get("name", DEMO_DOAN_SLUG)),
            is_builtin=True,
            parent_preset_id=base.id,
            status="published",
            created_by=owner.id,
            **blocks,
        )
        session.add(preset)
        session.flush()
        return preset
    raise DemoSeedError(f"Sample preset YAML for {DEMO_DOAN_SLUG} was not found")


def _apply_accept_labels(generation: Any, accept_labels: list[str]) -> None:
    remaining = [label.strip() for label in accept_labels if label.strip()]
    accepted_any = False
    for candidate in generation.candidates:
        label = (candidate.label or "").strip()
        if label in remaining:
            candidate.status = CandidateStatus.ACCEPTED
            remaining.remove(label)
            accepted_any = True
        else:
            candidate.status = CandidateStatus.REJECTED
    if remaining:
        raise DemoSeedError(
            f"Curated labels missing from detector output for {generation.filename}: {remaining}"
        )
    if not accepted_any:
        raise DemoSeedError(
            f"No detector proposals matched the curated labels for {generation.filename}"
        )
    generation.status = "ready"


def _publish_manifest_template(
    session: Session,
    *,
    owner_id: int,
    entry: dict[str, Any],
    storage: ObjectStore,
) -> None:
    slug = str(entry["slug"])
    existing = session.scalar(
        select(DocumentTemplate).where(
            DocumentTemplate.slug == slug,
            DocumentTemplate.version == 1,
        )
    )
    if existing is not None and existing.status == "published":
        return

    filename = str(entry["file"])
    path = SEED_TEMPLATE_DIR / filename
    if not path.is_file():
        raise DemoSeedError(f"Committed demo template file is missing: {filename}")
    source = path.read_bytes()
    expected = str(entry.get("sha256", ""))
    digest = hashlib.sha256(source).hexdigest()
    if expected and digest != expected:
        raise DemoSeedError(f"SHA-256 mismatch for {filename}; refresh manifest.yaml")

    if existing is None:
        generation = DocxAnalyzer().analyze(source, filename)
        generation.id = slug
        _apply_accept_labels(generation, list(entry.get("accept_labels", [])))
        session.commit()
        FormGenerationStore(session, owner_id, storage).create_template(
            generation,
            source,
            source_type=TemplateSourceType.UPLOADED_DOCX,
            name=str(entry.get("name", path.stem)),
        )
        existing = session.scalar(
            select(DocumentTemplate).where(
                DocumentTemplate.owner_id == owner_id,
                DocumentTemplate.slug == slug,
                DocumentTemplate.version == 1,
            )
        )
    if existing is None:
        raise DemoSeedError(f"Demo template {slug} was not persisted")
    session.commit()
    if publish_template(session, owner_id, existing.id) is None:
        raise DemoSeedError(f"Demo template {slug} could not be published")


def seed_demo_templates(session: Session, owner_id: int, storage: ObjectStore) -> int:
    for entry in load_template_manifest():
        _publish_manifest_template(session, owner_id=owner_id, entry=entry, storage=storage)
    count = session.scalar(
        select(func.count())
        .select_from(DocumentTemplate)
        .where(
            DocumentTemplate.slug.like("demo-pa02-%"),
            DocumentTemplate.status == "published",
        )
    )
    return int(count or 0)


def _ensure_membership(
    session: Session,
    *,
    workspace_id: int,
    user_id: int,
    role: str,
    can_assign: bool,
) -> None:
    membership = session.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == user_id,
        )
    )
    if membership is None:
        session.add(
            WorkspaceMember(
                workspace_id=workspace_id,
                user_id=user_id,
                role=role,
                can_assign=can_assign,
            )
        )
        session.flush()


def seed_demo_workspaces(session: Session) -> Workspace:
    member_a = _user_by_uid(session, _DEV_USERS["member_a"])
    member_b = _user_by_uid(session, _DEV_USERS["member_b"])
    superior = session.scalar(select(Workspace).where(Workspace.slug == "hcmus-admin"))
    if superior is None:
        raise DemoSeedError("Baseline workspace hcmus-admin is missing")

    internal = session.scalar(
        select(Workspace).where(Workspace.slug == DEMO_INTERNAL_WORKSPACE_SLUG)
    )
    if internal is None:
        internal = Workspace(
            slug=DEMO_INTERNAL_WORKSPACE_SLUG,
            name="Đội nội bộ (Demo)",
            created_by=member_b.id,
        )
        session.add(internal)
        session.flush()

    _ensure_membership(
        session,
        workspace_id=internal.id,
        user_id=member_b.id,
        role="admin",
        can_assign=True,
    )
    _ensure_membership(
        session,
        workspace_id=internal.id,
        user_id=member_a.id,
        role="member",
        can_assign=False,
    )
    return internal


def _fields_by_label(session: Session, template_id: int) -> dict[str, TemplateField]:
    fields = list(
        session.scalars(
            select(TemplateField)
            .where(TemplateField.template_id == template_id)
            .order_by(TemplateField.display_order)
        )
    )
    by_label: dict[str, TemplateField] = {}
    for field in fields:
        by_label.setdefault(field.label, field)
    return by_label


def _sample_value(field: TemplateField) -> str:
    if field.field_type == "amount_of_money":
        return "15000000"
    if field.field_type == "date":
        return "2026-03-15"
    if field.field_type == "number":
        return "12"
    if field.field_type == "choice" and field.choice_options:
        first = field.choice_options[0]
        if isinstance(first, dict):
            return str(first.get("value") or first.get("label") or "Đạt")
        return str(first)
    return f"Nội dung mẫu cho {field.label}"


def _assignment_for_task(session: Session, task_id: int, assignee_id: int) -> TaskAssignment:
    assignment = session.scalar(
        select(TaskAssignment).where(
            TaskAssignment.task_id == task_id,
            TaskAssignment.assignee_id == assignee_id,
        )
    )
    if assignment is None:
        raise DemoSeedError(f"Assignment missing for task {task_id}")
    return assignment


def _fill_draft(session: Session, owner_id: int, draft_id: int, values: dict[str, str]) -> None:
    draft = session.get(DocumentDraft, draft_id)
    if draft is None:
        raise DemoSeedError(f"Draft {draft_id} is missing")
    session.commit()
    saved = save_draft(
        session,
        owner_id,
        draft_id,
        DraftSavePayload(expected_version=draft.version, field_values=values),
    )
    if saved is None:
        raise DemoSeedError(f"Could not save draft {draft_id}")


def _submit(session: Session, user_id: int, assignment: TaskAssignment) -> int:
    draft = session.get(DocumentDraft, assignment.draft_id)
    if draft is None:
        raise DemoSeedError("Assignment draft is missing")
    session.commit()
    created = create_submission(
        session,
        user_id,
        SubmissionCreateRequest(
            assignment_id=assignment.id,
            expected_draft_version=draft.version,
        ),
    )
    return created.submission.id


def _review(
    session: Session,
    reviewer_id: int,
    submission_id: int,
    decision: str,
    feedback: str,
) -> None:
    session.commit()
    review_submission(
        session,
        reviewer_id,
        submission_id,
        ReviewCreateRequest(decision=decision, feedback=feedback),
    )


def seed_demo_group_b(session: Session) -> None:
    marker = DEMO_PARENT_TASK_TITLES["in_progress"]
    if session.scalar(select(Task.id).where(Task.title == marker).limit(1)) is not None:
        return

    admin = _user_by_uid(session, _DEV_USERS["admin"])
    member_a = _user_by_uid(session, _DEV_USERS["member_a"])
    member_b = _user_by_uid(session, _DEV_USERS["member_b"])
    superior = session.scalar(select(Workspace).where(Workspace.slug == "hcmus-admin"))
    internal = session.scalar(
        select(Workspace).where(Workspace.slug == DEMO_INTERNAL_WORKSPACE_SLUG)
    )
    template = session.scalar(
        select(DocumentTemplate).where(
            DocumentTemplate.slug == DEMO_WORKFLOW_TEMPLATE_SLUG,
            DocumentTemplate.status == "published",
        )
    )
    if superior is None or internal is None or template is None:
        raise DemoSeedError("Demo workspaces or workflow Template are missing")

    fields = _fields_by_label(session, template.id)
    money = fields.get("đồng (Bằng chữ")
    total = fields.get("Tổng cộng")
    if money is None or total is None:
        raise DemoSeedError("VB-04 is missing the curated money or total Fields")

    parent_values = {
        field.field_key: _sample_value(field)
        for field in session.scalars(
            select(TemplateField).where(TemplateField.template_id == template.id)
        )
    }

    assignments: dict[str, TaskAssignment] = {}
    session.commit()
    for status_key, title in DEMO_PARENT_TASK_TITLES.items():
        created = create_root_task(
            session,
            admin.id,
            superior.id,
            CreateTaskRequest(
                template_id=template.id,
                title=title,
                assignee_ids=[member_b.id],
                instructions="Dữ liệu mẫu cho kiểm thử thủ công.",
            ),
        )
        assignment = _assignment_for_task(session, created.task.id, member_b.id)
        _fill_draft(session, member_b.id, assignment.draft_id, parent_values)
        assignment = _assignment_for_task(session, created.task.id, member_b.id)
        if status_key == "submitted":
            _submit(session, member_b.id, assignment)
        elif status_key == "revision_needed":
            submission_id = _submit(session, member_b.id, assignment)
            _review(
                session,
                admin.id,
                submission_id,
                "revision_requested",
                "Bổ sung căn cứ và số tiền trước khi trình lại.",
            )
        elif status_key == "approved":
            submission_id = _submit(session, member_b.id, assignment)
            _review(session, admin.id, submission_id, "approved", "Đã đủ hồ sơ.")
        assignments[status_key] = _assignment_for_task(session, created.task.id, member_b.id)

    parent_assignment = assignments["in_progress"]
    session.commit()
    created_subtask = create_subtask(
        session,
        member_b.id,
        parent_assignment.id,
        CreateSubtaskRequest(
            workspace_id=internal.id,
            title=DEMO_SUBTASK_TITLE,
            assignee_ids=[member_a.id],
            editable_template_field_ids=[money.id],
            readonly_template_field_ids=[total.id],
            instructions="Chỉ điền số tiền bằng chữ theo phạm vi được giao.",
        ),
    )
    subtask_assignment = _assignment_for_task(session, created_subtask.task.id, member_a.id)
    _fill_draft(
        session,
        member_a.id,
        subtask_assignment.draft_id,
        {money.field_key: "15000000"},
    )
    subtask_assignment = _assignment_for_task(session, created_subtask.task.id, member_a.id)
    subtask_submission_id = _submit(session, member_a.id, subtask_assignment)
    _review(
        session,
        member_b.id,
        subtask_submission_id,
        "approved",
        "Số liệu kinh phí đã khớp.",
    )

    mention_label = money.label
    mention_body = f"Nhờ xem lại @{mention_label} trước khi tổng hợp."
    mention_token = f"@{mention_label}"
    mention_offset = mention_body.index(mention_token)
    session.commit()
    create_comment(
        session,
        admin.id,
        parent_assignment.task_id,
        None,
        "Kênh chung: hoàn thiện tờ trình trước hạn.",
        [],
    )
    create_comment(
        session,
        member_b.id,
        parent_assignment.task_id,
        None,
        mention_body,
        [
            CommentMentionInput(
                offset=mention_offset,
                length=len(mention_token),
                type="field",
                id=money.id,
            )
        ],
    )
    create_comment(
        session,
        admin.id,
        parent_assignment.task_id,
        None,
        "Kênh chung: đã giao việc con cho đội nội bộ.",
        [],
    )
    create_comment(
        session,
        admin.id,
        parent_assignment.task_id,
        parent_assignment.id,
        "Kênh riêng: ưu tiên mục kinh phí.",
        [],
    )
    create_comment(
        session,
        member_b.id,
        parent_assignment.task_id,
        parent_assignment.id,
        "Kênh riêng: đã nhận việc, đang tổng hợp.",
        [],
    )


def seed_demo_personal_drafts(session: Session, owner_id: int) -> None:
    for title, slug in zip(DEMO_DRAFT_TITLES, DEMO_DRAFT_TEMPLATE_SLUGS, strict=True):
        template = session.scalar(
            select(DocumentTemplate).where(
                DocumentTemplate.slug == slug,
                DocumentTemplate.status == "published",
            )
        )
        if template is None:
            raise DemoSeedError(f"Published demo Template {slug} is missing")
        exists = session.scalar(
            select(DocumentDraft.id).where(
                DocumentDraft.owner_id == owner_id,
                DocumentDraft.template_id == template.id,
                DocumentDraft.is_personal.is_(True),
                DocumentDraft.title == title,
            )
        )
        if exists is not None:
            continue
        field = session.scalar(
            select(TemplateField)
            .where(TemplateField.template_id == template.id)
            .order_by(TemplateField.display_order)
        )
        if field is None:
            raise DemoSeedError(f"Demo Template {slug} has no Fields")
        session.add(
            DocumentDraft(
                template_id=template.id,
                owner_id=owner_id,
                title=title,
                is_personal=True,
                field_values={field.field_key: _sample_value(field)},
                version=1,
            )
        )
        session.flush()


def seed_demo_data(session: Session) -> dict[str, int]:
    settings = get_settings()
    assert_demo_seed_allowed(settings)
    _require_baseline_preset(session)
    owner = _user_by_uid(session, _DEV_USERS["admin"])
    _user_by_uid(session, _DEV_USERS["member_a"])
    _user_by_uid(session, _DEV_USERS["member_b"])
    _user_by_uid(session, _DEV_USERS["outsider"])
    storage = get_object_store(settings)

    ensure_doan_preset(session)
    session.commit()
    template_count = seed_demo_templates(session, owner.id, storage)
    internal = seed_demo_workspaces(session)
    session.commit()
    seed_demo_group_b(session)
    seed_demo_personal_drafts(session, owner.id)
    session.commit()

    subtask = session.scalar(select(Task).where(Task.title == DEMO_SUBTASK_TITLE))
    return {
        "template_count": template_count,
        "internal_workspace_id": internal.id,
        "subtask_id": 0 if subtask is None else subtask.id,
    }


def seed_demo_catalog(session: Session) -> dict[str, int]:
    return seed_demo_data(session)


def main() -> None:
    from app.core.db import SessionLocal

    with SessionLocal() as session:
        try:
            counts = seed_demo_data(session)
        except DemoSeedError as exc:
            raise SystemExit(str(exc)) from exc
        print("Seeded demo catalog:", counts)


if __name__ == "__main__":
    main()
