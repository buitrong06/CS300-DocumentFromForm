"""Self-tests for the Lean testing agent using a fake Gemini client."""

from __future__ import annotations

import importlib.util
import shutil
import sys
from pathlib import Path

import pytest

from tools.testing_agent import __main__ as agent_main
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
from tools.testing_agent.gemini import UsageStats
from tools.testing_agent.micro_mutant import (
    Mutant,
    MutantOutcome,
    MutationReport,
    generate_frontend_mutants,
    generate_py_mutants,
    run_mutation_gate,
)
from tools.testing_agent.runner import (
    CheckResult,
    EnvError,
    _create_dir_link,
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
    ) -> str:
        self.usage.add(150, 80, 230)
        return self._repairs.pop(0) if self._repairs else prev_code


def test_load_targets_and_context_hides_bodies_in_call1() -> None:
    targets = load_targets(TARGETS_YAML, REPO_ROOT)
    assert [t.name for t in targets] == [
        "tasks_deadline_and_overdue",
        "submission_detail_b2_conflict",
    ]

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

    frontend_ctx = build_target_context(REPO_ROOT, targets[1], include_specs=True)
    assert "export function SubmissionDetailPage()" in frontend_ctx.signatures
    assert "setReloadNonce" not in frontend_ctx.signatures
    assert "409 SUBMISSION_NOT_LATEST" in frontend_ctx.spec_text

    no_spec_ctx = build_target_context(REPO_ROOT, targets[1], include_specs=False)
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
    fe_mutants = generate_frontend_mutants(REPO_ROOT, targets[1])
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
    assert results[0].llm_calls == 4  # 2 generate + 2 repair max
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

    # Real repo must remain untouched (no unit_agent file written).
    assert not (REPO_ROOT / backend_target.output_path).exists()
