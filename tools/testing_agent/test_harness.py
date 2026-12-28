"""Self-tests for the Lean testing agent using a fake Gemini client."""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import sys
import threading
import time
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from tools.testing_agent import __main__ as agent_main
from tools.testing_agent import runner as agent_runner
from tools.testing_agent.context import (
    ManualMutant,
    PlannedCase,
    SpecRef,
    Target,
    TargetContext,
    build_target_context,
    load_targets,
    verify_and_lock_cases,
)
from tools.testing_agent.gemini import GeminiAgentClient, UsageStats
from tools.testing_agent.micro_mutant import (
    Mutant,
    MutantOutcome,
    MutationReport,
    generate_frontend_mutants,
    generate_py_mutants,
    run_mutation_gate,
)
from tools.testing_agent.report import RunMetadata, TargetResult, render_markdown
from tools.testing_agent.runner import (
    CheckResult,
    EnvError,
    _create_dir_link,
    _run_vitest_single,
    check_locked_assertions,
    check_test_safety,
    prepare_temp_workspace,
    remove_link_safely,
    resolve_python,
    run_checks,
    run_target_mutations,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
TARGETS_YAML = REPO_ROOT / "tools" / "testing_agent" / "targets.yaml"


class FakeLLM:
    def __init__(
        self,
        cases: list[PlannedCase],
        initial_code: str,
        repairs: list[str] | None = None,
        *,
        fail_with_env_error: bool = False,
    ) -> None:
        self.model = "fake-gemini"
        self.usage = UsageStats()
        self._cases = cases
        self._initial_code = initial_code
        self._repairs = list(repairs or [])
        self._fail_with_env_error = fail_with_env_error
        self.seen_plan_signatures = ""
        self.seen_failures: list[str] = []
        self.repair_cases: list[PlannedCase] = []

    def plan_cases(self, ctx: TargetContext) -> list[PlannedCase]:
        if self._fail_with_env_error:
            raise EnvError("GEMINI_API_KEY is not set.")
        self.seen_plan_signatures = ctx.signatures
        self.usage.add(100, 50, 150)
        return list(self._cases)

    def generate_tests(
        self, ctx: TargetContext, cases: list[PlannedCase]
    ) -> tuple[str, list[PlannedCase]]:
        self.usage.add(200, 100, 300)
        return self._initial_code, []

    def repair_tests(
        self,
        ctx: TargetContext,
        cases: list[PlannedCase],
        prev_code: str,
        failure_stage: str,
        failure_detail: str,
    ) -> tuple[str, list[PlannedCase]]:
        self.usage.add(150, 80, 230)
        self.seen_failures.append(failure_detail)
        return (self._repairs.pop(0) if self._repairs else prev_code), list(self.repair_cases)


def test_load_targets_and_context_hides_bodies_in_call1() -> None:
    targets = load_targets(TARGETS_YAML, REPO_ROOT)
    assert [t.name for t in targets] == [
        "tasks_deadline_and_overdue",
        "preset_import_upload_guard",
        "submission_visibility_query",
        "pagination_cursor_and_page",
        "submission_detail_b2_conflict",
    ]
    # Every main component group has a target.
    assert {t.group for t in targets} == {
        "service",
        "controller",
        "data-access",
        "utility",
        "frontend",
    }

    backend_ctx = build_target_context(REPO_ROOT, targets[0], include_specs=True)
    assert "def compute_overdue(" in backend_ctx.signatures
    assert "def _validate_due_at(" in backend_ctx.signatures
    # Call 1 signatures MUST NOT leak implementation bodies.
    assert "due_at < current" not in backend_ctx.signatures
    assert "INVALID_DEADLINE" not in backend_ctx.signatures
    # Call 2 full sources DO contain the bodies.
    assert "due_at < current" in backend_ctx.full_sources
    assert "INVALID_DEADLINE" in backend_ctx.full_sources
    assert "due_at < now" in backend_ctx.spec_text

    frontend_ctx = build_target_context(REPO_ROOT, targets[-1], include_specs=True)
    assert "export function SubmissionDetailPage()" in frontend_ctx.signatures
    assert "setReloadNonce" not in frontend_ctx.signatures
    assert "409 SUBMISSION_NOT_LATEST" in frontend_ctx.spec_text

    no_spec_ctx = build_target_context(REPO_ROOT, targets[-1], include_specs=False)
    assert no_spec_ctx.spec_text == ""


def test_context_forbids_reports_and_missing_symbols(tmp_path: Path) -> None:
    bad_yaml = tmp_path / "targets.yaml"
    bad_yaml.write_text(
        """targets:
  - name: bad_reports
    kind: backend
    group: service
    files: ["apps/api/app/modules/tasks/service.py"]
    functions: ["compute_overdue"]
    specs:
      - path: "reports/2026-12-27-frontend-known-bugs.md"
        lines: [1, 5]
    sample_test: "apps/api/tests/tasks/test_task_regressions.py"
    output_path: "apps/api/tests/unit_agent/test_x.py"
    has_boundaries: true
""",
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="reports/"):
        load_targets(bad_yaml, REPO_ROOT)

    missing_fn_target = Target(
        name="missing_fn",
        kind="backend",
        group="service",
        files=("apps/api/app/modules/tasks/service.py",),
        functions=("does_not_exist",),
        specs=(SpecRef(path="docs/analysis-and-design/WORKSPACE_WORKFLOW_CONTRACT.md", lines=(150, 154)),),
        sample_test="apps/api/tests/tasks/test_task_regressions.py",
        output_path="apps/api/tests/unit_agent/test_missing.py",
        has_boundaries=True,
    )
    with pytest.raises(ValueError, match="does_not_exist"):
        build_target_context(REPO_ROOT, missing_fn_target)


def test_evidence_quote_locks_verified_and_downgrades_unverified() -> None:
    spec = "409 SUBMISSION_NOT_LATEST reloads the list while preserving drafted feedback."
    cases = [
        PlannedCase(
            test_name="test_verified",
            category="error",
            source="spec",
            evidence_quote="reloads the list while preserving drafted feedback",
            input_state="409 conflict",
            expected_behavior="feedback stays visible",
        ),
        PlannedCase(
            test_name="test_hallucinated",
            category="boundary",
            source="spec",
            evidence_quote="deadline equal to now is rejected",
            input_state="due_at == now",
            expected_behavior="raises 422",
        ),
    ]
    checked = verify_and_lock_cases(cases, spec)
    assert checked[0].source == "spec"
    assert checked[0].locked is True
    assert checked[1].source == "inferred_from_code"
    assert checked[1].locked is False
    assert checked[1].evidence_quote == ""


def test_safety_guard_blocks_subprocess_network_and_external_writes() -> None:
    unsafe_py = """
import subprocess
import httpx
from pathlib import Path

def test_bad() -> None:
    subprocess.run(["echo", "hi"])
    Path("leak.txt").write_text("x")
"""
    violations = check_test_safety(unsafe_py, "backend")
    assert any("subprocess" in v for v in violations)
    assert any("httpx" in v for v in violations)
    assert any("tmp_path" in v for v in violations)

    safe_py = """
from pathlib import Path

def test_good(tmp_path: Path) -> None:
    (tmp_path / "ok.txt").write_text("x")
    assert True
"""
    assert check_test_safety(safe_py, "backend") == []

    unsafe_ts = """
import { execSync } from 'node:child_process';
fetch('https://example.com');
"""
    ts_violations = check_test_safety(unsafe_ts, "frontend")
    assert len(ts_violations) == 2


def test_locked_assertion_guard_blocks_altering_or_deleting_locked_asserts() -> None:
    prev_py = """
def test_exact_boundary() -> None:
    assert compute_overdue("active", now, "in_progress", now) is False
"""
    weakened_py = """
def test_exact_boundary() -> None:
    assert compute_overdue("active", now, "in_progress", now) is True
"""
    ok_repair_py = """
def test_exact_boundary() -> None:
    extra = 1
    assert compute_overdue("active", now, "in_progress", now) is False
"""
    assert check_locked_assertions(prev_py, weakened_py, {"test_exact_boundary"}, "backend")
    assert check_locked_assertions(prev_py, ok_repair_py, {"test_exact_boundary"}, "backend") == []

    prev_ts = """
it("preserves feedback on 409", async () => {
  expect(screen.getByText("Draft comment")).toBeTruthy();
});
"""
    weakened_ts = """
it("preserves feedback on 409", async () => {
  expect(screen.queryByText("Draft comment")).toBeNull();
});
"""
    assert check_locked_assertions(prev_ts, weakened_ts, {"preserves feedback on 409"}, "frontend")


def test_remove_link_safely_does_not_delete_linked_target(tmp_path: Path) -> None:
    real_dir = tmp_path / "real_node_modules"
    real_dir.mkdir()
    sentinel = real_dir / "keep.txt"
    sentinel.write_text("do-not-delete", encoding="utf-8")

    sandbox_dir = tmp_path / "sandbox"
    sandbox_dir.mkdir()
    link_path = sandbox_dir / "node_modules"
    _create_dir_link(link_path, real_dir)
    assert (link_path / "keep.txt").read_text(encoding="utf-8") == "do-not-delete"

    remove_link_safely(link_path)
    shutil.rmtree(sandbox_dir)
    assert not link_path.exists()
    assert sentinel.read_text(encoding="utf-8") == "do-not-delete"


def test_mutant_generation_and_non_assertion_failures_not_counted(tmp_path: Path) -> None:
    targets = load_targets(TARGETS_YAML, REPO_ROOT)
    py_source = (REPO_ROOT / targets[0].files[0]).read_text(encoding="utf-8")
    py_mutants, skipped = generate_py_mutants(py_source, targets[0].files[0], targets[0].functions)
    assert skipped == []
    # compute_overdue (6) + _validate_due_at (4) = 10 single-site mutants
    assert len(py_mutants) == 10
    assert any("Lt_to_LtE" in m.id for m in py_mutants)
    assert any("LtE_to_Lt" in m.id for m in py_mutants)
    assert any("Eq_to_NotEq" in m.id for m in py_mutants)
    assert any("NotIn_to_In" in m.id for m in py_mutants)
    assert any("And_to_Or" in m.id for m in py_mutants)

    # All 3 manual frontend mutants must match the real SubmissionDetailPage.tsx
    fe_mutants = generate_frontend_mutants(REPO_ROOT, targets[-1])
    assert len(fe_mutants) == 3

    # Verify mutation gate restores original file bytes and respects kill=False for timeout/import.
    mini_file = tmp_path / "mod.py"
    original = "def check(x: int) -> bool:\n    return x < 10\n"
    mini_file.write_text(original, encoding="utf-8")
    mini_target = Target(
        name="mini",
        kind="backend",
        group="utility",
        files=("mod.py",),
        functions=("check",),
        specs=(),
        sample_test="mod.py",
        output_path="test_mod.py",
        has_boundaries=True,
        manual_mutants=(ManualMutant("m1", "mod.py", "x < 10", "x <= 10"),),
    )
    report = run_mutation_gate(
        mini_target,
        tmp_path,
        lambda _root: (False, "timeout (not counted as killed)"),
    )
    assert report.total == 1
    assert report.killed == 0
    assert not report.all_killed
    assert mini_file.read_text(encoding="utf-8") == original


def _make_mini_repo(tmp_path: Path) -> tuple[Path, Target]:
    (tmp_path / "apps" / "api" / "app").mkdir(parents=True)
    (tmp_path / "apps" / "api" / "tests").mkdir(parents=True)
    (tmp_path / "docs").mkdir(parents=True)
    (tmp_path / "apps" / "api" / "pyproject.toml").write_text("[tool.pytest.ini_options]\n", encoding="utf-8")
    (tmp_path / "apps" / "api" / "app" / "sample.py").write_text(
        "def is_late(due: int, now: int) -> bool:\n    return due < now\n",
        encoding="utf-8",
    )
    (tmp_path / "apps" / "api" / "tests" / "sample_ref.py").write_text("def test_ref() -> None:\n    assert True\n", encoding="utf-8")
    (tmp_path / "docs" / "spec.md").write_text("Rule: due < now means overdue; equal is not overdue.\n", encoding="utf-8")
    target = Target(
        name="sample_late",
        kind="backend",
        group="utility",
        files=("apps/api/app/sample.py",),
        functions=("is_late",),
        specs=(SpecRef(path="docs/spec.md", lines=(1, 1)),),
        sample_test="apps/api/tests/sample_ref.py",
        output_path="apps/api/tests/unit_agent/test_sample_late.py",
        has_boundaries=True,
    )
    return tmp_path, target


def test_orchestrator_accepts_rejects_weak_and_flags_suspected_bug(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo, target = _make_mini_repo(tmp_path)
    spec_case = PlannedCase(
        test_name="test_exact_equal_not_overdue",
        category="boundary",
        source="spec",
        evidence_quote="due < now means overdue; equal is not overdue",
        input_state="due == now",
        expected_behavior="returns False",
    )
    good_code = "def test_exact_equal_not_overdue() -> None:\n    assert is_late(5, 5) is False\n"
    weakened_code = "def test_exact_equal_not_overdue() -> None:\n    assert is_late(5, 5) is True\n"

    # 1. Suspected app bug: locked spec case fails, LLM tries to weaken it, guard blocks it -> suspected_app_bug.
    monkeypatch.setattr(
        agent_main,
        "run_checks",
        lambda *_a, **_k: CheckResult(
            ok=False,
            stage="pytest",
            output="AssertionError: assert True is False",
            test_statuses={"test_exact_equal_not_overdue": "failed"},
            failed_tests={"test_exact_equal_not_overdue": "AssertionError: assert True is False"},
        ),
    )
    fake_bug_llm = FakeLLM([spec_case], good_code, repairs=[weakened_code, weakened_code])
    exit_code, results, (e2e_rep, docs_rep) = agent_main.run_all(
        repo, [target], fake_bug_llm, python_exe=sys.executable, report_filename="bug.md"
    )
    assert exit_code == 1
    assert results[0].outcome == "suspected_app_bug"
    assert results[0].llm_calls == 2 + agent_main.MAX_REPAIRS  # plan + generate + every repair
    assert not (repo / target.output_path).exists()
    assert e2e_rep.is_file() and docs_rep.is_file()
    report_text = docs_rep.read_text(encoding="utf-8")
    assert "Nghi lỗi app" in report_text
    assert "due < now means overdue; equal is not overdue" in report_text
    assert "def test_exact_equal_not_overdue" in report_text

    # 2. Weak test: passes checks, mutant survives across 2 repairs -> weak_tests, repo untouched.
    monkeypatch.setattr(
        agent_main,
        "run_checks",
        lambda *_a, **_k: CheckResult(
            ok=True,
            stage="all",
            output="",
            test_statuses={"test_exact_equal_not_overdue": "passed"},
        ),
    )
    surviving = MutantOutcome(
        mutant=Mutant("is_late:L+1:Lt_to_LtE:0", "apps/api/app/sample.py", "Lt -> LtE", ""),
        killed=False,
        reason="survived (all tests passed)",
    )
    monkeypatch.setattr(
        agent_main,
        "run_target_mutations",
        lambda *_a, **_k: MutationReport(1, 0, (surviving,), (), (surviving,)),
    )
    fake_weak_llm = FakeLLM([spec_case], good_code, repairs=[good_code, good_code])
    exit_code, results, _ = agent_main.run_all(
        repo, [target], fake_weak_llm, python_exe=sys.executable, report_filename="weak.md"
    )
    assert exit_code == 1
    assert results[0].outcome == "weak_tests"
    assert not (repo / target.output_path).exists()

    # 3. Accepted: passes checks and kills all mutants -> exit 0, copied to repo.
    killed = MutantOutcome(
        mutant=Mutant("is_late:L+1:Lt_to_LtE:0", "apps/api/app/sample.py", "Lt -> LtE", ""),
        killed=True,
        reason="killed by test_exact_equal_not_overdue",
    )
    monkeypatch.setattr(
        agent_main,
        "run_target_mutations",
        lambda *_a, **_k: MutationReport(1, 1, (), (), (killed,)),
    )
    fake_ok_llm = FakeLLM([spec_case], good_code)
    exit_code, results, _ = agent_main.run_all(
        repo, [target], fake_ok_llm, python_exe=sys.executable, report_filename="ok.md"
    )
    assert exit_code == 0
    assert results[0].outcome == "accepted"
    assert (repo / target.output_path).read_text(encoding="utf-8") == good_code

    # 4. EnvError -> exit 2.
    fake_env_llm = FakeLLM([spec_case], good_code, fail_with_env_error=True)
    exit_code, results, _ = agent_main.run_all(
        repo, [target], fake_env_llm, python_exe=sys.executable, report_filename="env.md"
    )
    assert exit_code == 2
    assert results[0].outcome == "env_error"


@pytest.mark.skipif(
    any(importlib.util.find_spec(m) is None for m in ("fastapi", "ruff", "mypy")),
    reason="Full backend tools (fastapi, ruff, mypy) required for live backend gate test",
)
def test_real_backend_strong_vs_weak_test_on_temp_copy() -> None:
    targets = load_targets(TARGETS_YAML, REPO_ROOT)
    backend_target = targets[0]
    python_exe = resolve_python(REPO_ROOT)
    repo_output = REPO_ROOT / backend_target.output_path
    before = repo_output.read_bytes() if repo_output.exists() else None

    strong_test = '''from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi import HTTPException

from app.modules.tasks.service import _validate_due_at, compute_overdue


def test_compute_overdue_normal_boundary_and_statuses() -> None:
    now = datetime(2026, 12, 27, 12, 0, tzinfo=UTC)
    past = now - timedelta(seconds=1)
    future = now + timedelta(seconds=1)

    assert compute_overdue("active", past, "in_progress", now) is True
    assert compute_overdue("active", now, "in_progress", now) is False
    assert compute_overdue("active", future, "in_progress", now) is False
    assert compute_overdue("active", None, "in_progress", now) is False
    assert compute_overdue("cancelled", past, "in_progress", now) is False
    assert compute_overdue("active", past, "approved", now) is False
    assert compute_overdue("active", past, "cancelled", now) is False
    assert compute_overdue("active", datetime(2000, 1, 1, tzinfo=UTC), "assigned") is True


def test_validate_due_at_accepts_none_and_future_rejects_boundary_past_and_naive() -> None:
    now = datetime(2026, 12, 27, 12, 0, tzinfo=UTC)
    _validate_due_at(None, now)
    _validate_due_at(now + timedelta(seconds=1), now)

    for bad in (now, now - timedelta(seconds=1), datetime(2099, 1, 1, 12, 0)):
        with pytest.raises(HTTPException) as exc_info:
            _validate_due_at(bad, now)
        assert exc_info.value.status_code == 422
'''

    weak_test = '''from __future__ import annotations

from datetime import UTC, datetime, timedelta

from app.modules.tasks.service import _validate_due_at, compute_overdue


def test_far_from_boundary_only() -> None:
    now = datetime(2026, 12, 27, 12, 0, tzinfo=UTC)
    assert compute_overdue("active", now - timedelta(days=5), "in_progress", now) is True
    _validate_due_at(now + timedelta(days=5), now)
'''

    with prepare_temp_workspace(REPO_ROOT, "backend") as temp_root:
        strong_check = run_checks(backend_target, temp_root, strong_test, python_exe=python_exe)
        assert strong_check.ok, f"Strong test failed at {strong_check.stage}: {strong_check.output}"
        strong_mut = run_target_mutations(backend_target, temp_root, python_exe=python_exe)
        assert strong_mut.all_killed, f"Surviving mutants: {strong_mut.survived}"

        weak_check = run_checks(backend_target, temp_root, weak_test, python_exe=python_exe)
        assert weak_check.ok, f"Weak test failed at {weak_check.stage}: {weak_check.output}"
        weak_mut = run_target_mutations(backend_target, temp_root, python_exe=python_exe)
        assert not weak_mut.all_killed
        assert len(weak_mut.survived) > 0

    # Real repo must remain untouched (an already accepted test file may exist there).
    assert (repo_output.read_bytes() if repo_output.exists() else None) == before


def _spec_case(name: str) -> PlannedCase:
    return PlannedCase(
        test_name=name,
        category="boundary",
        source="spec",
        evidence_quote="due < now means overdue; equal is not overdue",
        input_state="due == now",
        expected_behavior="returns False",
    )


@pytest.mark.skipif(
    not (REPO_ROOT / "apps" / "web" / "node_modules" / ".bin").is_dir(),
    reason="apps/web/node_modules required",
)
def test_vitest_results_are_read_from_a_real_run() -> None:
    with prepare_temp_workspace(REPO_ROOT, "frontend") as temp_root:
        web_dir = temp_root / "apps" / "web"
        test_file = web_dir / "src" / "agent_probe.test.ts"
        header = 'import { expect, it } from "vitest";\n'

        test_file.write_text(header + 'it("adds", () => { expect(1 + 1).toBe(2); });\n', encoding="utf-8")
        passing = _run_vitest_single(web_dir, "src/agent_probe.test.ts", dict(os.environ), 60)
        assert passing.ok, passing.output
        assert passing.test_statuses == {"adds": "passed"}

        test_file.write_text(header + 'it("adds", () => { expect(1 + 1).toBe(3); });\n', encoding="utf-8")
        failing = _run_vitest_single(web_dir, "src/agent_probe.test.ts", dict(os.environ), 60)
        assert not failing.ok
        assert failing.test_statuses == {"adds": "failed"}
        # The repair prompt only sees `output`, so the reason must be in there.
        assert "expected 2 to be 3" in failing.output

        # A file that cannot be collected must not reuse the previous run's results.
        test_file.write_text('import "./does_not_exist";\n', encoding="utf-8")
        broken = _run_vitest_single(web_dir, "src/agent_probe.test.ts", dict(os.environ), 60)
        assert not broken.ok
        assert broken.test_statuses == {}
        assert "does_not_exist" in broken.output


@pytest.mark.skipif(importlib.util.find_spec("ruff") is None, reason="ruff required")
def test_import_order_is_fixed_without_spending_a_repair(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, target = _make_mini_repo(tmp_path)
    (repo / "apps/api/pyproject.toml").write_text(
        '[tool.pytest.ini_options]\npythonpath = ["."]\n[tool.ruff.lint]\nselect = ["E", "F", "I"]\n',
        encoding="utf-8",
    )
    monkeypatch.setattr(
        agent_main, "run_target_mutations", lambda *_a, **_k: MutationReport(1, 1, (), (), ())
    )
    code = (
        "from app.sample import is_late\nimport os\nimport json\n\n\n"
        "def test_exact_equal_not_overdue() -> None:\n    assert is_late(5, 5) is False\n"
    )
    result = agent_main.run_target(
        repo,
        target,
        FakeLLM([_spec_case("test_exact_equal_not_overdue")], code),
        python_exe=resolve_python(REPO_ROOT),
    )
    assert result.outcome == "accepted", result.final_error
    assert result.repairs_used == 0
    saved = (repo / target.output_path).read_text(encoding="utf-8")
    assert "import json" not in saved  # unused imports are removed too
    assert "assert is_late(5, 5) is False" in saved


def test_missing_locked_spec_case_is_never_accepted(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, target = _make_mini_repo(tmp_path)
    monkeypatch.setattr(
        agent_main,
        "run_checks",
        lambda *_a, **_k: CheckResult(ok=True, stage="all", output="", test_statuses={"test_other": "passed"}),
    )
    monkeypatch.setattr(
        agent_main, "run_target_mutations", lambda *_a, **_k: MutationReport(1, 1, (), (), ())
    )
    llm = FakeLLM([_spec_case("test_exact_equal_not_overdue")], "def test_other() -> None:\n    assert True\n")
    result = agent_main.run_target(repo, target, llm, python_exe=sys.executable)
    assert result.outcome == "generation_failed"
    assert result.final_stage == "missing_spec_case"
    assert "test_exact_equal_not_overdue" in result.final_error
    assert not (repo / target.output_path).exists()


def test_unusable_model_answer_fails_one_target_and_continues(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, target = _make_mini_repo(tmp_path)

    class BrokenOnceLLM(FakeLLM):
        broken = True

        def plan_cases(self, ctx: TargetContext) -> list[PlannedCase]:
            if self.broken:
                self.broken = False
                raise RuntimeError("Gemini structured call failed: invalid JSON")
            return super().plan_cases(ctx)

    monkeypatch.setattr(
        agent_main,
        "run_checks",
        lambda *_a, **_k: CheckResult(
            ok=True, stage="all", output="", test_statuses={"test_exact_equal_not_overdue": "passed"}
        ),
    )
    monkeypatch.setattr(
        agent_main, "run_target_mutations", lambda *_a, **_k: MutationReport(1, 1, (), (), ())
    )
    llm = BrokenOnceLLM(
        [_spec_case("test_exact_equal_not_overdue")],
        "def test_exact_equal_not_overdue() -> None:\n    assert True\n",
    )
    exit_code, results, (report, _) = agent_main.run_all(
        repo, [target, target], llm, python_exe=sys.executable, report_filename="broken.md"
    )
    assert exit_code == 1
    assert [r.outcome for r in results] == ["generation_failed", "accepted"]
    assert "invalid JSON" in report.read_text(encoding="utf-8")


def test_repair_prompt_contains_the_target_source(tmp_path: Path) -> None:
    repo, target = _make_mini_repo(tmp_path)
    prompts: list[str] = []
    calls: list[dict[str, Any]] = []

    def create(**kwargs: Any) -> SimpleNamespace:
        calls.append(kwargs)
        prompts.append(kwargs["input"])
        return SimpleNamespace(output_text=json.dumps({"code": "x = 1"}), usage=None)

    client = GeminiAgentClient(
        api_key="test", client=SimpleNamespace(interactions=SimpleNamespace(create=create))
    )
    ctx = build_target_context(repo, target)
    assert client.repair_tests(ctx, [], "old code", "pytest", "boom") == ("x = 1", [])
    assert "return due < now" in prompts[0]

    client.generate_tests(ctx, [])
    for call in calls:
        # The writing rules hold for repairs too, not only for the first draft.
        assert "mypy --strict" in call["system_instruction"]
        assert "100 characters" in call["system_instruction"]
        # The model reasons before it writes code, so its reasoning does not end up in code comments.
        schema = call["response_format"]["schema"]
        assert next(iter(schema["properties"])) == "analysis"
        assert {"analysis", "code"} <= set(schema["required"])


def test_wrapped_titles_from_the_model_become_plain_test_names() -> None:
    payload = {
        "cases": [
            {"test_name": name, "category": "error", "source": "inferred_from_code"}
            for name in (
                "it('reloads on 409', () => {})",
                'test("keeps feedback", async () => {})',
                "test_plain_name",
                "it reloads when it('s) late",
            )
        ]
    }
    client = GeminiAgentClient(
        api_key="test",
        client=SimpleNamespace(
            interactions=SimpleNamespace(
                create=lambda **_k: SimpleNamespace(output_text=json.dumps(payload), usage=None)
            )
        ),
    )
    ctx = build_target_context(REPO_ROOT, load_targets(TARGETS_YAML, REPO_ROOT)[-1])
    assert [c.test_name for c in client.plan_cases(ctx)] == [
        "reloads on 409",
        "keeps feedback",
        "test_plain_name",
        "it reloads when it('s) late",
    ]


@pytest.mark.skipif(importlib.util.find_spec("ruff") is None, reason="ruff required")
def test_one_check_reports_lint_and_test_failures_together(tmp_path: Path) -> None:
    repo, target = _make_mini_repo(tmp_path)
    (repo / "apps/api/pyproject.toml").write_text(
        '[tool.pytest.ini_options]\npythonpath = ["."]\n'
        '[tool.ruff]\ntarget-version = "py312"\n[tool.ruff.lint]\nselect = ["E", "F", "I", "UP"]\n',
        encoding="utf-8",
    )
    code = (
        "from datetime import datetime, timezone\n\n"
        "from app.sample import is_late\n\n\n"
        "def test_wrong() -> None:\n"
        "    unused = datetime.now(timezone.utc)\n"
        "    assert is_late(5, 5) is True\n"
    )
    with prepare_temp_workspace(repo, "backend") as temp_root:
        result = run_checks(target, temp_root, code, python_exe=resolve_python(REPO_ROOT))
    assert not result.ok
    assert result.stage == "pytest"  # a failing test outranks style
    assert result.failed_tests.keys() == {"test_wrong"}
    assert "assert False is True" in result.failed_tests["test_wrong"]  # shown for a suspected app bug
    assert "F841" in result.output
    assert "assert False is True" in result.output
    assert "UP017" not in result.output  # safe style fixes are applied, not sent to the model
    assert "datetime.now(UTC)" in result.code
    # Broken test code is not evidence against the app, even for a locked spec case.
    locked = verify_and_lock_cases([_spec_case("test_wrong")], (repo / "docs/spec.md").read_text())
    assert locked[0].locked
    assert agent_main._match_locked_failures(locked, result) == []


def test_surviving_frontend_mutant_feedback_shows_the_code_change() -> None:
    target = load_targets(TARGETS_YAML, REPO_ROOT)[-1]
    mutant = next(
        m for m in generate_frontend_mutants(REPO_ROOT, target) if m.id == "skip_task_id_guard"
    )
    outcome = MutantOutcome(mutant=mutant, killed=False, reason="survived (all tests passed)")
    feedback = agent_main._format_survived_mutants(MutationReport(1, 0, (outcome,), (), (outcome,)))
    assert "`if (loaded.submission.task_id !== parsedTaskId) {`" in feedback
    assert "`if (false && loaded.submission.task_id !== parsedTaskId) {`" in feedback


def test_surviving_backend_mutant_feedback_shows_the_code_change() -> None:
    source = "def visible(row: int, user: int) -> bool:\n    return row == 1 and user == 2\n"
    mutants, _ = generate_py_mutants(source, "mod.py", ("visible",))
    descriptions = {m.id.split(":")[2]: m.description for m in mutants if "And" in m.id}
    assert "`row == 1 and user == 2` changed to `row == 1 or user == 2`" in descriptions["And_to_Or"]
    comparisons = [m.description for m in mutants if "Eq" in m.id]
    # Same operator, different sites: the model must be able to tell them apart.
    assert any("`row == 1` changed to `row != 1`" in d for d in comparisons)
    assert any("`user == 2` changed to `user != 2`" in d for d in comparisons)


def test_repair_is_told_when_its_last_edit_changed_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, target = _make_mini_repo(tmp_path)

    def failing(name: str) -> CheckResult:
        return CheckResult(
            ok=False,
            stage="pytest",
            output=f"boom in {name}",
            test_statuses={name: "failed"},
            failed_tests={name: "boom"},
        )

    checks = iter([failing("test_a"), failing("test_a"), failing("test_b"), failing("test_b"), failing("test_b")])
    monkeypatch.setattr(agent_main, "run_checks", lambda *_a, **_k: next(checks))
    llm = FakeLLM([], "def test_a() -> None:\n    assert False\n")
    result = agent_main.run_target(repo, target, llm, python_exe=sys.executable)
    assert result.outcome == "generation_failed"
    repeated = ["did not fix" in detail for detail in llm.seen_failures]
    assert repeated == [False, True, False, True]
    assert all("boom in test_" in detail for detail in llm.seen_failures)


def test_report_keeps_the_rejected_code_for_every_failed_outcome(tmp_path: Path) -> None:
    _, target = _make_mini_repo(tmp_path)
    meta = RunMetadata("fake", 1, 1, 2, 1.0, "abc1234")
    case = _spec_case("test_exact_equal_not_overdue")
    for outcome in ("weak_tests", "generation_failed", "suspected_app_bug"):
        result = TargetResult(
            target=target, outcome=outcome, cases=[case], generated_code="REJECTED = 1\n"
        )
        assert "REJECTED = 1" in render_markdown([result], meta), outcome
    accepted = TargetResult(
        target=target, outcome="accepted", cases=[case], generated_code="REJECTED = 1\n"
    )
    assert "REJECTED = 1" not in render_markdown([accepted], meta)


def test_report_shows_a_spec_quote_that_did_not_match() -> None:
    target = load_targets(TARGETS_YAML, REPO_ROOT)[0]
    case = _spec_case("test_exact_equal_not_overdue")
    checked = verify_and_lock_cases([case], "Some other specification text.")
    assert checked[0].source == "inferred_from_code"
    assert not checked[0].locked
    result = TargetResult(target=target, outcome="accepted", cases=checked)
    text = render_markdown([result], RunMetadata("fake", 1, 1, 2, 1.0, "abc1234"))
    assert "Trích dẫn không khớp đặc tả" in text
    assert case.evidence_quote in text


def test_rejected_repair_still_shows_the_original_problem_and_a_way_out(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, target = _make_mini_repo(tmp_path)
    name = "test_exact_equal_not_overdue"
    monkeypatch.setattr(
        agent_main,
        "run_checks",
        lambda *_a, **_k: CheckResult(ok=True, stage="all", output="", test_statuses={name: "passed"}),
    )
    surviving = MutantOutcome(Mutant("m1", "mod.py", "`due < now` changed to `due <= now`", ""), False, "survived")
    monkeypatch.setattr(
        agent_main,
        "run_target_mutations",
        lambda *_a, **_k: MutationReport(1, 0, (surviving,), (), (surviving,)),
    )
    good = f"def {name}() -> None:\n    assert is_late(5, 5) is False\n"
    weakened = f"def {name}() -> None:\n    assert True\n"
    llm = FakeLLM([_spec_case(name)], good, repairs=[weakened, weakened, good, good])
    agent_main.run_target(repo, target, llm, python_exe=sys.executable)
    for detail in llm.seen_failures[1:3]:
        assert "Rejected edit that modified locked spec assertions" in detail
        assert "`due < now` changed to `due <= now`" in detail  # not lost after a rejected edit
        assert detail.count("Rejected edit") == 1
        assert "# type: ignore[" in detail
    # The suggested way out is really allowed by the guard.
    with_ignore = good.replace("is False\n", "is False  # type: ignore[index]\n")
    assert check_locked_assertions(good, with_ignore, {name}, "backend") == []


def test_spec_quote_may_drop_markdown_marks_but_not_words() -> None:
    spec = "- **Cursor:** invalid cursors return `422 INVALID_CURSOR`. Pagination runs **after** filtering."

    def locked(quote: str) -> bool:
        case = _spec_case("test_x")
        case.evidence_quote = quote
        return verify_and_lock_cases([case], spec)[0].locked

    assert locked("invalid cursors return `422 INVALID_CURSOR`")
    assert locked("invalid cursors return 422 INVALID_CURSOR")
    assert locked("Pagination runs after filtering")
    assert not locked("invalid cursors return 400 INVALID_CURSOR")
    assert not locked("invalid cursor returns 422 INVALID_CURSOR")
    assert not locked("`` ** `` ** ``")


def test_mutant_feedback_asks_for_an_observable_difference() -> None:
    outcome = MutantOutcome(Mutant("m1", "mod.py", "`a or b` changed to `a and b`", ""), False, "survived")
    feedback = agent_main._format_survived_mutants(MutationReport(1, 0, (outcome,), (), (outcome,)))
    assert "error message" in feedback
    assert "original and the changed code" in feedback


def test_frontend_context_shows_the_modules_the_model_has_to_mock() -> None:
    ctx = build_target_context(REPO_ROOT, load_targets(TARGETS_YAML, REPO_ROOT)[-1])
    # Without these the model guesses which module exports what, and which fields a result has.
    assert "features/submissions/api.ts (imported by the target)" in ctx.full_sources
    assert "features/submissions/submissionDetail.tsx (imported by the target)" in ctx.full_sources
    assert "export interface ReviewCreateResponse" in ctx.full_sources
    assert ctx.full_sources.count("export function SubmissionDetailView(") == 1  # a target, not repeated
    assert "SubmissionDetailPage.mock.tsx" not in ctx.full_sources
    assert "ReviewCreateResponse" not in ctx.signatures  # the planning call stays blind to code


def test_backend_context_shows_the_definitions_the_target_uses() -> None:
    targets = {t.name: t for t in load_targets(TARGETS_YAML, REPO_ROOT)}
    pagination = build_target_context(REPO_ROOT, targets["pagination_cursor_and_page"])
    # The model must see that this helper raises HTTPException, and which fields a Page has.
    assert "apps/api/app/shared/errors.py (used by the target)" in pagination.full_sources
    assert "raise HTTPException(status_code=status_code, detail=detail)" in pagination.full_sources
    assert "class Page[T](ContractModel):" in pagination.full_sources
    assert pagination.full_sources.count("def build_page[T](") == 1  # a target, not repeated
    assert "raise HTTPException" not in pagination.signatures  # planning stays blind to code

    controller = build_target_context(REPO_ROOT, targets["preset_import_upload_guard"])
    assert "MAX_SAMPLE_BYTES = 25 * 1024 * 1024" in controller.full_sources
    assert "class PresetImportView(" in controller.full_sources
    assert "def analyze_preset_docx(" in controller.full_sources
    assert "class PresetOptionView(" not in controller.full_sources  # unused by this target

    # Models are re-exported by the `app.core.models` package; table names matter for SQL checks.
    query = build_target_context(REPO_ROOT, targets["submission_visibility_query"])
    assert '__tablename__ = "submissions"' in query.full_sources
    assert '__tablename__ = "workspace_members"' in query.full_sources


@pytest.mark.skipif(importlib.util.find_spec("sqlalchemy") is None, reason="sqlalchemy required")
def test_data_access_rules_ask_for_checks_on_the_statement(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.syspath_prepend(str(REPO_ROOT / "apps" / "api"))
    from app.core.models import User
    from sqlalchemy import select

    calls: list[dict[str, Any]] = []

    def create(**kwargs: Any) -> SimpleNamespace:
        calls.append(kwargs)
        return SimpleNamespace(output_text=json.dumps({"code": "x = 1"}), usage=None)

    client = GeminiAgentClient(
        api_key="test", client=SimpleNamespace(interactions=SimpleNamespace(create=create))
    )
    targets = {t.group: t for t in load_targets(TARGETS_YAML, REPO_ROOT)}
    for group in ("data-access", "service"):
        client.generate_tests(build_target_context(REPO_ROOT, targets[group]), [])
    assert "complete `detail`" in calls[1]["system_instruction"]
    # A fake session returns whatever the test says, so only the statement proves the query.
    assert "literal_binds" in calls[0]["system_instruction"]
    assert "in every test" in calls[0]["system_instruction"]
    assert "literal_binds" not in calls[1]["system_instruction"]
    # What the rules say about the SQL text must match what SQLAlchemy really prints.
    recipe = "sql = ' '.join(str(stmt.compile(compile_kwargs={'literal_binds': True})).split())"
    assert recipe in calls[0]["system_instruction"]
    assert "`.is_(True)` prints as `IS true`" in calls[0]["system_instruction"]
    assert "same operand order as the source" in calls[0]["system_instruction"]
    stmt = select(User.id).where(User.id == 7, User.is_active.is_(True))
    scope: dict[str, Any] = {"stmt": stmt}
    exec(recipe, scope)  # noqa: S102 - the recipe is a constant from our own prompt
    assert scope["sql"] == "SELECT users.id FROM users WHERE users.id = 7 AND users.is_active IS true"


def test_repair_of_unparsable_code_is_not_rejected_forever() -> None:
    broken = 'def test_a() -> None:\n    assert ""user".id = 1" in sql\n'
    fixed = "def test_a() -> None:\n    assert 'user.id = 1' in sql\n"
    # Nothing can be locked in code that never parsed.
    assert check_locked_assertions(broken, fixed, {"test_a"}, "backend") == []
    # Once code parses, a repair may neither break it nor change its assertions.
    assert check_locked_assertions(fixed, broken, {"test_a"}, "backend")
    assert check_locked_assertions(fixed, fixed.replace("= 1", "= 2"), {"test_a"}, "backend")


def test_report_lists_the_tests_that_really_ran(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, target = _make_mini_repo(tmp_path)
    locked = _spec_case("test_exact_equal_not_overdue")
    renamed = PlannedCase("test_old_name", "normal", "inferred_from_code", "", "", "")
    passed = {"test_exact_equal_not_overdue": "passed"}
    checks = iter(
        [
            CheckResult(ok=False, stage="pytest", output="boom", test_statuses={**passed, "test_old_name": "failed"}),
            CheckResult(
                ok=True,
                stage="all",
                output="",
                test_statuses={**passed, "test_added_error": "passed", "test_unannounced": "passed"},
            ),
        ]
    )
    monkeypatch.setattr(agent_main, "run_checks", lambda *_a, **_k: next(checks))
    monkeypatch.setattr(
        agent_main, "run_target_mutations", lambda *_a, **_k: MutationReport(1, 1, (), (), ())
    )
    llm = FakeLLM([locked, renamed], "def test_exact_equal_not_overdue() -> None:\n    assert True\n")
    llm.repair_cases = [
        PlannedCase("test_added_error", "error", "inferred_from_code", "", "", ""),
        PlannedCase("test_never_written", "error", "inferred_from_code", "", "", ""),
    ]
    result = agent_main.run_target(repo, target, llm, python_exe=sys.executable)
    assert result.outcome == "accepted"
    text = render_markdown([result], RunMetadata("fake", 1, 1, 2, 1.0, "abc1234"))
    assert "test_old_name" not in text  # replaced during a repair
    assert "test_never_written" not in text
    assert "| `test_added_error` | error |" in text
    assert "| `test_unannounced` | – |" in text
    # normal, boundary, error, then all tests that ran
    assert "| **Nhận** | 0 | 1 | 1 | 3 | 1/1 |" in text


class PlanHookLLM(FakeLLM):
    """Runs `on_plan(target name)` inside the planning call of each target."""

    def __init__(self, on_plan: Callable[[str], None]) -> None:
        super().__init__([_spec_case("test_exact_equal_not_overdue")], "code")
        self._on_plan = on_plan

    def plan_cases(self, ctx: TargetContext) -> list[PlannedCase]:
        self._on_plan(ctx.target.name)
        return super().plan_cases(ctx)


def _three_targets_with_passing_gates(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[Path, list[Target]]:
    repo, target = _make_mini_repo(tmp_path)
    monkeypatch.setattr(
        agent_main,
        "run_checks",
        lambda *_a, **_k: CheckResult(
            ok=True, stage="all", output="", test_statuses={"test_exact_equal_not_overdue": "passed"}
        ),
    )
    monkeypatch.setattr(
        agent_main, "run_target_mutations", lambda *_a, **_k: MutationReport(1, 1, (), (), ())
    )
    return repo, [
        replace(target, name=name, output_path=f"apps/api/tests/unit_agent/test_{name}.py")
        for name in ("first", "second", "third")
    ]


def test_targets_run_at_the_same_time_and_stay_in_order(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, targets = _three_targets_with_passing_gates(tmp_path, monkeypatch)
    all_started = threading.Barrier(3, timeout=10)  # breaks unless all three overlap
    delays = {"first": 0.3, "second": 0.1, "third": 0.0}

    def on_plan(name: str) -> None:
        all_started.wait()
        time.sleep(delays[name])  # the first target finishes last

    llm = PlanHookLLM(on_plan)
    exit_code, results, (report, _) = agent_main.run_all(
        repo, targets, llm, python_exe=sys.executable, report_filename="jobs.md", jobs=3
    )
    assert exit_code == 0, [r.final_error for r in results]
    assert [r.target.name for r in results] == ["first", "second", "third"]
    assert [r.llm_calls for r in results] == [2, 2, 2]  # not the calls of the other targets
    assert llm.usage.calls == 6
    assert llm.usage.total_tokens == 3 * 450
    text = report.read_text(encoding="utf-8")
    assert text.index("`first`") < text.index("`second`") < text.index("`third`")
    assert all((repo / t.output_path).is_file() for t in targets)


def test_env_error_stops_waiting_targets_and_keeps_finished_ones(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, targets = _three_targets_with_passing_gates(tmp_path, monkeypatch)
    planned: list[str] = []
    second_failed = threading.Event()

    def on_plan(name: str) -> None:
        planned.append(name)
        if name == "second":
            second_failed.set()
            raise EnvError("Gemini quota exhausted")
        assert second_failed.wait(10)
        time.sleep(0.2)

    exit_code, results, _ = agent_main.run_all(
        repo, targets, PlanHookLLM(on_plan), python_exe=sys.executable, report_filename="env.md", jobs=2
    )
    assert exit_code == 2
    assert [(r.target.name, r.outcome) for r in results] == [("first", "accepted"), ("second", "env_error")]
    assert sorted(planned) == ["first", "second"]


def test_job_count_is_capped(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(os, "cpu_count", lambda: 16)
    assert agent_main.effective_jobs(3) == 3
    assert agent_main.effective_jobs(50) == agent_main.MAX_JOBS
    monkeypatch.setattr(os, "cpu_count", lambda: 4)
    assert agent_main.effective_jobs(3) == 1  # each target can use three processes at once
    monkeypatch.setattr(os, "cpu_count", lambda: None)
    assert agent_main.effective_jobs(3) == 1
    with pytest.raises(SystemExit):
        agent_main.main(["--jobs", "0"])


def test_each_thread_gets_its_own_gemini_client(monkeypatch: pytest.MonkeyPatch) -> None:
    # genai.Client builds `interactions` lazily without a lock, so threads must not share one.
    fake_genai = SimpleNamespace(Client=lambda **_k: SimpleNamespace())
    monkeypatch.setitem(sys.modules, "google.genai", fake_genai)
    client = GeminiAgentClient(api_key="test")
    seen: list[object] = []
    thread = threading.Thread(target=lambda: seen.append(client._get_client()))
    thread.start()
    thread.join()
    assert client._get_client() is client._get_client()
    assert client._get_client() is not seen[0]


@pytest.mark.parametrize("kind", ["backend", "frontend"])
def test_checks_of_one_target_run_together_in_a_fixed_report_order(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    repo, target = _make_mini_repo(tmp_path)
    if kind == "frontend":
        target = replace(target, kind="frontend", output_path="apps/web/src/x.test.tsx")
    order = ["pytest", "ruff", "mypy"] if kind == "backend" else ["vitest", "eslint", "tsc"]
    together = threading.Barrier(3, timeout=10)
    fixed = threading.Event()

    def fake_cmd(cmd: list[str], *_args: object, **_kwargs: object) -> tuple[int, str, bool]:
        if "--fix" in cmd:
            fixed.set()
            return 0, "", False
        assert fixed.is_set()  # nothing may read the file while the autofix changes it
        together.wait()
        tool = next(name for name in order if name in cmd)
        time.sleep(0.05 * (3 - order.index(tool)))  # the first in the report finishes last
        return 1, f"{tool} failed", False

    monkeypatch.setattr(agent_runner, "_run_cmd", fake_cmd)
    monkeypatch.setattr(agent_runner, "_node_bin", lambda _dir, name: name)
    result = run_checks(target, repo, "x = 1\n", python_exe="python")
    assert [result.output.index(f"[{name}]") for name in order] == sorted(
        result.output.index(f"[{name}]") for name in order
    )
    assert result.stage == order[0]


def test_mutant_run_stops_early_but_only_a_failed_body_kills(tmp_path: Path) -> None:
    repo, target = _make_mini_repo(tmp_path)
    (repo / "apps/api/pyproject.toml").write_text(
        '[tool.pytest.ini_options]\npythonpath = ["."]\n', encoding="utf-8"
    )
    log = tmp_path / "ran.txt"
    header = (
        "import pytest\nfrom app.sample import is_late\n\n"
        f"def note(name):\n    with open({str(log)!r}, 'a') as f:\n        f.write(name + '\\n')\n\n"
        "@pytest.fixture\ndef needs_original():\n    if is_late(5, 5):\n        raise RuntimeError('setup')\n\n"
    )
    first = "def test_first():\n    note('first')\n    assert is_late(5, 5) is False\n\n"
    second = "def test_second():\n    note('second')\n    assert is_late(5, 5) is False\n\n"
    setup_error = "def test_setup_error(needs_original):\n    note('setup')\n\n"
    test_file = repo / target.output_path
    test_file.parent.mkdir(parents=True, exist_ok=True)

    def kill_reason(code: str) -> tuple[bool, str]:
        test_file.write_text(header + code, encoding="utf-8")
        outcome = run_target_mutations(target, repo, python_exe=resolve_python(REPO_ROOT)).outcomes[0]
        return outcome.killed, outcome.reason

    assert kill_reason(first + second) == (True, "killed by test_first")
    assert log.read_text(encoding="utf-8").split() == ["first"]
    # An error in a fixture comes first, but a later test body does fail: still killed.
    assert kill_reason(setup_error + second) == (True, "killed by test_second")
    # Only a fixture error: never counted as killed.
    assert kill_reason(setup_error)[0] is False


def test_vitest_caches_stay_inside_the_temp_copy(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # node_modules is a link to the real folder, so its default caches are shared by all targets.
    commands: list[list[str]] = []

    def fake_cmd(cmd: list[str], *_args: object, **_kwargs: object) -> tuple[int, str, bool]:
        commands.append(cmd)
        return 0, "", False

    monkeypatch.setattr(agent_runner, "_run_cmd", fake_cmd)
    monkeypatch.setattr(agent_runner, "_node_bin", lambda _dir, name: name)
    _run_vitest_single(tmp_path, "src/x.test.ts", {}, 60)
    assert "--cache=false" in commands[0]
    assert f"--fsModuleCachePath={tmp_path / '.vitest-cache'}" in commands[0]


def test_report_shows_where_the_time_of_each_target_went(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, targets = _three_targets_with_passing_gates(tmp_path, monkeypatch)
    answers = {"cases": [{"test_name": "test_x", "category": "normal", "source": "inferred_from_code"}], "code": "x"}

    def create(**kwargs: Any) -> SimpleNamespace:
        time.sleep(0.6 if "Target: first " in kwargs["input"] else 0.0)  # only its planning call waits
        return SimpleNamespace(output_text=json.dumps(answers), usage=None)

    client = GeminiAgentClient(
        api_key="test", client=SimpleNamespace(interactions=SimpleNamespace(create=create))
    )
    _, results, (report, _) = agent_main.run_all(
        repo, targets, client, python_exe=sys.executable, report_filename="time.md", jobs=3
    )
    assert 0.6 <= results[0].model_seconds <= results[0].duration_seconds
    assert results[1].model_seconds < 0.5  # waiting time of another target is not counted
    text = report.read_text(encoding="utf-8")
    assert "- **Từng target:**" in text
    assert "`first`: 1s, chờ model 1s, 2 lượt gọi, 0 lượt sửa" in text
