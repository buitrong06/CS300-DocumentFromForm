"""Locust load tests for the PA05 concurrency test cases.

Covers the four concurrency cases in ``test-cases template-v1.1-PA05.xlsx``:

* UC-A06 TC06 — concurrent form filling and autosave across N independent Drafts
* UC-A09 TC06 — concurrent PDF exports across multiple users (1-page and 10-page)
* UC-B04 TC06 — near-simultaneous Task submissions by multiple Assignees
* UC-B07 TC06 — concurrent task-discussion messages

Each Locust user owns an independent Draft/Assignment/Task from the manifest
written by ``perf/bootstrap.py`` so the load test never mixes data between
users.  ``PERF_SCENARIO`` selects which user classes run (``all`` runs the
autosave + comment pair).  Run through ``perf/run_perf.py`` which starts the
bootstrap API in the same process group and evaluates the ER thresholds.
"""

from __future__ import annotations

import json
import os
import random
import threading
import time
from pathlib import Path
from typing import Any

from locust import HttpUser, between, task

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MANIFEST = REPO_ROOT / "perf" / "perf_manifest.json"
SCENARIO = os.environ.get("PERF_SCENARIO", "all")

# Fields of the preset Tờ trình template used by the perf bootstrap.
SHORT_TEXT_KEY = "trich_yeu"
LONG_TEXT_KEY = "noi_dung_de_xuat"
RECIPIENT_KEY = "noi_nhan"  # long_text "Nơi nhận"; filled so the PDF reaches 10 pages
MONEY_KEY = "kinh_phi_du_kien"
OPTIONAL_KEY = "kinh_gui"


def load_manifest() -> dict[str, Any]:
    path = Path(os.environ.get("PERF_MANIFEST", str(DEFAULT_MANIFEST)))
    return json.loads(path.read_text(encoding="utf-8"))


_user_counter = 0
_user_counter_lock = threading.Lock()


def _next_user_index() -> int:
    """Round-robin index so each virtual user gets a distinct manifest entry (until wrapped)."""

    global _user_counter
    with _user_counter_lock:
        index = _user_counter
        _user_counter += 1
    return index


class _ManifestMixin:
    """Shared auth header + per-user data lookup from the manifest."""

    manifest: dict[str, Any]
    users: list[dict[str, Any]]
    me: dict[str, Any]

    def on_start(self) -> None:
        self.manifest = load_manifest()
        self.users = list(self.manifest["users"])
        # Locust exposes no per-user spawn index; a module-level counter assigns
        # manifest entries round-robin so two virtual users never share a Draft
        # within a low-user run (for high/spike user counts each VU gets its own
        # manifest entry because bootstrap created one per user).
        self.me = self.users[_next_user_index() % len(self.users)]
        # ``--matrix`` gives each load level its own manifest slice so Submit
        # integrity (one Submission per Assignment) holds across the whole matrix.

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer dev:{self.me['uid']}"}

    def _draft_version(self, draft_id: int) -> int | None:
        with self.client.get(
            f"/api/drafts/{draft_id}",
            headers=self.headers,
            name="/api/drafts/[id]",
            catch_response=True,
        ) as response:
            if response.status_code != 200:
                response.failure(f"draft GET returned {response.status_code}")
                return None
            return int(response.json()["draft"]["version"])


class AutosaveUser(_ManifestMixin, HttpUser):
    """UC-A06 TC06: fill a Draft and autosave it repeatedly (PUT /api/drafts/{id})."""

    weight = 3
    wait_time = between(0.05, 0.2)

    @task
    def autosave(self) -> None:
        draft_id = self.me["draft_id"]
        version = self._draft_version(draft_id)
        if version is None:
            return
        values = {
            SHORT_TEXT_KEY: f"Tóm tắt {self.me['uid']} {random.randint(1, 10**6)}",
            LONG_TEXT_KEY: (
                "Nội dung đề xuất kiểm thử hiệu năng với văn bản dài. "
                + "Câu thử nghiệm. " * random.randint(20, 80)
            ),
            MONEY_KEY: str(random.randint(100_000, 5_000_000)),
        }
        with self.client.put(
            f"/api/drafts/{draft_id}",
            headers=self.headers,
            json={"expected_version": version, "field_values": values},
            name="/api/drafts/[id] (autosave)",
            catch_response=True,
        ) as response:
            if response.status_code == 409:
                # Another edit (e.g. a tab) saved first; retry on the next task.
                response.success()
                return
            if response.status_code != 200:
                response.failure(f"autosave returned {response.status_code}: {response.text[:200]}")
                return
            body = response.json()
            if int(body["draft"]["id"]) != draft_id:
                response.failure("autosave returned another user's Draft")
            elif int(body["draft"]["version"]) != version + 1:
                response.failure("draft version did not increment after autosave")


class ExportUser(_ManifestMixin, HttpUser):
    """UC-A09 TC06: export a Draft to PDF (POST /api/drafts/{id}/exports)."""

    weight = 1
    wait_time = between(0.1, 0.5)

    def _save_then_export(self, ten_pages: bool) -> None:
        draft_id = self.me["draft_id"]
        version = self._draft_version(draft_id)
        if version is None:
            return
        if ten_pages:
            # ~8,800 chars in both long_text fields (noi_dung_de_xuat + noi_nhan)
            # renders an exactly 10-page PDF under the template's layout.
            long_body = ("ĐỀ XUẤT NỘI DUNG CHI TIẾT CHO VĂN BẢN NHIỀU TRANG. " * 250)[:8800]
            values = {
                SHORT_TEXT_KEY: f"Trích yếu {random.randint(1, 10**6)}",
                LONG_TEXT_KEY: long_body,
                MONEY_KEY: "1500000",
                OPTIONAL_KEY: "Ban Giám hiệu",
                RECIPIENT_KEY: long_body,
            }
        else:
            values = {
                SHORT_TEXT_KEY: f"Trích yếu {random.randint(1, 10**6)}",
                LONG_TEXT_KEY: "Nội dung đề xuất ngắn cho bản xuất một trang.",
                MONEY_KEY: "1500000",
                OPTIONAL_KEY: "Ban Giám hiệu",
            }
        with self.client.put(
            f"/api/drafts/{draft_id}",
            headers=self.headers,
            json={"expected_version": version, "field_values": values},
            name="/api/drafts/[id] (save before export)",
            catch_response=True,
        ) as response:
            if response.status_code == 409:
                response.success()
                return
            if response.status_code != 200:
                response.failure(f"save returned {response.status_code}")
                return
            version = int(response.json()["draft"]["version"])

        # PDF exports are cached per (draft, version, purpose).  Saving a new
        # version above forces a real conversion, which is what this case measures.
        name = (
            "/api/drafts/[id]/exports (pdf 10-page)"
            if ten_pages
            else "/api/drafts/[id]/exports (pdf 1-page)"
        )
        with self.client.post(
            f"/api/drafts/{draft_id}/exports",
            headers=self.headers,
            json={"expected_version": version, "format": "pdf", "purpose": "draft_export"},
            name=name,
            catch_response=True,
        ) as response:
            if response.status_code != 200:
                response.failure(f"pdf export returned {response.status_code}: {response.text[:200]}")
                return
            if not response.content.startswith(b"%PDF"):
                response.failure("exported artifact is not a valid PDF")

    @task(3)
    def export_one_page(self) -> None:
        self._save_then_export(ten_pages=False)

    @task(1)
    def export_ten_page(self) -> None:
        self._save_then_export(ten_pages=True)


class SubmitUser(_ManifestMixin, HttpUser):
    """UC-B04 TC06: near-simultaneous Submit of independent Assignments."""

    weight = 1
    wait_time = between(0.05, 0.2)

    def on_start(self) -> None:
        super().on_start()
        self._submitted = False

    @task
    def submit(self) -> None:
        if self._submitted:
            # ER asks for exactly one Submission per Assignment; stay idle after.
            return
        draft_id = self.me["draft_id"]
        version = self._draft_version(draft_id)
        if version is None:
            return
        values = {
            SHORT_TEXT_KEY: "Trình duyệt kinh phí",
            LONG_TEXT_KEY: "Nội dung đề xuất đủ điều kiện nộp.",
            MONEY_KEY: "2000000",
            OPTIONAL_KEY: "Ban Giám hiệu",
        }
        with self.client.put(
            f"/api/drafts/{draft_id}",
            headers=self.headers,
            json={"expected_version": version, "field_values": values},
            name="/api/drafts/[id] (fill before submit)",
            catch_response=True,
        ) as response:
            if response.status_code != 200:
                response.failure(f"fill returned {response.status_code}")
                return
            version = int(response.json()["draft"]["version"])

        with self.client.post(
            "/api/submissions",
            headers=self.headers,
            json={"assignment_id": self.me["assignment_id"], "expected_draft_version": version},
            name="/api/submissions (submit)",
            catch_response=True,
        ) as response:
            if response.status_code != 201:
                response.failure(f"submit returned {response.status_code}: {response.text[:200]}")
                return
            self._submitted = True


class CommentUser(_ManifestMixin, HttpUser):
    """UC-B07 TC06: near-simultaneous task-discussion messages across workspaces."""

    weight = 1
    wait_time = between(0.05, 0.3)

    @task
    def comment(self) -> None:
        task_id = self.me["task_id"]
        body = f"Tin nhắn thảo luận {self.me['uid']} {time.time_ns()}"
        with self.client.post(
            f"/api/tasks/{task_id}/comments",
            headers=self.headers,
            json={"body": body},
            name="/api/tasks/[id]/comments (post)",
            catch_response=True,
        ) as response:
            if response.status_code != 201:
                response.failure(f"comment returned {response.status_code}: {response.text[:200]}")
                return
            item = response.json()
            if item.get("body") != body:
                response.failure("stored message body differs from the sent message")
            if not item.get("created_at"):
                response.failure("comment has no timestamp")


# Only the classes for PERF_SCENARIO run; the rest are abstract so Locust skips them.
_SCENARIO_USERS = {
    "autosave": (AutosaveUser,),
    "export": (ExportUser,),
    "submit": (SubmitUser,),
    "comment": (CommentUser,),
    "all": (AutosaveUser, CommentUser),
}
for _cls in (AutosaveUser, ExportUser, SubmitUser, CommentUser):
    if _cls not in _SCENARIO_USERS.get(SCENARIO, _SCENARIO_USERS["all"]):
        _cls.abstract = True
