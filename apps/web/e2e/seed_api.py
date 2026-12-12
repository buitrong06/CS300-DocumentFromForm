"""Start the API for Playwright E2E runs against a freshly seeded throwaway database.

Run from `apps/api` (Playwright's `webServer` does this):
    .venv/bin/python ../web/e2e/seed_api.py

It DROPS and recreates every table in `E2E_DATABASE_URL`, so the database name must end with
`e2e`. It seeds the canonical Group B scenario (tests/fixtures/workspace_workflow.py), one extra
approved Root-Task Submission, 10 notification-worthy events and 30 shared comments, then serves
the app with dev auth. While TV4's `resolve_task_field_scope` is unimplemented it installs the
same contract-accurate double used by `tests/apply_inbox/conftest.py`.
"""

from __future__ import annotations

import os
import sys
from collections.abc import Callable
from typing import cast

sys.path.insert(0, os.getcwd())

PLAIN_URL = os.environ.get(
    "E2E_DATABASE_URL", "postgresql://docfill:docfill@127.0.0.1:55432/docfill_e2e"
)
DATABASE_URL = PLAIN_URL.replace("postgresql://", "postgresql+psycopg://", 1)
if not DATABASE_URL.rsplit("/", 1)[-1].endswith("e2e"):
    sys.exit(f"Refusing to wipe a database whose name does not end with 'e2e': {PLAIN_URL}")

os.environ["DATABASE_URL"] = DATABASE_URL
os.environ["AUTH_DEV_BYPASS"] = "true"
os.environ.setdefault("APP_ENV", "test")

import uvicorn  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import Session, sessionmaker  # noqa: E402

from app.core.db import Base  # noqa: E402
from app.core.models import Submission, SubmissionReview  # noqa: E402
from app.main import app  # noqa: E402
from app.modules.notifications.events import emit_task_comment_created  # noqa: E402
from app.modules.submissions import apply_service  # noqa: E402
from app.modules.tasks import scope as scope_module  # noqa: E402
from tests.apply_inbox.conftest import _field_scope_double, _is_unimplemented  # noqa: E402
from tests.apply_inbox.test_inbox import seed_all_event_types  # noqa: E402
from tests.fixtures.workspace_workflow import seed_workflow_scenario  # noqa: E402


def seed(sessions: sessionmaker[Session]) -> None:
    with sessions.begin() as db:
        scenario = seed_workflow_scenario(db)
        # An approved Root-Task Submission from assignee_b: the Root Assigner mode source.
        root_submission = Submission(
            public_code="SUB-ROOT-0001",
            task_id=scenario.root_task.id,
            assignment_id=scenario.assignment_b.id,
            submitted_by=scenario.assignee_b.id,
            template_id=scenario.template.id,
            source_draft_version=1,
            field_values_snapshot={
                "kinh_phi_du_kien": "11000000",
                "ten_chuong_trinh": "Chiến dịch MHX 2026",
            },
            verification_summary={},
        )
        db.add(root_submission)
        db.flush()
        db.add(
            SubmissionReview(
                submission_id=root_submission.id,
                assignment_id=scenario.assignment_b.id,
                reviewer_id=scenario.assigner.id,
                decision="approved",
            )
        )
        scenario.assignment_b.latest_submission_id = root_submission.id

    seed_all_event_types(sessions, scenario)
    with sessions.begin() as db:
        for index in range(30):  # enough extra items for a second Inbox page
            emit_task_comment_created(
                db,
                actor_id=scenario.assigner.id,
                workspace_id=scenario.ws_superior.id,
                task_id=scenario.root_task.id,
                comment_id=100 + index,
                assignment_id=None,
            )


def main() -> None:
    engine = create_engine(DATABASE_URL)
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    seed(sessionmaker(engine, autoflush=False, expire_on_commit=False))

    if _is_unimplemented(cast(Callable[..., object], scope_module.resolve_task_field_scope)):
        scope_module.resolve_task_field_scope = _field_scope_double
        apply_service.resolve_task_field_scope = _field_scope_double

    port = int(os.environ.get("E2E_API_PORT", "8000"))
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
