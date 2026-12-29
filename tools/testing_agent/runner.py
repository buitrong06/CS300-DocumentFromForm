"""Safe temp-workspace execution, static guards, locked-assertion checks, and tool runners."""

from __future__ import annotations

import ast
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

from tools.testing_agent.context import Target, TargetKind
from tools.testing_agent.micro_mutant import MutationReport, run_mutation_gate

UNREACHABLE_DB_URL = "postgresql+psycopg://unit:unit@127.0.0.1:1/unit_disabled"

_FORBIDDEN_PY_MODULES = {
    "subprocess",
    "socket",
    "urllib",
    "http",
    "requests",
    "httpx",
    "aiohttp",
    "psycopg",
    "psycopg2",
}
_FORBIDDEN_TS_PATTERNS = (
    re.compile(r"""(?:from|require\s*\()\s*['"](?:node:)?(?:child_process|fs|http|https|net|dgram)['"]"""),
    re.compile(r"\beval\s*\("),
    re.compile(r"\bnew\s+Function\s*\("),
    re.compile(r"""\bfetch\s*\(\s*['"]https?://"""),
)
_PYTEST_RESULT_RE = re.compile(
    r"^(PASSED|FAILED|ERROR)\s+([^\s]+?::([^\s\[]+)(?:\[[^\]]+\])?)(.*)", re.MULTILINE
)


# Copying the repository must not overlap with another target saving its accepted test there.
_REPO_FILES_LOCK = threading.Lock()


class EnvError(RuntimeError):
    """Missing tool, API key, quota exhaustion, or broken environment (exit code 2)."""


@dataclass
class CheckResult:
    ok: bool
    stage: str
    output: str
    test_statuses: dict[str, str] = field(default_factory=dict)
    failed_tests: dict[str, str] = field(default_factory=dict)
    timed_out: bool = False
    # Test code as it was checked, after automatic lint fixes.
    code: str = ""
    has_static_errors: bool = False


def sanitized_env() -> dict[str, str]:
    env = dict(os.environ)
    for key in list(env):
        if key == "GEMINI_API_KEY" or key.startswith("GEMINI_"):
            env.pop(key, None)
    env["DATABASE_URL"] = UNREACHABLE_DB_URL
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return env


def resolve_python(repo_root: Path) -> str:
    override = os.environ.get("UNIT_TEST_PYTHON")
    if override:
        return override
    for candidate in (
        repo_root / "apps" / "api" / ".venv" / "Scripts" / "python.exe",
        repo_root / "apps" / "api" / ".venv" / "bin" / "python",
    ):
        if candidate.is_file():
            return str(candidate)
    return sys.executable


def _is_link_or_junction(path: Path) -> bool:
    if path.is_symlink():
        return True
    is_junction = getattr(os.path, "isjunction", None)
    return bool(is_junction and is_junction(path))


def remove_link_safely(path: Path) -> None:
    """Remove a symlink or Windows directory junction without touching its target."""
    if not _is_link_or_junction(path):
        return
    if os.name == "nt" and path.is_dir():
        os.rmdir(path)
    else:
        path.unlink()


def _create_dir_link(link_path: Path, target_path: Path) -> None:
    if os.name == "nt":
        try:
            import _winapi

            _winapi.CreateJunction(str(target_path), str(link_path))
            return
        except (ImportError, AttributeError):
            pass
        except OSError as exc:
            raise EnvError(f"Failed to create directory junction for node_modules: {exc}") from exc
        proc = subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(link_path), str(target_path)],
            check=False,
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            raise EnvError(f"Failed to create directory junction for node_modules: {proc.stderr}")
    else:
        os.symlink(target_path, link_path, target_is_directory=True)


def _find_node_modules(repo_root: Path) -> Path:
    direct = repo_root / "apps" / "web" / "node_modules"
    if direct.is_dir():
        return direct
    override = os.environ.get("TESTING_AGENT_NODE_MODULES")
    if override and Path(override).is_dir():
        return Path(override)
    raise EnvError(
        f"apps/web/node_modules not found at {direct}. Run npm install in apps/web first."
    )


@contextmanager
def prepare_temp_workspace(repo_root: Path, kind: TargetKind) -> Iterator[Path]:
    """Create an isolated temporary copy of backend or frontend code and clean up safely."""
    temp_root = Path(tempfile.mkdtemp(prefix="testing_agent_"))
    links_to_remove: list[Path] = []
    try:
        with _REPO_FILES_LOCK:
            if kind == "backend":
                api_src = repo_root / "apps" / "api"
                api_dst = temp_root / "apps" / "api"
                api_dst.mkdir(parents=True, exist_ok=True)
                shutil.copytree(
                    api_src / "app",
                    api_dst / "app",
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
                )
                shutil.copy2(api_src / "pyproject.toml", api_dst / "pyproject.toml")
                (api_dst / "tests" / "unit_agent").mkdir(parents=True, exist_ok=True)
            else:
                web_src = repo_root / "apps" / "web"
                web_dst = temp_root / "apps" / "web"
                web_dst.mkdir(parents=True, exist_ok=True)
                shutil.copytree(web_src / "src", web_dst / "src")
                for cfg in web_src.iterdir():
                    if cfg.is_file() and cfg.name != ".env":
                        shutil.copy2(cfg, web_dst / cfg.name)
                nm_src = _find_node_modules(repo_root)
                nm_dst = web_dst / "node_modules"
                _create_dir_link(nm_dst, nm_src)
                links_to_remove.append(nm_dst)
        yield temp_root
    finally:
        for link in links_to_remove:
            remove_link_safely(link)
        shutil.rmtree(temp_root, ignore_errors=True)


def save_accepted_test(dest: Path, code: str) -> None:
    with _REPO_FILES_LOCK:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(code, encoding="utf-8")


def _uses_tmp_path(node: ast.AST) -> bool:
    return any(isinstance(sub, ast.Name) and sub.id == "tmp_path" for sub in ast.walk(node))


def check_test_safety(code: str, kind: TargetKind) -> list[str]:
    """Reject subprocess, network calls, DB engine creation, or writes outside tmp_path."""
    violations: list[str] = []
    if kind == "backend":
        try:
            tree = ast.parse(code)
        except SyntaxError as exc:
            return [f"SyntaxError: {exc}"]

        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    root = alias.name.split(".")[0]
                    if root in _FORBIDDEN_PY_MODULES:
                        violations.append(f"Forbidden import: {alias.name}")
            elif isinstance(node, ast.ImportFrom) and node.module:
                root = node.module.split(".")[0]
                if root in _FORBIDDEN_PY_MODULES:
                    violations.append(f"Forbidden import from: {node.module}")
            elif isinstance(node, ast.Call):
                func = node.func
                if isinstance(func, ast.Attribute):
                    if func.attr in ("system", "popen", "create_engine"):
                        violations.append(f"Forbidden call: .{func.attr}()")
                    if func.attr in ("write_text", "write_bytes") and not _uses_tmp_path(func.value):
                        violations.append(f"File write outside tmp_path: .{func.attr}()")
                elif isinstance(func, ast.Name):
                    if func.id in ("eval", "exec", "create_engine"):
                        violations.append(f"Forbidden call: {func.id}()")
                    elif func.id == "open":
                        mode_arg: ast.AST | None = node.args[1] if len(node.args) > 1 else None
                        for kw in node.keywords:
                            if kw.arg == "mode":
                                mode_arg = kw.value
                        if (
                            isinstance(mode_arg, ast.Constant)
                            and isinstance(mode_arg.value, str)
                            and any(ch in mode_arg.value for ch in ("w", "a", "x", "+"))
                        ):
                            target_arg = node.args[0] if node.args else None
                            if target_arg is None or not _uses_tmp_path(target_arg):
                                violations.append("File write via open() outside tmp_path")
        return violations

    for pattern in _FORBIDDEN_TS_PATTERNS:
        if pattern.search(code):
            violations.append(f"Forbidden frontend pattern matched: {pattern.pattern}")
    return violations


def _extract_py_func_assertions(code: str) -> dict[str, list[str]]:
    tree = ast.parse(code)
    result: dict[str, list[str]] = {}
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            items: list[str] = []
            for sub in ast.walk(node):
                if isinstance(sub, ast.Assert):
                    items.append(ast.dump(sub))
                elif isinstance(sub, ast.With):
                    for item in sub.items:
                        ctx = item.context_expr
                        if (
                            isinstance(ctx, ast.Call)
                            and isinstance(ctx.func, ast.Attribute)
                            and ctx.func.attr == "raises"
                        ):
                            items.append(ast.dump(ctx))
            result[node.name] = items
    return result


def _extract_ts_test_expects(code: str) -> dict[str, list[str]]:
    """Extract normalized expect(...) lines grouped by it()/test() name."""
    result: dict[str, list[str]] = {}
    pattern = re.compile(r"""\b(?:it|test)\s*\(\s*(['"`])(.+?)\1\s*,""")
    for match in pattern.finditer(code):
        name = match.group(2)
        brace_start = code.find("{", match.end())
        if brace_start == -1:
            continue
        depth = 0
        pos = brace_start
        while pos < len(code):
            ch = code[pos]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    body = code[brace_start : pos + 1]
                    expects = [
                        " ".join(line.strip().split())
                        for line in body.splitlines()
                        if "expect(" in line
                    ]
                    result[name] = expects
                    break
            pos += 1
    return result


def check_locked_assertions(
    prev_code: str,
    new_code: str,
    locked_test_names: set[str],
    kind: TargetKind,
) -> list[str]:
    """Reject any repair that removes or alters assertions in locked spec cases."""
    if not locked_test_names:
        return []
    violations: list[str] = []
    if kind == "backend":
        try:
            prev_map = _extract_py_func_assertions(prev_code)
        except SyntaxError:
            return []  # Code that never parsed has no assertions to protect yet.
        try:
            new_map = _extract_py_func_assertions(new_code)
        except SyntaxError as exc:
            return [f"SyntaxError while verifying locked assertions: {exc}"]
    else:
        prev_map = _extract_ts_test_expects(prev_code)
        new_map = _extract_ts_test_expects(new_code)

    for test_name in sorted(locked_test_names):
        if test_name not in prev_map:
            continue
        if test_name not in new_map:
            violations.append(f"Locked spec test was removed or renamed: {test_name}")
            continue
        prev_asserts = prev_map[test_name]
        new_asserts = new_map[test_name]
        for expected_assert in prev_asserts:
            if expected_assert not in new_asserts:
                violations.append(
                    f"Locked spec assertion was altered or removed in {test_name}: {expected_assert}"
                )
    return violations


def find_unproven_spec_cases(statuses: dict[str, str], locked_test_names: set[str]) -> list[str]:
    """Locked spec cases that did not run and pass (never written, renamed, or skipped)."""
    return sorted(name for name in locked_test_names if statuses.get(name) != "passed")


def _run_cmd(
    cmd: list[str],
    cwd: Path,
    env: dict[str, str],
    timeout: int,
) -> tuple[int, str, bool]:
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd),
            env=env,
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
    except FileNotFoundError as exc:
        raise EnvError(f"Required tool not found: {cmd[0]}") from exc
    except subprocess.TimeoutExpired as exc:
        stdout_s = exc.stdout.decode("utf-8", "replace") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
        stderr_s = exc.stderr.decode("utf-8", "replace") if isinstance(exc.stderr, bytes) else (exc.stderr or "")
        out = f"{stdout_s}\n{stderr_s}".strip()
        return -1, f"TIMEOUT after {timeout}s\n{out}", True
    combined = f"{proc.stdout}\n{proc.stderr}".strip()
    if (
        proc.returncode != 0
        and len(cmd) >= 3
        and cmd[1] == "-m"
        and f"No module named {cmd[2]}" in combined
    ):
        raise EnvError(f"Required Python tool not installed: {cmd[2]} ({combined})")
    return proc.returncode, combined, False


def _parse_pytest_statuses(output: str) -> tuple[dict[str, str], dict[str, str]]:
    statuses: dict[str, str] = {}
    failed: dict[str, str] = {}
    for match in _PYTEST_RESULT_RE.finditer(output):
        status, full_id, func_name = match.group(1), match.group(2), match.group(3)
        norm = status.lower()
        # Keep the strictest status if parametrized test has multiple cases.
        if func_name not in statuses or norm != "passed":
            statuses[func_name] = norm
        if norm in ("failed", "error"):
            failed[func_name] = f"{status} {full_id}{match.group(4)}"
    return statuses, failed


def _run_pytest_single(
    python_exe: str,
    api_dir: Path,
    rel_test_in_api: str,
    env: dict[str, str],
    timeout: int,
    *,
    stop_at_first: bool = False,
) -> CheckResult:
    cmd = [python_exe, "-m", "pytest", rel_test_in_api, "-q", "--tb=short", "-rA"]
    rc, out, timed_out = _run_cmd(
        [*cmd, "-x"] if stop_at_first else cmd,
        cwd=api_dir,
        env=env,
        timeout=timeout,
    )
    statuses, failed = _parse_pytest_statuses(out)
    ok = rc == 0 and not timed_out and len(statuses) > 0
    if rc == 0 and len(statuses) == 0:
        out = f"0 tests executed.\n{out}"
    return CheckResult(
        ok=ok,
        stage="pytest",
        output=out,
        test_statuses=statuses,
        failed_tests=failed,
        timed_out=timed_out,
    )


def _node_bin(web_dir: Path, name: str) -> str:
    ext = ".cmd" if os.name == "nt" else ""
    local = web_dir / "node_modules" / ".bin" / f"{name}{ext}"
    if local.is_file():
        return str(local)
    found = shutil.which(f"{name}{ext}") or shutil.which(name)
    if not found:
        raise EnvError(f"Frontend tool not found: {name}")
    return found


def _parse_vitest_json(output: str) -> tuple[dict[str, str], dict[str, str], bool]:
    start = output.find("{")
    end = output.rfind("}")
    if start == -1 or end == -1 or end <= start:
        return {}, {}, False
    try:
        data = json.loads(output[start : end + 1])
    except json.JSONDecodeError:
        return {}, {}, False
    statuses: dict[str, str] = {}
    failed: dict[str, str] = {}
    for suite in data.get("testResults", []):
        for assertion in suite.get("assertionResults", []):
            title = str(assertion.get("title", ""))
            status = str(assertion.get("status", "failed"))
            statuses[title] = status
            if status == "failed":
                msgs = assertion.get("failureMessages") or []
                failed[title] = "\n".join(str(m) for m in msgs)[:1500]
    return statuses, failed, True


def _run_vitest_single(
    web_dir: Path,
    rel_test_in_web: str,
    env: dict[str, str],
    timeout: int,
    *,
    stop_at_first: bool = False,
) -> CheckResult:
    vitest_bin = _node_bin(web_dir, "vitest")
    # Vitest 5 writes the JSON report to a file instead of stdout, so name that file explicitly
    # and delete it first: a run that crashes must not be read as the previous run's result.
    report_path = web_dir / ".testing-agent-vitest.json"
    report_path.unlink(missing_ok=True)
    rc, out, timed_out = _run_cmd(
        [
            vitest_bin,
            "run",
            rel_test_in_web,
            "--reporter=default",
            "--reporter=json",
            f"--outputFile.json={report_path}",
            # node_modules is a link to the real folder: keep caches out of it.
            "--cache=false",
            f"--fsModuleCachePath={web_dir / '.vitest-cache'}",
            *(["--bail=1"] if stop_at_first else []),
        ],
        cwd=web_dir,
        env=env,
        timeout=timeout,
    )
    report_text = report_path.read_text(encoding="utf-8") if report_path.is_file() else ""
    statuses, failed, parsed = _parse_vitest_json(report_text)
    if failed:
        out = "\n\n".join(f"FAILED {name}\n{message}" for name, message in failed.items())
    ok = rc == 0 and not timed_out and parsed and len(statuses) > 0
    return CheckResult(
        ok=ok,
        stage="vitest",
        output=out,
        test_statuses=statuses,
        failed_tests=failed,
        timed_out=timed_out,
    )


def run_checks(
    target: Target,
    temp_root: Path,
    test_code: str,
    *,
    python_exe: str,
    timeout: int = 90,
) -> CheckResult:
    """Run the safety guard, then tests, lint and typecheck at the same time in temp_root."""
    violations = check_test_safety(test_code, target.kind)
    if violations:
        return CheckResult(ok=False, stage="safety", output="\n".join(violations))

    test_path = temp_root / target.output_path
    test_path.parent.mkdir(parents=True, exist_ok=True)
    test_path.write_text(test_code, encoding="utf-8")
    env = sanitized_env()

    def run_stage(stage: str, cmd: list[str], cwd: Path) -> CheckResult:
        rc, out, timed_out = _run_cmd(cmd, cwd, env, timeout)
        return CheckResult(ok=rc == 0 and not timed_out, stage=stage, output=out, timed_out=timed_out)

    # Safe automatic lint fixes run first so that style alone never costs a model call.
    if target.kind == "backend":
        api_dir = temp_root / "apps" / "api"
        rel_test = Path(target.output_path).relative_to(Path("apps/api")).as_posix()
        ruff = [python_exe, "-m", "ruff", "check"]
        _run_cmd([*ruff, "--fix", "--quiet", rel_test], api_dir, env, timeout)
        jobs = [
            lambda: _run_pytest_single(python_exe, api_dir, rel_test, env, timeout),
            lambda: run_stage("ruff", [*ruff, rel_test], api_dir),
            lambda: run_stage("mypy", [python_exe, "-m", "mypy", "--strict", rel_test], api_dir),
        ]
    else:
        web_dir = temp_root / "apps" / "web"
        rel_test = Path(target.output_path).relative_to(Path("apps/web")).as_posix()
        eslint = [_node_bin(web_dir, "eslint"), "--max-warnings", "0"]
        tsc = [_node_bin(web_dir, "tsc"), "--noEmit", "--pretty", "false"]
        _run_cmd([*eslint, "--fix", rel_test], web_dir, env, timeout)
        jobs = [
            lambda: _run_vitest_single(web_dir, rel_test, env, timeout),
            lambda: run_stage("eslint", [*eslint, rel_test], web_dir),
            lambda: run_stage("tsc", tsc, web_dir),
        ]
    # Nothing edits the file from here on. Results keep the order of `jobs`, not of finishing.
    with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        test_res, *others = [future.result() for future in [pool.submit(job) for job in jobs]]
    return _combine_checks(test_res, others, test_path.read_text(encoding="utf-8"))


def _combine_checks(test_res: CheckResult, others: list[CheckResult], code: str) -> CheckResult:
    """Merge every failure into one result so a single repair can address all of them."""
    failures = [res for res in (test_res, *others) if not res.ok]
    return CheckResult(
        ok=not failures,
        stage=failures[0].stage if failures else "all",
        output="\n\n".join(f"[{res.stage}]\n{res.output}" for res in failures),
        test_statuses=test_res.test_statuses,
        failed_tests=test_res.failed_tests,
        timed_out=any(res.timed_out for res in failures),
        code=code,
        has_static_errors=any(not res.ok for res in others),
    )


def run_target_mutations(
    target: Target,
    temp_root: Path,
    *,
    python_exe: str,
    timeout: int = 60,
) -> MutationReport:
    """Run micro-mutant gate in temp_root; count killed ONLY on assertion failure in test body."""
    env = sanitized_env()
    if target.kind == "backend":
        api_dir = temp_root / "apps" / "api"
        rel_test = Path(target.output_path).relative_to(Path("apps/api")).as_posix()

        def _exec_py(_root: Path) -> tuple[bool, str]:
            res = _run_pytest_single(
                python_exe, api_dir, rel_test, env, timeout, stop_at_first=True
            )
            if "error" in res.test_statuses.values() and not res.timed_out:
                # A fixture error stopped the run, but a later test body may still fail.
                res = _run_pytest_single(python_exe, api_dir, rel_test, env, timeout)
            if res.timed_out:
                return False, "timeout (not counted as killed)"
            # Collection/import errors yield 0 executed tests; require at least one FAILED test.
            failed_body = [name for name, st in res.test_statuses.items() if st == "failed"]
            if failed_body:
                return True, f"killed by {', '.join(failed_body)}"
            if res.ok:
                return False, "survived (all tests passed)"
            return False, "import/collection/syntax error (not counted as killed)"

        return run_mutation_gate(target, temp_root, _exec_py)

    web_dir = temp_root / "apps" / "web"
    rel_test = Path(target.output_path).relative_to(Path("apps/web")).as_posix()

    def _exec_ts(_root: Path) -> tuple[bool, str]:
        res = _run_vitest_single(web_dir, rel_test, env, timeout, stop_at_first=True)
        if res.timed_out:
            return False, "timeout (not counted as killed)"
        failed_body = [name for name, st in res.test_statuses.items() if st == "failed"]
        if failed_body:
            return True, f"killed by {', '.join(failed_body)}"
        if res.ok:
            return False, "survived (all tests passed)"
        return False, "compile/import error (not counted as killed)"

    return run_mutation_gate(target, temp_root, _exec_ts)
