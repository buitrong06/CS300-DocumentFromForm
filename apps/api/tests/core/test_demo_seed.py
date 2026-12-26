from pathlib import Path
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.core.demo_seed import (
    DEMO_DRAFT_TITLES,
    DEMO_INTERNAL_WORKSPACE_SLUG,
    DEMO_PARENT_TASK_TITLES,
    DEMO_SUBTASK_TITLE,
    seed_demo_data,
)
from app.core.models import (
    DocumentDraft,
    DocumentTemplate,
    FieldApplyLog,
    FileArtifact,
    FormattingPreset,
    Task,
    TaskAssignment,
    TaskComment,
    TaskFieldScope,
    User,
    Workspace,
    WorkspaceMember,
)
from app.core.seed import seed_baseline_data


def _settings(tmp_path: Path) -> Settings:
    return Settings(
        auth_dev_bypass=True,
        storage_local_dir=str(tmp_path / "storage"),
        render_work_dir=str(tmp_path / "render"),
    )


def test_demo_seed_requires_baseline(
    postgres_sessions: sessionmaker[Session], tmp_path: Path, monkeypatch: Any
) -> None:
    monkeypatch.setattr("app.core.demo_seed.get_settings", lambda: _settings(tmp_path))
    with postgres_sessions() as db:
        try:
            seed_demo_data(db)
        except RuntimeError as exc:
            assert "python -m app.core.seed" in str(exc)
        else:
            raise AssertionError("demo seed must refuse a database without baseline users")


def test_demo_seed_is_idempotent_and_publishes_curated_catalog(
    postgres_sessions: sessionmaker[Session], tmp_path: Path, monkeypatch: Any
) -> None:
    settings = _settings(tmp_path)
    monkeypatch.setattr("app.core.seed.get_settings", lambda: settings)
    monkeypatch.setattr("app.core.demo_seed.get_settings", lambda: settings)
    storage_dir = tmp_path / "storage"

    with postgres_sessions() as db:
        seed_baseline_data(db)
        first = seed_demo_data(db)
        second = seed_demo_data(db)
        assert first["template_count"] == 20
        assert second["template_count"] == 20

        preset_slugs = set(
            db.scalars(select(FormattingPreset.slug).where(FormattingPreset.is_builtin.is_(True)))
        )
        assert preset_slugs == {"nd30-2020", "doan-tncs-hcm"}

        templates = list(
            db.scalars(select(DocumentTemplate).where(DocumentTemplate.slug.like("demo-pa02-%")))
        )
        assert len(templates) == 20
        assert all(template.status == "published" for template in templates)
        for template in templates:
            assert template.source_artifact_id is not None
            artifact = db.get(FileArtifact, template.source_artifact_id)
            assert artifact is not None
            assert (storage_dir / artifact.storage_key).read_bytes().startswith(b"PK")
            accepted = [
                candidate
                for candidate in (template.extraction_state or {}).get("candidates", [])
                if candidate.get("status") == "accepted"
            ]
            proposed_or_rejected = [
                candidate
                for candidate in (template.extraction_state or {}).get("candidates", [])
                if candidate.get("status") != "accepted"
            ]
            assert accepted
            if template.slug in {
                "demo-pa02-bm-03",
                "demo-pa02-bm-06",
                "demo-pa02-nd30-03",
                "demo-pa02-vb-04",
                "demo-pa02-vb-05",
            }:
                assert proposed_or_rejected

        owner = db.scalar(select(User).where(User.firebase_uid == "dev-user-001"))
        assert owner is not None
        demo_drafts = list(
            db.scalars(
                select(DocumentDraft).where(
                    DocumentDraft.owner_id == owner.id,
                    DocumentDraft.is_personal.is_(True),
                    DocumentDraft.title.in_(DEMO_DRAFT_TITLES),
                )
            )
        )
        assert len(demo_drafts) == 3
        assert len({draft.template_id for draft in demo_drafts}) == 3
        assert all(draft.field_values for draft in demo_drafts)

        apply_logs = db.scalar(select(func.count()).select_from(FieldApplyLog))
        assert apply_logs == 0


def test_demo_seed_group_b_visibility_and_outsider_isolation(
    postgres_sessions: sessionmaker[Session], tmp_path: Path, monkeypatch: Any
) -> None:
    settings = _settings(tmp_path)
    monkeypatch.setattr("app.core.seed.get_settings", lambda: settings)
    monkeypatch.setattr("app.core.demo_seed.get_settings", lambda: settings)

    with postgres_sessions() as db:
        seed_baseline_data(db)
        seed_demo_data(db)

        users = {
            user.firebase_uid: user
            for user in db.scalars(select(User).where(User.firebase_uid.like("dev-user-%")))
        }
        superior = db.scalar(select(Workspace).where(Workspace.slug == "hcmus-admin"))
        internal = db.scalar(
            select(Workspace).where(Workspace.slug == DEMO_INTERNAL_WORKSPACE_SLUG)
        )
        assert superior is not None and internal is not None

        outsider_memberships = list(
            db.scalars(
                select(WorkspaceMember).where(WorkspaceMember.user_id == users["dev-user-004"].id)
            )
        )
        assert outsider_memberships == []

        parent_tasks = list(
            db.scalars(select(Task).where(Task.title.in_(list(DEMO_PARENT_TASK_TITLES.values()))))
        )
        assert len(parent_tasks) == 4
        statuses = {
            assignment.status
            for assignment in db.scalars(
                select(TaskAssignment).where(
                    TaskAssignment.task_id.in_([task.id for task in parent_tasks]),
                    TaskAssignment.assignee_id == users["dev-user-003"].id,
                )
            )
        }
        assert statuses == {"in_progress", "submitted", "revision_needed", "approved"}

        subtask = db.scalar(select(Task).where(Task.title == DEMO_SUBTASK_TITLE))
        assert subtask is not None
        assert subtask.workspace_id == internal.id
        assert subtask.parent_assignment_id is not None
        scopes = list(
            db.scalars(select(TaskFieldScope).where(TaskFieldScope.task_id == subtask.id))
        )
        assert {scope.access_mode for scope in scopes} >= {"editable"}

        comments = list(db.scalars(select(TaskComment)))
        shared = [comment for comment in comments if comment.assignment_id is None]
        private = [comment for comment in comments if comment.assignment_id is not None]
        assert 2 <= len(shared) <= 3
        assert len(private) == 2
        assert any(comment.mentions for comment in comments)
