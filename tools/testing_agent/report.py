"""Markdown report generation saved to both reports/e2e/ and docs/test-reports/."""

from __future__ import annotations

import subprocess
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from tools.testing_agent.context import PlannedCase, Target
from tools.testing_agent.micro_mutant import MutationReport

TargetOutcome = Literal[
    "accepted",
    "suspected_app_bug",
    "weak_tests",
    "generation_failed",
    "env_error",
]

_OUTCOME_LABELS: dict[TargetOutcome, str] = {
    "accepted": "Nhận",
    "suspected_app_bug": "Nghi lỗi app",
    "weak_tests": "Test yếu",
    "generation_failed": "Không sinh được",
    "env_error": "Lỗi môi trường",
}


@dataclass(frozen=True)
class SuspectedBugDetail:
    test_name: str
    evidence_quote: str
    expected_behavior: str
    actual_error: str


@dataclass
class TargetResult:
    target: Target
    outcome: TargetOutcome
    cases: list[PlannedCase] = field(default_factory=list)
    mutation_report: MutationReport | None = None
    repairs_used: int = 0
    llm_calls: int = 0
    duration_seconds: float = 0.0
    model_seconds: float = 0.0
    final_stage: str = ""
    final_error: str = ""
    generated_code: str = ""
    suspected_bugs: list[SuspectedBugDetail] = field(default_factory=list)
    # Tests that ran in the accepted file; empty when no file was accepted.
    test_names: tuple[str, ...] = ()


@dataclass(frozen=True)
class RunMetadata:
    model: str
    input_tokens: int
    output_tokens: int
    total_tokens: int
    duration_seconds: float
    commit_sha: str
    include_specs: bool = True


def detect_git_commit(repo_root: Path) -> str:
    try:
        proc = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=str(repo_root),
            check=False,
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return "unknown"
    return proc.stdout.strip() if proc.returncode == 0 and proc.stdout.strip() else "unknown"


def _esc(text: str) -> str:
    return text.replace("|", "\\|").replace("\n", " ").strip()


def _reported_cases(res: TargetResult) -> list[PlannedCase]:
    """Planned cases, without those a repair renamed or never wrote into the accepted file."""
    return [c for c in res.cases if not res.test_names or c.test_name in res.test_names]


def _rejected_code(res: TargetResult) -> list[str]:
    lang = "python" if res.target.kind == "backend" else "tsx"
    return [f"**Code test đã sinh (chưa đưa vào repo):**\n\n```{lang}\n{res.generated_code}\n```"]


def render_markdown(results: list[TargetResult], meta: RunMetadata) -> str:
    lines: list[str] = [
        "# Testing Agent Report (Lean)",
        "",
        "## 1. Bảng tổng hợp",
        "",
        "| Target | Nhóm | Kết quả | Thường | Biên | Lỗi | Số test đã chạy | Mutant bắt được |",
        "| :--- | :--- | :--- | :-: | :-: | :-: | :-: | :-: |",
    ]

    for res in results:
        cases = _reported_cases(res)
        normal = sum(1 for c in cases if c.category == "normal")
        boundary = sum(1 for c in cases if c.category == "boundary")
        error = sum(1 for c in cases if c.category == "error")
        mut_str = (
            f"{res.mutation_report.killed}/{res.mutation_report.total}"
            if res.mutation_report is not None
            else "–"
        )
        lines.append(
            f"| `{res.target.name}` | `{res.target.group}` | **{_OUTCOME_LABELS[res.outcome]}** "
            f"| {normal} | {boundary} | {error} | {len(res.test_names) or '–'} | {mut_str} |"
        )

    lines.extend(["", "## 2. Chi tiết từng ca test", ""])
    for res in results:
        lines.append(f"### `{res.target.name}` (`{res.target.group}`)")
        lines.append("")
        if not res.cases:
            lines.append(f"- Không có ca nào (giai đoạn cuối: `{res.final_stage}`: {_esc(res.final_error)}).")
            lines.append("")
            continue
        lines.extend(
            [
                "| Tên test | Loại | Nguồn | Trích dẫn đặc tả | Lượt sửa | Ghi chú |",
                "| :--- | :-: | :-: | :--- | :-: | :--- |",
            ]
        )
        cases = _reported_cases(res)
        for case in cases:
            src_label = "đặc tả (khóa)" if case.source == "spec" and case.locked else "suy từ code"
            quote = _esc(case.evidence_quote) if case.evidence_quote else "–"
            notes = ["Đổi từ fail sang pass sau sửa"] if case.flipped_fail_to_pass else []
            if case.rejected_quote:
                notes.append(f"Trích dẫn không khớp đặc tả: {_esc(case.rejected_quote)}")
            note = "; ".join(notes)
            lines.append(
                f"| `{_esc(case.test_name)}` | {case.category} | {src_label} "
                f"| {quote} | {case.repairs} | {note} |"
            )
        planned_names = {c.test_name for c in cases}
        for name in res.test_names:
            if name not in planned_names:
                lines.append(f"| `{_esc(name)}` | – | suy từ code | – | – | Thêm khi sửa |")
        if res.mutation_report and res.mutation_report.survived:
            lines.append("")
            lines.append("Mutant còn sống:")
            for surv in res.mutation_report.survived:
                lines.append(f"- `{surv.mutant.id}` ({surv.mutant.description}): {surv.reason}")
        if res.outcome in ("generation_failed", "env_error") and res.final_error:
            lines.append("")
            lines.append(f"Lỗi cuối (`{res.final_stage}`): `{_esc(res.final_error[:500])}`")
        if res.outcome in ("weak_tests", "generation_failed") and res.generated_code:
            lines.extend(["", *_rejected_code(res)])
        lines.append("")

    bug_results = [r for r in results if r.outcome == "suspected_app_bug"]
    if bug_results:
        lines.extend(["## 3. Nghi lỗi app (cần người xem)", ""])
        for res in bug_results:
            lines.append(f"### `{res.target.name}`")
            lines.append("")
            for bug in res.suspected_bugs:
                lines.append(f"- **Test:** `{bug.test_name}`")
                lines.append(f"- **Câu đặc tả:** {bug.evidence_quote}")
                lines.append(f"- **Giá trị mong đợi:** {bug.expected_behavior}")
                lines.append(f"- **Giá trị thực tế / Lỗi:**\n\n```text\n{bug.actual_error}\n```")
                lines.append("")
            lines.extend(_rejected_code(res))
            lines.append("")

    lines.extend(
        [
            "## 4. Thông số lần chạy",
            "",
            f"- **Model:** `{meta.model}`",
            f"- **Chế độ đặc tả:** {'có đặc tả' if meta.include_specs else 'không kèm đặc tả (`--no-spec`)'}",
            f"- **Token:** input={meta.input_tokens}, output={meta.output_tokens}, total={meta.total_tokens}",
            f"- **Thời gian:** {meta.duration_seconds:.2f}s",
            "- **Từng target:**",
            *(
                f"  - `{r.target.name}`: {r.duration_seconds:.0f}s, chờ model {r.model_seconds:.0f}s, "
                f"{r.llm_calls} lượt gọi, {r.repairs_used} lượt sửa"
                for r in results
            ),
            f"- **Commit:** `{meta.commit_sha}`",
            "",
        ]
    )
    return "\n".join(lines)


def write_reports(
    repo_root: Path,
    results: list[TargetResult],
    meta: RunMetadata,
    *,
    filename: str | None = None,
) -> tuple[Path, Path]:
    stamp = datetime.now(UTC).strftime("%Y-%m-%d-%H%M%S")
    name = filename or f"testing-agent-{stamp}.md"
    content = render_markdown(results, meta)

    e2e_path = repo_root / "reports" / "e2e" / name
    docs_path = repo_root / "docs" / "test-reports" / name
    for out_path in (e2e_path, docs_path):
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(content, encoding="utf-8")
    return e2e_path, docs_path
