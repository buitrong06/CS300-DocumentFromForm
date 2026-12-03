from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.schema import CreateSchema, DropSchema

from app.core.config import Settings, get_settings
from app.core.db import Base, get_db
from app.core.models import (
    DocumentDraft,
    DocumentTemplate,
    FormattingPreset,
    Submission,
    SubmissionReview,
    Task,
    TaskAssignment,
    TaskFieldScope,
    TemplateField,
    User,
    Workspace,
    WorkspaceMember,
)
from app.main import app


def auth_headers(user: User) -> dict[str, str]:
    """Build Authorization header for dev multi-user bypass (`Bearer dev:<firebase_uid>`)."""
    return {"Authorization": f"Bearer dev:{user.firebase_uid}"}


@dataclass(frozen=True)
class WorkflowScenario:
    # Identities
    admin: User
    assigner: User
    assignee_a: User
    assignee_b: User
    subtask_assignee: User
    outsider: User

    # Workspaces
    ws_superior: Workspace
    ws_internal: Workspace

    # Published template & 3 fields (readonly, editable, hidden on Subtask)
    template: DocumentTemplate
    field_readonly: TemplateField
    field_editable: TemplateField
    field_hidden: TemplateField

    # Root Task & two independent recipient assignments
    root_task: Task
    parent_assignment_a: TaskAssignment
    parent_draft_a: DocumentDraft
    assignment_b: TaskAssignment
    draft_b: DocumentDraft

    # Cross-workspace Subtask delegated by assignee_a into ws_internal
    subtask: Task
    subtask_assignment: TaskAssignment
    subtask_draft: DocumentDraft

    # Two historical submissions on subtask_assignment (#1 revision_requested, #2 approved/latest)
    sub_revision_requested: Submission
    sub_approved: Submission

    # Personal target draft owned by assigner with existing value for overwrite-warning tests
    assigner_personal_draft: DocumentDraft


def seed_workflow_scenario(db: Session) -> WorkflowScenario:
    """Seed the canonical Group B scenario described in WORKSPACE_WORKFLOW_CONTRACT.md."""
    now = datetime.now(UTC)

    admin = User(
        firebase_uid="ws-admin",
        email="admin@example.test",
        display_name="Admin An",
    )
    assigner = User(
        firebase_uid="ws-assigner",
        email="assigner@example.test",
        display_name="Trưởng ban Bình",
    )
    assignee_a = User(
        firebase_uid="ws-assignee-a",
        email="assignee-a@example.test",
        display_name="Phó ban Chi",
    )
    assignee_b = User(
        firebase_uid="ws-assignee-b",
        email="assignee-b@example.test",
        display_name="Phó ban Khánh",
    )
    subtask_assignee = User(
        firebase_uid="ws-subtask-user",
        email="subtask@example.test",
        display_name="Thành viên Dũng",
    )
    outsider = User(
        firebase_uid="ws-outsider",
        email="outsider@example.test",
        display_name="Người ngoài",
    )
    db.add_all([admin, assigner, assignee_a, assignee_b, subtask_assignee, outsider])
    db.flush()

    ws_superior = Workspace(slug="ban-to-chuc", name="Ban Tổ chức", created_by=admin.id)
    ws_internal = Workspace(slug="doi-kinh-phi", name="Đội Kinh phí", created_by=assignee_a.id)
    db.add_all([ws_superior, ws_internal])
    db.flush()

    db.add_all(
        [
            WorkspaceMember(
                workspace_id=ws_superior.id, user_id=admin.id, role="admin", can_assign=True
            ),
            WorkspaceMember(
                workspace_id=ws_superior.id, user_id=assigner.id, role="member", can_assign=True
            ),
            WorkspaceMember(
                workspace_id=ws_superior.id,
                user_id=assignee_a.id,
                role="member",
                can_assign=False,
            ),
            WorkspaceMember(
                workspace_id=ws_superior.id,
                user_id=assignee_b.id,
                role="member",
                can_assign=False,
            ),
            WorkspaceMember(
                workspace_id=ws_internal.id,
                user_id=assignee_a.id,
                role="admin",
                can_assign=True,
            ),
            WorkspaceMember(
                workspace_id=ws_internal.id,
                user_id=subtask_assignee.id,
                role="member",
                can_assign=False,
            ),
        ]
    )

    preset = FormattingPreset(
        slug="nd30-2020-fixture",
        version=1,
        name="Nghị định 30/2020 (Fixture)",
        is_builtin=True,
        status="published",
        created_by=assigner.id,
        core={},
        advanced={},
        document_types={"to_trinh": {}},
        unruled={},
        evidence={},
    )
    db.add(preset)
    db.flush()

    template = DocumentTemplate(
        owner_id=assigner.id,
        slug="to-trinh-kinh-phi",
        version=1,
        name="Tờ trình kinh phí",
        source_type="preset",
        preset_id=preset.id,
        document_type_key="to_trinh",
        status="published",
        published_at=now,
    )
    db.add(template)
    db.flush()

    field_readonly = TemplateField(
        template_id=template.id,
        field_key="ten_chuong_trinh",
        label="Tên chương trình",
        field_type="short_text",
        is_required=True,
        display_order=0,
    )
    field_editable = TemplateField(
        template_id=template.id,
        field_key="kinh_phi_du_kien",
        label="Kinh phí dự kiến",
        field_type="amount_of_money",
        is_required=True,
        display_order=1,
    )
    field_hidden = TemplateField(
        template_id=template.id,
        field_key="de_xuat_lanh_dao",
        label="Đề xuất trình lãnh đạo",
        field_type="long_text",
        is_required=True,
        display_order=2,
    )
    db.add_all([field_readonly, field_editable, field_hidden])
    db.flush()

    root_task = Task(
        workspace_id=ws_superior.id,
        assigner_id=assigner.id,
        template_id=template.id,
        title="Lập tờ trình kinh phí MHX",
        instructions="Hoàn thiện đầy đủ nội dung tờ trình.",
        due_at=now + timedelta(days=7),
        status="active",
    )
    db.add(root_task)
    db.flush()

    parent_draft_a = DocumentDraft(
        template_id=template.id,
        owner_id=assignee_a.id,
        title="Nháp của Chi",
        is_personal=False,
        field_values={
            "ten_chuong_trinh": "Chiến dịch MHX 2026",
            "kinh_phi_du_kien": "10000000",
        },
        version=2,
    )
    draft_b = DocumentDraft(
        template_id=template.id,
        owner_id=assignee_b.id,
        title="Nháp của Khánh",
        is_personal=False,
        field_values={"ten_chuong_trinh": "Chiến dịch MHX 2026"},
        version=1,
    )
    assigner_personal_draft = DocumentDraft(
        template_id=template.id,
        owner_id=assigner.id,
        title="Bản tổng hợp cá nhân của Bình",
        is_personal=True,
        field_values={"kinh_phi_du_kien": "9000000"},
        version=1,
    )
    db.add_all([parent_draft_a, draft_b, assigner_personal_draft])
    db.flush()

    parent_assignment_a = TaskAssignment(
        task_id=root_task.id,
        assignee_id=assignee_a.id,
        draft_id=parent_draft_a.id,
        status="in_progress",
    )
    assignment_b = TaskAssignment(
        task_id=root_task.id,
        assignee_id=assignee_b.id,
        draft_id=draft_b.id,
        status="assigned",
    )
    db.add_all([parent_assignment_a, assignment_b])
    db.flush()

    subtask = Task(
        workspace_id=ws_internal.id,
        assigner_id=assignee_a.id,
        template_id=template.id,
        parent_assignment_id=parent_assignment_a.id,
        title="Tính mục kinh phí dự kiến",
        instructions="Chỉ điền mục kinh phí dự kiến theo chương trình đã chia sẻ.",
        due_at=now + timedelta(days=3),
        status="active",
    )
    db.add(subtask)
    db.flush()

    db.add_all(
        [
            TaskFieldScope(
                task_id=subtask.id,
                template_id=template.id,
                template_field_id=field_readonly.id,
                access_mode="readonly",
            ),
            TaskFieldScope(
                task_id=subtask.id,
                template_id=template.id,
                template_field_id=field_editable.id,
                access_mode="editable",
            ),
        ]
    )

    subtask_draft = DocumentDraft(
        template_id=template.id,
        owner_id=subtask_assignee.id,
        title="Nháp việc con của Dũng",
        is_personal=False,
        field_values={
            "ten_chuong_trinh": "Chiến dịch MHX 2026",
            "kinh_phi_du_kien": "15000000",
        },
        version=3,
    )
    db.add(subtask_draft)
    db.flush()

    subtask_assignment = TaskAssignment(
        task_id=subtask.id,
        assignee_id=subtask_assignee.id,
        draft_id=subtask_draft.id,
        status="approved",
    )
    db.add(subtask_assignment)
    db.flush()

    # DEC-026: Subtask submission snapshots store editable fields only (never readonly).
    sub_revision_requested = Submission(
        public_code="SUB-2026-0001",
        task_id=subtask.id,
        assignment_id=subtask_assignment.id,
        submitted_by=subtask_assignee.id,
        template_id=template.id,
        source_draft_version=2,
        field_values_snapshot={"kinh_phi_du_kien": "12000000"},
        verification_summary={"gate": {"submit_allowed": True}},
        created_at=now - timedelta(hours=2),
    )
    sub_approved = Submission(
        public_code="SUB-2026-0002",
        task_id=subtask.id,
        assignment_id=subtask_assignment.id,
        submitted_by=subtask_assignee.id,
        template_id=template.id,
        source_draft_version=3,
        field_values_snapshot={"kinh_phi_du_kien": "15000000"},
        verification_summary={"gate": {"submit_allowed": True}},
        created_at=now - timedelta(hours=1),
    )
    db.add_all([sub_revision_requested, sub_approved])
    db.flush()

    subtask_assignment.latest_submission_id = sub_approved.id

    db.add_all(
        [
            SubmissionReview(
                submission_id=sub_revision_requested.id,
                assignment_id=subtask_assignment.id,
                reviewer_id=assignee_a.id,
                decision="revision_requested",
                feedback="Cần bổ sung chi phí in ấn.",
            ),
            SubmissionReview(
                submission_id=sub_approved.id,
                assignment_id=subtask_assignment.id,
                reviewer_id=assignee_a.id,
                decision="approved",
                feedback="Đã đủ số liệu.",
            ),
        ]
    )
    db.flush()

    return WorkflowScenario(
        admin=admin,
        assigner=assigner,
        assignee_a=assignee_a,
        assignee_b=assignee_b,
        subtask_assignee=subtask_assignee,
        outsider=outsider,
        ws_superior=ws_superior,
        ws_internal=ws_internal,
        template=template,
        field_readonly=field_readonly,
        field_editable=field_editable,
        field_hidden=field_hidden,
        root_task=root_task,
        parent_assignment_a=parent_assignment_a,
        parent_draft_a=parent_draft_a,
        assignment_b=assignment_b,
        draft_b=draft_b,
        subtask=subtask,
        subtask_assignment=subtask_assignment,
        subtask_draft=subtask_draft,
        sub_revision_requested=sub_revision_requested,
        sub_approved=sub_approved,
        assigner_personal_draft=assigner_personal_draft,
    )


@pytest.fixture
def workflow_sessions() -> Iterator[sessionmaker[Session]]:
    schema = f"group_b_test_{uuid4().hex}"
    engine = create_engine(
        get_settings().database_url,
        connect_args={"options": f"-csearch_path={schema}", "connect_timeout": 3},
    )
    with engine.begin() as connection:
        connection.execute(CreateSchema(schema))
        Base.metadata.create_all(connection)
    try:
        yield sessionmaker(engine, autoflush=False, expire_on_commit=False)
    finally:
        with engine.begin() as connection:
            connection.execute(DropSchema(schema, cascade=True))
        engine.dispose()


@pytest.fixture
def workflow_scenario(workflow_sessions: sessionmaker[Session]) -> WorkflowScenario:
    with workflow_sessions.begin() as db:
        return seed_workflow_scenario(db)


@pytest.fixture
def workflow_client(
    workflow_sessions: sessionmaker[Session],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Iterator[TestClient]:
    """FastAPI TestClient backed by an isolated PostgreSQL schema with dev bypass enabled."""

    def test_db() -> Iterator[Session]:
        with workflow_sessions() as db:
            yield db

    def test_settings() -> Settings:
        return Settings(
            auth_dev_bypass=True,
            storage_local_dir=str(tmp_path / "storage"),
            render_service_url="",
            render_timeout_seconds=60,
        )

    overrides: dict[Any, Any] = app.dependency_overrides
    monkeypatch.setitem(overrides, get_db, test_db)
    monkeypatch.setitem(overrides, get_settings, test_settings)
    with TestClient(app) as http:
        yield http
    app.dependency_overrides.clear()
