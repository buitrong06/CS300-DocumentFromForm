# Local Demo Seed and Reset Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a development-only demo catalog (`python -m app.core.demo_seed`) and a guarded local reset (`python -m app.core.reset_dev`) so testers can walk Templates, Group B Tasks, Discussion, Apply, and Inbox without putting fixture rows into Alembic.

**Architecture:** Keep `app.core.seed` as the thin CI baseline. Demo seed loads `doan-tncs-hcm` through `resolve_sample`, publishes twenty curated uploaded-DOCX Templates through `FormGenerationStore` / `publish_template`, then writes Group B rows through existing Task, Subtask, Draft, Submission, Review, and Discussion services. Reset refuses non-development or non-local databases, rebuilds schema + local storage, then runs baseline seed and demo seed.

**Tech Stack:** Python 3.12, FastAPI modular monolith, SQLAlchemy 2.0, PostgreSQL 16, pytest, existing PA04 template lifecycle.

## Global Constraints

- Alembic stays schema-only. No new data migration and no edits to existing revisions (`0001`–`0007`).
- Keep `python -m app.core.seed` thin for CI. GitHub Actions still runs `alembic upgrade head && alembic check && python -m app.core.seed`.
- Add `python -m app.core.demo_seed` and `python -m app.core.reset_dev`. `demo_seed` requires baseline seed first and is idempotent.
- `reset_dev` runs only when `APP_ENV=development` AND the database host is `127.0.0.1` or `localhost`. Refuse `APP_ENV=production`. Change nothing on refusal.
- Demo library presets: `nd30-2020` and `doan-tncs-hcm` only. Load Đoàn via `resolve_sample` / sample YAML, not by copying YAML blocks by hand.
- Commit 20 `.docx` files under `docs/seed/templates/` with original filenames plus `README.md`. Skip `VB-02` (`.gdoc`) and `VB-03` (`.doc`).
- Curated Field lists per Template. Do not accept every detector proposal.
- Personas: `dev-user-001` admin of superior Workspace; `dev-user-003` Parent assignee + internal Workspace admin; `dev-user-002` Subtask assignee; `dev-user-004` Outsider.
- Two Workspaces; four Parent Tasks (`in_progress`, `submitted`, `revision_needed`, `approved`); one cross-workspace Subtask with field scope; submissions/reviews; Inbox events.
- Discussion: 2–3 shared-channel comments on one Parent Task, 2 private-channel comments, 1 real Field `@mention`.
- Apply: leave one approved Subtask Submission ready; do not pre-write `field_apply_logs`.
- Exactly 3 partially filled personal Drafts for `dev-user-001` on three different published PA02 Templates. Baseline seed still owns its one Tờ trình personal Draft.
- Duplicate corpus files `BM-03`/`VB-05` and `BM-05`/`VB-06` stay as separate Templates.
- Tests and E2E keep using `tests/fixtures/workspace_workflow.py`.
- Do not auto-reset on every `dev-up`. Do not seed production. Do not commit `apps/api/storage/`.
- Work on branch `feat/demo-seed`. Do not commit unless the project lead asks.
- Windows PowerShell: use `;` instead of bash `&&`.
- Canonical terms from `GLOSSARY.md`: FormattingPreset, DocumentTemplate, Field, DocumentDraft, Workspace, Task, Assignment, Subtask, Submission, Apply.

---

## File Structure

| Path | Responsibility |
| :--- | :--- |
| `docs/seed/templates/*.docx` | Twenty PA02 corpus files, original filenames |
| `docs/seed/templates/README.md` | File list, published Template name, ND30/BM/VB category |
| `docs/seed/templates/manifest.yaml` | Slug, name, SHA-256, curated `accept_labels` per file |
| `apps/api/app/core/demo_seed.py` | Idempotent demo catalog loader |
| `apps/api/app/core/reset_dev.py` | Guarded local wipe + migrate + baseline + demo seed |
| `apps/api/tests/form/test_demo_seed.py` | Idempotency, two presets, 20 published Templates, Group B visibility, outsider isolation |
| `apps/api/tests/form/test_reset_dev.py` | Reset refuses production and remote DB URLs |
| `README.md` | Local commands for seed / demo_seed / reset_dev |
| `docs/management/IMPLEMENTATION_STATUS.md` | Verified paths and passing tests only |
| `.local/dev-up.ps1` | Optional `-DemoSeed` switch after baseline; never auto-reset |

`apps/api/app/core/seed.py` stays the thin baseline. `tests/fixtures/workspace_workflow.py` is unchanged.

Stable catalog titles used by tests:

- Superior Workspace slug: `hcmus-admin` (baseline)
- Internal Workspace slug: `demo-doi-noi-bo`
- Parent Task titles: `Demo: tờ trình đang soạn`, `Demo: tờ trình chờ duyệt`, `Demo: tờ trình cần chỉnh`, `Demo: tờ trình đã duyệt`
- Subtask title: `Demo: điền kinh phí dự kiến`
- Personal Draft titles: `Demo nháp BM-01`, `Demo nháp VB-01`, `Demo nháp NĐ30-07`

---

### Task 1: Corpus files, README, and curated Field manifest

**Files:**
- Create: `docs/seed/templates/README.md`
- Modify: `docs/seed/templates/manifest.yaml`
- Keep: twenty `.docx` files already copied into `docs/seed/templates/`

**Interfaces:**
- Consumes: PA02 corpus filenames listed in the spec
- Produces: `manifest.yaml` with `version`, `templates[].file|slug|name|category|sha256|accept_labels`

- [ ] **Step 1: Confirm the twenty files exist and hashes match**

Run from repo root:

```powershell
Get-ChildItem "docs\seed\templates\*.docx" | Measure-Object | Select-Object Count
```

Expected: `Count` = 20. No `VB-02` or `VB-03`.

- [ ] **Step 2: Curate `accept_labels` so detector proposals are not accepted wholesale**

Keep the existing SHA-256 values. Change these lists:

- `BM-03` and `VB-05`: drop `nếu không có thì bỏ mục 4` (instructional leftover, not a fillable Field).
- `BM-06`: drop `goog_rdk_0` (bookmark artifact).
- `VB-04`: keep the current 8 labels; leave out both `Ngày, tháng, năm` proposals.
- `NĐ30-03`: drop the shorter duplicate `thực trạng bối cảnh`; keep `Trong thời gian qua, tình hình [thực trạng bối cảnh]`.

Every other accepted label stays as currently listed. Matching consumes labels in detector order so duplicate labels (`Đồng ý`, `] ngày`) still map to distinct Fields.

- [ ] **Step 3: Write `docs/seed/templates/README.md`**

```markdown
# PA02 demo Templates

Twenty `.docx` files from `CS300 Materials/PA02 — Kho văn bản mẫu`. `VB-02` (`.gdoc`) and `VB-03` (`.doc`) are omitted.

| File | Published Template name | Category |
| :--- | :--- | :--- |
| BM-01 - Đơn xin học bổng Bạn giúp Bạn (2024-2025).docx | Đơn xin học bổng Bạn giúp Bạn (2024-2025) | BM |
| BM-02 - Phiếu đăng ký nhận thông tin học tập sinh viên.docx | Phiếu đăng ký nhận thông tin học tập sinh viên | BM |
| BM-03 - Kế hoạch sinh hoạt Chi hội (mẫu).docx | Kế hoạch sinh hoạt Chi hội (mẫu) | BM |
| BM-04 - Đề án công trình thanh niên (2024-2025).docx | Đề án công trình thanh niên (2024-2025) | BM |
| BM-05 - Báo cáo kết quả công trình thanh niên (mẫu).docx | Báo cáo kết quả công trình thanh niên (mẫu) | BM |
| BM-06 - Biên bản Đại hội Chi hội (2024-2025).docx | Biên bản Đại hội Chi hội (2024-2025) | BM |
| NĐ30-01 - Mẫu Nghị quyết (tham khảo).docx | Mẫu Nghị quyết (tham khảo) | ND30 |
| NĐ30-02 - Mẫu Quyết định (tham khảo).docx | Mẫu Quyết định (tham khảo) | ND30 |
| NĐ30-03 - Mẫu Chỉ thị (tham khảo).docx | Mẫu Chỉ thị (tham khảo) | ND30 |
| NĐ30-04 - Mẫu Quy chế (tham khảo).docx | Mẫu Quy chế (tham khảo) | ND30 |
| NĐ30-05 - Mẫu Quy định (tham khảo).docx | Mẫu Quy định (tham khảo) | ND30 |
| NĐ30-06 - Mẫu Công văn (tham khảo).docx | Mẫu Công văn (tham khảo) | ND30 |
| NĐ30-07 - Mẫu Tờ trình (tham khảo).docx | Mẫu Tờ trình (tham khảo) | ND30 |
| NĐ30-08 - Mẫu Báo cáo (tham khảo).docx | Mẫu Báo cáo (tham khảo) | ND30 |
| NĐ30-09 - Mẫu Thông báo (tham khảo).docx | Mẫu Thông báo (tham khảo) | ND30 |
| NĐ30-10 - Mẫu Hướng dẫn (tham khảo).docx | Mẫu Hướng dẫn (tham khảo) | ND30 |
| VB-01 - Quyết định bổ nhiệm Phó Tổng Giám đốc (doanh nghiệp).docx | Quyết định bổ nhiệm Phó Tổng Giám đốc (doanh nghiệp) | VB |
| VB-04 - Tờ trình xin kinh phí mua sắm trang thiết bị.docx | Tờ trình xin kinh phí mua sắm trang thiết bị | VB |
| VB-05 - Kế hoạch sinh hoạt Chi hội (bản nguồn).docx | Kế hoạch sinh hoạt Chi hội (bản nguồn) | VB |
| VB-06 - Báo cáo kết quả công trình thanh niên (bản nguồn).docx | Báo cáo kết quả công trình thanh niên (bản nguồn) | VB |

`BM-03`/`VB-05` and `BM-05`/`VB-06` may be byte-identical. Both filenames stay published as separate Templates.
```

- [ ] **Step 4: Do not commit** (project lead did not ask).

---

### Task 2: Failing tests for reset guards and demo catalog

**Files:**
- Create: `apps/api/tests/form/test_reset_dev.py`
- Create: `apps/api/tests/form/test_demo_seed.py`
- Test: those two files (reuse `postgres_sessions` from `tests/form/conftest.py`)

**Interfaces:**
- Consumes: `seed_baseline_data`, `postgres_sessions`
- Produces: failing tests that import `assert_reset_allowed`, `seed_demo_data`

- [ ] **Step 1: Write reset-guard tests**

```python
import pytest

from app.core.config import Settings
from app.core.reset_dev import ResetRefused, assert_reset_allowed


def test_reset_refuses_production() -> None:
    settings = Settings(
        app_env="production",
        auth_dev_bypass=False,
        firebase_project_id="demo",
        database_url="postgresql+psycopg://postgres:postgres@127.0.0.1:5432/docfill",
    )
    with pytest.raises(ResetRefused, match="development"):
        assert_reset_allowed(settings)


def test_reset_refuses_remote_database_host() -> None:
    settings = Settings(
        app_env="development",
        database_url="postgresql+psycopg://postgres:postgres@db.example.com:5432/docfill",
    )
    with pytest.raises(ResetRefused, match="local"):
        assert_reset_allowed(settings)


def test_reset_allows_development_localhost() -> None:
    settings = Settings(
        app_env="development",
        database_url="postgresql+psycopg://postgres:postgres@localhost:5432/docfill",
    )
    assert_reset_allowed(settings)
```

- [ ] **Step 2: Run reset tests and confirm they fail because `reset_dev` is missing**

```powershell
.\.venv\Scripts\python.exe -m pytest tests/form/test_reset_dev.py -v
```

Expected: FAIL with `ModuleNotFoundError: app.core.reset_dev`.

- [ ] **Step 3: Write demo-seed tests**

```python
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


def test_demo_seed_requires_baseline(postgres_sessions: sessionmaker[Session], tmp_path: Path, monkeypatch: Any) -> None:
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

        preset_slugs = set(db.scalars(select(FormattingPreset.slug).where(FormattingPreset.is_builtin.is_(True))))
        assert preset_slugs == {"nd30-2020", "doan-tncs-hcm"}

        templates = list(
            db.scalars(
                select(DocumentTemplate).where(DocumentTemplate.slug.like("demo-pa02-%"))
            )
        )
        assert len(templates) == 20
        assert all(template.status == "published" for template in templates)
        for template in templates:
            assert template.source_artifact_id is not None
            artifact = db.get(FileArtifact, template.source_artifact_id)
            assert artifact is not None
            assert (storage_dir / artifact.storage_key).read_bytes().startswith(b"PK")
            assert template.slug != "demo-pa02-vb-04" or len(template.extraction_state["candidates"]) >= 8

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
        internal = db.scalar(select(Workspace).where(Workspace.slug == DEMO_INTERNAL_WORKSPACE_SLUG))
        assert superior is not None and internal is not None

        outsider_memberships = list(
            db.scalars(
                select(WorkspaceMember).where(WorkspaceMember.user_id == users["dev-user-004"].id)
            )
        )
        assert outsider_memberships == []

        parent_tasks = list(
            db.scalars(select(Task).where(Task.title.in_(DEMO_PARENT_TASK_TITLES.values())))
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
        scopes = list(db.scalars(select(TaskFieldScope).where(TaskFieldScope.task_id == subtask.id)))
        assert {scope.access_mode for scope in scopes} >= {"editable"}

        comments = list(db.scalars(select(TaskComment)))
        shared = [comment for comment in comments if comment.assignment_id is None]
        private = [comment for comment in comments if comment.assignment_id is not None]
        assert 2 <= len(shared) <= 3
        assert len(private) == 2
        assert any(comment.mentions for comment in comments)
```

- [ ] **Step 4: Run demo-seed tests and confirm they fail because `demo_seed` is missing**

```powershell
.\.venv\Scripts\python.exe -m pytest tests/form/test_demo_seed.py tests/form/test_reset_dev.py -v
```

Expected: FAIL with missing modules.

- [ ] **Step 5: Do not commit.**

---

### Task 3: Implement `reset_dev.py`

**Files:**
- Create: `apps/api/app/core/reset_dev.py`
- Test: `apps/api/tests/form/test_reset_dev.py`

**Interfaces:**
- Consumes: `Settings.app_env`, `Settings.database_url`, `Settings.storage_local_dir`
- Produces: `class ResetRefused(RuntimeError)`, `assert_reset_allowed(settings: Settings) -> None`, `reset_dev(settings: Settings | None = None) -> None`, `main()`

- [ ] **Step 1: Implement guards and rebuild**

```python
from __future__ import annotations

import shutil
from pathlib import Path
from urllib.parse import urlparse

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from app.core.config import Settings, get_settings
from app.core.db import SessionLocal
from app.core.demo_seed import seed_demo_data
from app.core.seed import seed_baseline_data

LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost"})


class ResetRefused(RuntimeError):
    """Raised when reset_dev is asked to touch a non-local or non-development database."""


def database_host(database_url: str) -> str:
    parsed = urlparse(database_url)
    return (parsed.hostname or "").lower()


def assert_reset_allowed(settings: Settings) -> None:
    if settings.app_env != "development":
        raise ResetRefused("reset_dev runs only when APP_ENV=development")
    host = database_host(settings.database_url)
    if host not in LOCAL_HOSTS:
        raise ResetRefused("reset_dev runs only against a local database host")


def _alembic_config() -> Config:
    api_root = Path(__file__).resolve().parents[2]
    config = Config(str(api_root / "alembic.ini"))
    config.set_main_option("script_location", str(api_root / "alembic"))
    return config


def reset_dev(settings: Settings | None = None) -> None:
    resolved = settings or get_settings()
    assert_reset_allowed(resolved)
    engine = create_engine(resolved.database_url)
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))
    engine.dispose()
    command.upgrade(_alembic_config(), "head")
    storage_dir = Path(resolved.storage_local_dir)
    if not storage_dir.is_absolute():
        storage_dir = Path(__file__).resolve().parents[2] / storage_dir
    if storage_dir.exists():
        shutil.rmtree(storage_dir)
    storage_dir.mkdir(parents=True, exist_ok=True)
    with SessionLocal() as session:
        seed_baseline_data(session)
        seed_demo_data(session)


def main() -> None:
    try:
        reset_dev()
    except ResetRefused as exc:
        raise SystemExit(str(exc)) from exc
    print("Reset local development database and storage, then seeded baseline + demo catalog.")


if __name__ == "__main__":
    main()
```

`reset_dev` tests only call `assert_reset_allowed`; they must not invoke `reset_dev()` against the developer database.

- [ ] **Step 2: Run reset tests**

```powershell
.\.venv\Scripts\python.exe -m pytest tests/form/test_reset_dev.py -v
```

Expected: PASS.

- [ ] **Step 3: Do not commit.**

---

### Task 4: Implement `demo_seed.py`

**Files:**
- Create: `apps/api/app/core/demo_seed.py`
- Test: `apps/api/tests/form/test_demo_seed.py`

**Interfaces:**
- Consumes: `seed_baseline_data` output users/workspace/preset; `docs/seed/templates/manifest.yaml`; `resolve_sample`; `create_uploaded_template` is not used because it keeps the analyzer UUID slug — instead analyze, set `generation.id` to the manifest slug, `FormGenerationStore.create_template`, `save_field_review` or in-place candidate accept, `publish_template`
- Produces: `seed_demo_data(session: Session) -> dict[str, int]` with keys `template_count`, `internal_workspace_id`, `subtask_id`; constants `DEMO_DRAFT_TITLES`, `DEMO_INTERNAL_WORKSPACE_SLUG`, `DEMO_PARENT_TASK_TITLES`, `DEMO_SUBTASK_TITLE`

Implementation outline (must follow this order):

1. Load users `dev-user-001`…`004`, baseline workspace `hcmus-admin`, builtin `nd30-2020`. If any is missing, raise `RuntimeError("Run python -m app.core.seed first")`.
2. Refuse `APP_ENV=production`.
3. Load `doan-tncs-hcm` if missing: read `docs/analysis-and-design/sample_presets/doan-tncs-hcm.yaml`, call `resolve_sample(sample, base)`, insert published builtin preset. Do not call `seed_sample_presets` (that loads all four sample files).
4. For each manifest row: if published slug exists with source artifact, skip. Else read bytes, fail with the filename if missing or SHA mismatch, `DocxAnalyzer().analyze`, set `generation.id = slug` and `generation.status = "ready"`, accept candidates whose labels appear in `accept_labels` (consume in order), reject the rest, require at least one accepted Field, persist with `FormGenerationStore.create_template(..., source_type=UPLOADED_DOCX, name=..., version=1)`, `publish_template(session, owner_id, template_id, storage=storage)`.
5. Ensure internal Workspace `demo-doi-noi-bo` created by `dev-user-003`; memberships: 003 admin+can_assign, 002 member.
6. Create four Parent Tasks on published `demo-pa02-vb-04` via `create_root_task` assigned to `dev-user-003`. Fill required/partial values with `save_draft`. Drive statuses:
   - in_progress: save draft only
   - submitted: save + `create_submission`
   - revision_needed: save + submit + `review_submission(..., revision_requested)`
   - approved: save + submit + `review_submission(..., approved)`
7. Create Subtask from the in_progress Parent Assignment into the internal Workspace, assignee `dev-user-002`, editable = money/`đồng (Bằng chữ` Field, readonly = `Tổng cộng` if present. Fill, submit, approve. Do not call Apply.
8. Discussion on the in_progress Parent Task: three shared comments (one with a Field mention using `CommentMentionInput`), two private comments on 003's assignment.
9. Create three personal Drafts for 001 on `demo-pa02-bm-01`, `demo-pa02-vb-01`, `demo-pa02-nd30-07` with partial `field_values`.
10. Idempotency: if all twenty published demo slugs exist and the internal workspace exists, return without duplicating Tasks/Drafts/comments.

Use application services so Inbox `activity_events` are emitted (`AssignmentCreated`, `SubmissionCreated`, `SubmissionApproved`, `RevisionRequested`, `TaskCommentCreated`).

`FormGenerationStore.create_template` opens `self.db.begin()`. Call `session.commit()` before store/publish/service calls that open their own transactions, matching `seed.py`.

- [ ] **Step 1: Implement `demo_seed.py` as specified above**

- [ ] **Step 2: Run demo-seed tests**

```powershell
.\.venv\Scripts\python.exe -m pytest tests/form/test_demo_seed.py tests/form/test_reset_dev.py tests/form/test_seeded_template.py -v
```

Expected: PASS.

- [ ] **Step 3: Do not commit.**

---

### Task 5: Docs and optional helper switch

**Files:**
- Modify: `README.md` after the Quick Start seed sentence
- Modify: `.local/dev-up.ps1` to add `[switch]$DemoSeed` that runs `python -m app.core.demo_seed` after baseline `-Seed`. Do not add auto-reset.
- Modify: `docs/management/IMPLEMENTATION_STATUS.md` only after verification passes

README addition:

```markdown
5. Start PostgreSQL with `docker compose up -d postgres`. From `apps/api/`, run `alembic upgrade head` and `python -m app.core.seed` to provision the local development account and sample records.
   For a richer local catalog, run `python -m app.core.demo_seed` after the baseline seed. To wipe leftover local data, run `python -m app.core.reset_dev` (`APP_ENV=development` and a localhost database only). Reset rebuilds schema and local storage, then runs baseline seed and demo seed.
```

- [ ] **Step 1: Update README and `dev-up.ps1`**
- [ ] **Step 2: Run backend verification from `apps/api`**

```powershell
.\.venv\Scripts\ruff.exe check .
.\.venv\Scripts\mypy.exe .
.\.venv\Scripts\python.exe -m pytest tests/form/test_demo_seed.py tests/form/test_reset_dev.py tests/form/test_seeded_template.py
.\.venv\Scripts\python.exe -m pytest
```

- [ ] **Step 3: Update `IMPLEMENTATION_STATUS.md` with verified paths and the actual pytest summary**
- [ ] **Step 4: Do not commit.**

---

## Spec coverage

| Spec requirement | Task |
| :--- | :--- |
| Alembic schema-only | Global Constraints; no migration files |
| Thin baseline seed / CI unchanged | Task 4 does not edit `seed.py` workflow |
| `demo_seed` + `reset_dev` commands | Tasks 3–4 |
| Reset guards | Task 2–3 |
| Two presets, Đoàn via resolver | Task 4 |
| Twenty docx + README | Task 1 |
| Curated Fields | Task 1 + 4 |
| Personas, two Workspaces, four Parent Tasks, Subtask, reviews, Inbox | Task 4 |
| Discussion + Field mention | Task 4 |
| Apply left unwritten | Task 4 |
| Three personal Drafts | Task 4 |
| Duplicate corpus files stay | Task 1 |
| Tests listed in spec | Task 2 |
| README commands | Task 5 |
| No auto-reset on dev-up | Task 5 |
