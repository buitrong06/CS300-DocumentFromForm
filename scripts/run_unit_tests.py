"""Run all DB-free unit tests (backend, frontend, testing-agent harness) in one command."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
UNREACHABLE_DB_URL = "postgresql+psycopg://unit:unit@127.0.0.1:1/unit_disabled"
_PYTEST_COUNT_RE = re.compile(r"\b(\d+)\s+(?:passed|failed|error|errors)\b")
_VITEST_TESTS_RE = re.compile(r"Tests\s+.*?(\d+)\s+(?:passed|failed)")


def _resolve_python() -> str:
    override = os.environ.get("UNIT_TEST_PYTHON")
    if override:
        return override
    for candidate in (
        REPO_ROOT / "apps" / "api" / ".venv" / "Scripts" / "python.exe",
        REPO_ROOT / "apps" / "api" / ".venv" / "bin" / "python",
    ):
        if candidate.is_file():
            return str(candidate)
    return sys.executable


def _resolve_npm() -> str:
    found = shutil.which("npm.cmd") or shutil.which("npm")
    if not found:
        raise FileNotFoundError("npm not found on PATH")
    return found


def _isolated_env() -> dict[str, str]:
    env = dict(os.environ)
    env["DATABASE_URL"] = UNREACHABLE_DB_URL
    env.pop("GEMINI_API_KEY", None)
    return env


def _run_suite(
    name: str,
    cmd: list[str],
    cwd: Path,
    count_pattern: re.Pattern[str],
    env: dict[str, str],
) -> int:
    print(f"\n=== [{name}] {' '.join(cmd)} (cwd={cwd}) ===", flush=True)
    proc = subprocess.run(
        cmd,
        cwd=str(cwd),
        env=env,
        check=False,
        text=True,
        capture_output=True,
        encoding="utf-8",
        errors="replace",
    )
    if proc.stdout:
        print(proc.stdout, end="")
    if proc.stderr:
        print(proc.stderr, end="", file=sys.stderr)

    combined = f"{proc.stdout}\n{proc.stderr}"
    counts = [int(m.group(1)) for m in count_pattern.finditer(combined)]
    total = sum(counts)
    if proc.returncode != 0:
        print(f"FAIL [{name}]: exit code {proc.returncode}", file=sys.stderr)
        return proc.returncode
    if total == 0:
        print(f"FAIL [{name}]: 0 tests ran (empty suite is treated as failure)", file=sys.stderr)
        return 1
    print(f"OK [{name}]: {total} test(s) executed")
    return 0


def main() -> int:
    env = _isolated_env()
    python_exe = _resolve_python()
    try:
        npm_exe = _resolve_npm()
    except FileNotFoundError as exc:
        print(f"ENV ERROR: {exc}", file=sys.stderr)
        return 2

    suites: list[tuple[str, list[str], Path, re.Pattern[str]]] = [
        (
            "backend",
            [python_exe, "-m", "pytest", "-m", "not db", "-q"],
            REPO_ROOT / "apps" / "api",
            _PYTEST_COUNT_RE,
        ),
        (
            "frontend",
            [npm_exe, "test"],
            REPO_ROOT / "apps" / "web",
            _VITEST_TESTS_RE,
        ),
        (
            "testing-agent",
            [python_exe, "-m", "pytest", "tools/testing_agent/test_harness.py", "-q"],
            REPO_ROOT,
            _PYTEST_COUNT_RE,
        ),
    ]

    exit_code = 0
    for name, cmd, cwd, pattern in suites:
        rc = _run_suite(name, cmd, cwd, pattern, env)
        if rc != 0:
            exit_code = rc
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
