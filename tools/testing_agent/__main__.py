"""CLI entrypoint and sequential orchestrator for the Lean testing agent."""

from __future__ import annotations

import argparse
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from tools.testing_agent.context import (
    PlannedCase,
    Target,
    build_target_context,
    load_targets,
    verify_and_lock_cases,
)
from tools.testing_agent.gemini import DEFAULT_MODEL, AgentLLM, GeminiAgentClient
from tools.testing_agent.micro_mutant import MutationReport
from tools.testing_agent.report import (
    RunMetadata,
    SuspectedBugDetail,
    TargetOutcome,
    TargetResult,
    detect_git_commit,
    write_reports,
)
from tools.testing_agent.runner import (
    CheckResult,
    EnvError,
    check_locked_assertions,
    find_unproven_spec_cases,
    prepare_temp_workspace,
    resolve_python,
    run_checks,
    run_target_mutations,
    save_accepted_test,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
MAX_REPAIRS = 4
DEFAULT_JOBS = 3
# More targets at once would run into the Gemini request limit.
MAX_JOBS = 4


def _format_survived_mutants(report: MutationReport) -> str:
    lines = [
        f"Mutation gate failed: killed {report.killed}/{report.total}. Surviving mutants:"
    ]
    for item in report.survived:
        lines.append(f"- {item.mutant.id}: {item.mutant.description} ({item.reason})")
    lines.append(
        "Your tests pass on both versions. For each mutant, find an input where the original and the changed code "
        "give a different observable result (return value, error message, status, rendered text, calls made), "
        "then add a test that asserts the exact result of the original code."
    )
    return "\n".join(lines)


def _failure_signature(stage: str, check: CheckResult, mutants: MutationReport | None) -> tuple[str, ...]:
    if mutants is not None:
        return (stage, *sorted(o.mutant.id for o in mutants.survived))
    return (stage, *(sorted(check.failed_tests) or [check.output]))


def _match_locked_failures(
    cases: list[PlannedCase],
    check: CheckResult,
) -> list[SuspectedBugDetail]:
    bugs: list[SuspectedBugDetail] = []
    # Code that also fails lint or types is a broken test, not evidence against the app.
    if check.stage not in ("pytest", "vitest") or not check.failed_tests or check.has_static_errors:
        return bugs
    for case in cases:
        if not case.locked:
            continue
        if case.test_name in check.failed_tests:
            bugs.append(
                SuspectedBugDetail(
                    test_name=case.test_name,
                    evidence_quote=case.evidence_quote,
                    expected_behavior=case.expected_behavior,
                    actual_error=check.failed_tests[case.test_name] or check.output[-1500:],
                )
            )
    return bugs


def _update_case_flip_tracking(
    cases: list[PlannedCase],
    prev_statuses: dict[str, str],
    new_statuses: dict[str, str],
) -> None:
    for case in cases:
        if (
            prev_statuses.get(case.test_name) == "failed"
            and new_statuses.get(case.test_name) == "passed"
        ):
            case.flipped_fail_to_pass = True


def effective_jobs(requested: int) -> int:
    """Each target can run tests, lint and typecheck at once, so allow one target per 3 CPUs."""
    return max(1, min(requested, MAX_JOBS, (os.cpu_count() or 1) // 3))


def _add_new_cases(cases: list[PlannedCase], extra_cases: list[PlannedCase]) -> None:
    known = {c.test_name for c in cases}
    for extra in extra_cases:
        if extra.test_name not in known:
            cases.append(extra)
            known.add(extra.test_name)


def run_target(
    repo_root: Path,
    target: Target,
    llm: AgentLLM,
    *,
    python_exe: str,
    include_specs: bool = True,
    dry_run: bool = False,
) -> TargetResult:
    started = time.monotonic()
    calls_before = llm.usage.calls_in_this_thread
    wait_before = llm.usage.seconds_in_this_thread
    ctx = build_target_context(repo_root, target, include_specs=include_specs)

    # Call 1: spec-first case list (no function body).
    raw_cases = llm.plan_cases(ctx)
    cases = verify_and_lock_cases(raw_cases, ctx.spec_text)

    # Call 2: generate tests with full source + sample test.
    code, extra_cases = llm.generate_tests(ctx, cases)
    _add_new_cases(cases, extra_cases)

    locked_names = {c.test_name for c in cases if c.locked}
    repairs_used = 0
    last_check = CheckResult(ok=False, stage="init", output="")
    last_mutants: MutationReport | None = None
    prev_statuses: dict[str, str] = {}

    with prepare_temp_workspace(repo_root, target.kind) as temp_root:
        pending_guard_feedback: str | None = None
        last_signature: tuple[str, ...] | None = None
        checked_failure = ""
        while True:
            if pending_guard_feedback is None:
                last_check = run_checks(target, temp_root, code, python_exe=python_exe)
                if prev_statuses and last_check.test_statuses:
                    _update_case_flip_tracking(cases, prev_statuses, last_check.test_statuses)
                if last_check.test_statuses:
                    prev_statuses = dict(last_check.test_statuses)
                if last_check.code:
                    code = last_check.code

                if last_check.ok:
                    unproven = find_unproven_spec_cases(last_check.test_statuses, locked_names)
                    if unproven:
                        last_check = CheckResult(
                            ok=False,
                            stage="missing_spec_case",
                            output="These LOCKED spec cases have no passing test with that exact name. "
                            "Add them:\n" + "\n".join(f"- {name}" for name in unproven),
                            test_statuses=last_check.test_statuses,
                        )

                if last_check.ok:
                    last_mutants = run_target_mutations(target, temp_root, python_exe=python_exe)
                    if last_mutants.all_killed:
                        if not dry_run:
                            save_accepted_test(repo_root / target.output_path, code)
                        return TargetResult(
                            target=target,
                            outcome="accepted",
                            test_names=tuple(last_check.test_statuses),
                            cases=cases,
                            mutation_report=last_mutants,
                            repairs_used=repairs_used,
                            llm_calls=llm.usage.calls_in_this_thread - calls_before,
                            duration_seconds=time.monotonic() - started,
                            model_seconds=llm.usage.seconds_in_this_thread - wait_before,
                            final_stage="mutant_gate",
                            generated_code=code,
                        )
                    failure_stage = "mutant_gate"
                    failure_detail = _format_survived_mutants(last_mutants)
                else:
                    last_mutants = None
                    failure_stage = last_check.stage
                    failure_detail = last_check.output
                signature = _failure_signature(failure_stage, last_check, last_mutants)
                if signature == last_signature:
                    failure_detail = (
                        "Your previous edit did not fix this failure. Trace the target source step by step "
                        "to find why it happens, then use a different approach.\n" + failure_detail
                    )
                last_signature = signature
                checked_failure = f"Original failure ({failure_stage}):\n{failure_detail}"
            else:
                failure_stage = "locked_assertion_guard"
                failure_detail = pending_guard_feedback
                pending_guard_feedback = None

            if repairs_used >= MAX_REPAIRS:
                break

            repairs_used += 1
            for case in cases:
                if (
                    failure_stage == "mutant_gate"
                    or case.test_name in last_check.failed_tests
                    or not last_check.test_statuses
                ):
                    case.repairs += 1

            candidate_code, extra_cases = llm.repair_tests(
                ctx, cases, code, failure_stage, failure_detail
            )
            lock_violations = check_locked_assertions(code, candidate_code, locked_names, target.kind)
            if lock_violations:
                # Reject weakened code without discarding the underlying failure state.
                pending_guard_feedback = (
                    "Rejected edit that modified locked spec assertions:\n"
                    + "\n".join(lock_violations)
                    + "\nKeep every locked assertion exactly as it is. Change setup or mocks instead, or put "
                    "new assertions in a new test. For a type error on a locked assertion, only append "
                    "`# type: ignore[<mypy code>]` to that line.\n\n"
                    + checked_failure
                )
                continue
            code = candidate_code
            _add_new_cases(cases, extra_cases)

    suspected_bugs = _match_locked_failures(cases, last_check)
    outcome: TargetOutcome
    if suspected_bugs:
        outcome = "suspected_app_bug"
    elif last_mutants is not None and not last_mutants.all_killed:
        outcome = "weak_tests"
    else:
        outcome = "generation_failed"

    return TargetResult(
        target=target,
        outcome=outcome,
        cases=cases,
        mutation_report=last_mutants,
        repairs_used=repairs_used,
        llm_calls=llm.usage.calls_in_this_thread - calls_before,
        duration_seconds=time.monotonic() - started,
        model_seconds=llm.usage.seconds_in_this_thread - wait_before,
        final_stage=last_check.stage if last_mutants is None else "mutant_gate",
        final_error=last_check.output if last_mutants is None else _format_survived_mutants(last_mutants),
        generated_code=code,
        suspected_bugs=suspected_bugs,
    )


def run_all(
    repo_root: Path,
    targets: list[Target],
    llm: AgentLLM,
    *,
    python_exe: str,
    include_specs: bool = True,
    dry_run: bool = False,
    report_filename: str | None = None,
    jobs: int = 1,
) -> tuple[int, list[TargetResult], tuple[Path, Path]]:
    started = time.monotonic()
    env_failed = threading.Event()

    def run_one(target: Target) -> TargetResult | None:
        if env_failed.is_set():
            return None  # a missing tool or used-up quota would fail this target as well
        try:
            return run_target(
                repo_root,
                target,
                llm,
                python_exe=python_exe,
                include_specs=include_specs,
                dry_run=dry_run,
            )
        except EnvError as exc:
            env_failed.set()
            return TargetResult(
                target=target,
                outcome="env_error",
                final_stage="env",
                final_error=str(exc),
            )
        except Exception as exc:  # noqa: BLE001 - one unusable model answer must not lose the other targets
            return TargetResult(
                target=target,
                outcome="generation_failed",
                final_stage="agent_error",
                final_error=f"{type(exc).__name__}: {exc}",
            )

    with ThreadPoolExecutor(max_workers=max(1, jobs)) as pool:
        results = [res for res in pool.map(run_one, targets) if res is not None]

    meta = RunMetadata(
        model=llm.model,
        input_tokens=llm.usage.input_tokens,
        output_tokens=llm.usage.output_tokens,
        total_tokens=llm.usage.total_tokens,
        duration_seconds=time.monotonic() - started,
        commit_sha=detect_git_commit(repo_root),
        include_specs=include_specs,
    )
    report_paths = write_reports(repo_root, results, meta, filename=report_filename)

    if env_failed.is_set():
        exit_code = 2
    elif all(r.outcome == "accepted" for r in results) and len(results) == len(targets):
        exit_code = 0
    else:
        exit_code = 1
    return exit_code, results, report_paths


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Lean 7-file spec-first unit testing agent.")
    parser.add_argument(
        "--targets-file",
        default="tools/testing_agent/targets.yaml",
        help="Path to targets.yaml relative to repo root.",
    )
    parser.add_argument(
        "--target",
        action="append",
        dest="selected_targets",
        help="Run only the specified target name(s).",
    )
    parser.add_argument("--model", default=DEFAULT_MODEL, help="Gemini model name.")
    parser.add_argument(
        "--no-spec",
        action="store_true",
        help="Omit specification excerpts (for control comparison).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Run all gates without writing accepted tests into the repository.",
    )
    parser.add_argument(
        "--jobs",
        type=int,
        default=DEFAULT_JOBS,
        help=f"Targets to run at the same time (default {DEFAULT_JOBS}, at most {MAX_JOBS} "
        "and one per 3 CPUs).",
    )
    args = parser.parse_args(argv)
    if args.jobs < 1:
        parser.error("--jobs must be at least 1")

    targets_path = (REPO_ROOT / args.targets_file).resolve()
    targets = load_targets(targets_path, REPO_ROOT)
    if args.selected_targets:
        wanted = set(args.selected_targets)
        targets = [t for t in targets if t.name in wanted]
        missing = wanted - {t.name for t in targets}
        if missing:
            print(f"Unknown target(s): {', '.join(sorted(missing))}", file=sys.stderr)
            return 2

    llm = GeminiAgentClient(model=args.model)
    python_exe = resolve_python(REPO_ROOT)
    exit_code, results, (e2e_report, docs_report) = run_all(
        REPO_ROOT,
        targets,
        llm,
        python_exe=python_exe,
        include_specs=not args.no_spec,
        dry_run=args.dry_run,
        jobs=effective_jobs(args.jobs),
    )
    for r in results:
        print(f"[{r.outcome}] {r.target.name} (calls={r.llm_calls}, repairs={r.repairs_used})")
    print(f"Reports written:\n  - {e2e_report}\n  - {docs_report}")
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
