"""Start the API for Playwright E2E runs against a freshly seeded throwaway database.

Run from `apps/api` (Playwright's `webServer` does this):
    .venv/bin/python ../web/e2e/seed_api.py

It DROPS and recreates every table in `E2E_DATABASE_URL`, so the database name must end with
`e2e`. It seeds the canonical Group B scenario (tests/fixtures/workspace_workflow.py), one extra
approved Root-Task Submission, 10 notification-worthy events, 30 shared comments and the built-in
Decree 30 FormattingPreset, then serves the app with dev auth and a fake local LLM.
"""

from __future__ import annotations

import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.getcwd())

PLAIN_URL = os.environ.get(
    "E2E_DATABASE_URL", "postgresql://docfill:docfill@127.0.0.1:55432/docfill_e2e"
)
DATABASE_URL = PLAIN_URL.replace("postgresql://", "postgresql+psycopg://", 1)
if not DATABASE_URL.rsplit("/", 1)[-1].endswith("e2e"):
    sys.exit(
        f"Refusing to wipe a database whose name does not end with 'e2e': {PLAIN_URL}"
    )

os.environ["DATABASE_URL"] = DATABASE_URL
os.environ["AUTH_DEV_BYPASS"] = "true"
os.environ.setdefault("APP_ENV", "test")
# FakeOllama below answers; set every value because a developer .env may enable a paid provider.
PORT = int(os.environ.get("E2E_API_PORT", "8000"))
FAKE_LLM_PORT = PORT + 1000
os.environ["LLM_ENABLED"] = "true"
os.environ["LLM_PROVIDER"] = "ollama"
os.environ["LLM_BASE_URL"] = f"http://127.0.0.1:{FAKE_LLM_PORT}"
os.environ["LLM_INJECTION_GUARD_PROVIDER"] = "disabled"

import uvicorn
from app.core.db import Base
from app.core.models import FormattingPreset, Submission, SubmissionReview
from app.core.seed import load_preset_example_yaml
from app.main import app
from app.modules.notifications.events import emit_task_comment_created
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from tests.fixtures.workspace_workflow import seed_workflow_scenario
from tests.notifications.test_inbox import seed_all_event_types


class FakeOllama(BaseHTTPRequestHandler):
    """Answers the semantic check without a model: a phrase in the Field value picks the verdict."""

    def do_POST(self) -> None:
        prompt = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        data = prompt["messages"][-1]["content"].split("<DATA>")[-1].split("</DATA>")[0]
        items = json.loads(data)
        if any("dịch vụ gặp sự cố" in item["value"] for item in items):
            self.send_error(503)
            return
        props = prompt.get("format", {}).get("properties", {})
        if "suggestions" in props:
            content = json.dumps({"suggestions": self.proofread(items)})
        else:
            content = json.dumps({"assessments": [self.assess(item) for item in items]})
        body = json.dumps({"message": {"content": content}}).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    @staticmethod
    def proofread(items: list[dict[str, str]]) -> list[dict[str, object]]:
        suggestions: list[dict[str, object]] = []
        for item in items:
            value = item.get("value", "")
            if "hội thao" in value:
                suggestions.append(
                    {
                        "field_key": item["field_key"],
                        "category": "spelling",
                        "original_text": "hội thao",
                        "suggested_text": "hội thảo",
                        "reason": "Sửa dấu thanh chính tả: “hội thảo”.",
                        "is_sensitive_entity": False,
                        "confidence": 0.92,
                    }
                )
            if "câu cần viết lại hoàn toàn" in value:
                suggestions.append(
                    {
                        "field_key": item["field_key"],
                        "category": "terminology",
                        "original_text": "câu cần viết lại hoàn toàn",
                        "suggested_text": "nội dung đã được diễn đạt theo hướng hoàn toàn khác biệt",
                        "reason": "Thử diễn đạt lại câu (phải bị chặn).",
                        "is_sensitive_entity": False,
                        "confidence": 0.95,
                    }
                )
        return suggestions

    @staticmethod
    def assess(item: dict[str, str]) -> dict[str, object]:
        verdict, quote, message = "passed", item["value"][:20], "Đạt tiêu chí."
        if "quyết định trước đây" in item["value"] and item["criterion_id"] == "vien_dan_lan_dau":
            verdict, quote = "warning", "quyết định trước đây"
            message = "Viện dẫn chưa ghi số, ký hiệu."
        elif "trích dẫn bịa" in item["value"]:
            verdict, quote = "warning", "câu này không có trong bài"
        return {
            "field_key": item["field_key"],
            "criterion_id": item["criterion_id"],
            "verdict": verdict,
            "evidence_quote": quote,
            "message": message,
            "confidence": 0.9,
        }

    def log_message(self, *args: object) -> None:
        pass


def seed(sessions: sessionmaker[Session]) -> None:
    with sessions.begin() as db:
        scenario = seed_workflow_scenario(db)
        preset = load_preset_example_yaml()
        db.add(
            FormattingPreset(
                slug=preset["meta"]["id"],
                version=preset["meta"]["version"],
                name=preset["meta"]["name"],
                is_builtin=True,
                status="published",
                created_by=scenario.admin.id,
                **{key: preset[key] for key in ("core", "advanced", "document_types", "unruled")},
                evidence=preset.get("evidence", {}),
            )
        )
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

    fake_llm = ThreadingHTTPServer(("127.0.0.1", FAKE_LLM_PORT), FakeOllama)
    threading.Thread(target=fake_llm.serve_forever, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")


if __name__ == "__main__":
    main()
