"""Gemini Interactions API client (store=False, JSON schema output, 429/503 retries)."""

from __future__ import annotations

import importlib
import os
import re
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Protocol

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from tools.testing_agent.context import (
    CaseCategory,
    CaseSource,
    PlannedCase,
    Target,
    TargetContext,
)
from tools.testing_agent.runner import EnvError

DEFAULT_MODEL = "gemini-3.5-flash-lite"


class PlannedCasePayload(BaseModel):
    test_name: str = Field(min_length=1)
    category: CaseCategory
    source: CaseSource
    evidence_quote: str = ""
    input_state: str = ""
    expected_behavior: str = ""


class PlanResponse(BaseModel):
    cases: list[PlannedCasePayload] = Field(min_length=1)


class CodeResponse(BaseModel):
    model_config = ConfigDict(json_schema_extra={"required": ["analysis", "code"]})

    # First on purpose: the model fills fields in order, so it reasons before it writes code.
    analysis: str = ""
    code: str = Field(min_length=1)
    added_inferred_cases: list[PlannedCasePayload] = Field(default_factory=list)


@dataclass
class UsageStats:
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    calls: int = 0
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False, compare=False)
    _per_thread: threading.local = field(default_factory=threading.local, repr=False, compare=False)

    def add(self, input_tokens: int, output_tokens: int, total_tokens: int) -> None:
        with self._lock:
            self.input_tokens += input_tokens
            self.output_tokens += output_tokens
            self.total_tokens += total_tokens or (input_tokens + output_tokens)
            self.calls += 1
        self._per_thread.calls = self.calls_in_this_thread + 1

    @property
    def calls_in_this_thread(self) -> int:
        """A target runs in one thread, so this counts its calls without those of other targets."""
        return int(getattr(self._per_thread, "calls", 0))

    def add_wait(self, seconds: float) -> None:
        self._per_thread.seconds = self.seconds_in_this_thread + seconds

    @property
    def seconds_in_this_thread(self) -> float:
        """Time spent waiting for the model, retries included."""
        return float(getattr(self._per_thread, "seconds", 0.0))


class AgentLLM(Protocol):
    model: str
    usage: UsageStats

    def plan_cases(self, ctx: TargetContext) -> list[PlannedCase]: ...

    def generate_tests(
        self, ctx: TargetContext, cases: list[PlannedCase]
    ) -> tuple[str, list[PlannedCase]]: ...

    def repair_tests(
        self,
        ctx: TargetContext,
        cases: list[PlannedCase],
        prev_code: str,
        failure_stage: str,
        failure_detail: str,
    ) -> tuple[str, list[PlannedCase]]: ...


_WRAPPED_TITLE_RE = re.compile(r"""^(?:it|test)\(\s*(['"`])(?P<title>.+?)\1\s*(?:,.*)?\)?;?$""", re.DOTALL)


def _plain_test_name(name: str) -> str:
    """The model sometimes returns `it('title', () => {})` where only the title is wanted."""
    match = _WRAPPED_TITLE_RE.match(name.strip())
    return match.group("title").strip() if match else name.strip()


def _to_planned_cases(items: list[PlannedCasePayload]) -> list[PlannedCase]:
    return [
        PlannedCase(
            test_name=_plain_test_name(item.test_name),
            category=item.category,
            source=item.source,
            evidence_quote=item.evidence_quote.strip(),
            input_state=item.input_state.strip(),
            expected_behavior=item.expected_behavior.strip(),
        )
        for item in items
    ]


def _to_inferred_cases(items: list[PlannedCasePayload]) -> list[PlannedCase]:
    """Cases added while writing code are never spec cases, whatever the model claims."""
    return [
        PlannedCase(
            test_name=_plain_test_name(item.test_name),
            category=item.category,
            source="inferred_from_code",
            evidence_quote="",
            input_state=item.input_state.strip(),
            expected_behavior=item.expected_behavior.strip(),
        )
        for item in items
    ]


def _extract_usage(interaction: Any) -> tuple[int, int, int]:
    usage = getattr(interaction, "usage", None)
    if usage is None:
        return 0, 0, 0
    if isinstance(usage, dict):
        inp = int(usage.get("total_input_tokens") or usage.get("input_tokens") or 0)
        out = int(usage.get("total_output_tokens") or usage.get("output_tokens") or 0)
        tot = int(usage.get("total_tokens") or (inp + out))
        return inp, out, tot
    inp = int(getattr(usage, "total_input_tokens", 0) or getattr(usage, "input_tokens", 0) or 0)
    out = int(getattr(usage, "total_output_tokens", 0) or getattr(usage, "output_tokens", 0) or 0)
    tot = int(getattr(usage, "total_tokens", 0) or (inp + out))
    return inp, out, tot


def _is_retryable_status(exc: Exception) -> bool:
    code = getattr(exc, "status_code", None) or getattr(exc, "code", None)
    if code in (429, 503):
        return True
    msg = str(exc).upper()
    return any(tok in msg for tok in ("429", "503", "UNAVAILABLE", "RESOURCE_EXHAUSTED"))


def _is_quota_error(exc: Exception) -> bool:
    code = getattr(exc, "status_code", None) or getattr(exc, "code", None)
    msg = str(exc).upper()
    return code == 429 or "RESOURCE_EXHAUSTED" in msg or "QUOTA" in msg


def _format_cases(cases: list[PlannedCase]) -> str:
    lines: list[str] = []
    for c in cases:
        lock = "LOCKED (from spec - DO NOT change expected assertion or post-state)" if c.locked else "inferred_from_code"
        quote = f' | quote="{c.evidence_quote}"' if c.evidence_quote else ""
        lines.append(
            f"- [{c.category}] {c.test_name} ({lock}{quote})\n"
            f"  input_state: {c.input_state}\n"
            f"  expected_behavior: {c.expected_behavior}"
        )
    return "\n".join(lines)


_DATA_ACCESS_RULES = (
    " A fake session returns whatever the test tells it to, so a returned value does not prove the query. "
    "So in every test capture the statement passed to the session and compile it exactly like this: "
    "`sql = ' '.join(str(stmt.compile(compile_kwargs={'literal_binds': True})).split())`. "
    "Keep its letter case and write each condition in the same operand order as the source. Assert every join and filter condition with one short `in` check each, "
    "using different numbers for each ID. `.is_(True)` prints as `IS true`. "
    "Take table names from `__tablename__`; write strings that contain double quotes in single quotes."
)


def _writing_rules(target: Target) -> str:
    if target.kind == "backend":
        return (
            "Write a standalone pytest file for apps/api that passes `ruff check`, `pytest`, and `mypy --strict`. "
            "Use `unittest.mock` or plain fakes; NEVER touch PostgreSQL, subprocess, network, or files outside tmp_path. "
            "Every test function must have explicit type annotations (`-> None`). "
            "Lines have at most 100 characters; put reasoning in `analysis`, never in code comments. "
            "`HTTPException.detail` is typed as `str`: when it is a dict, write "
            "`detail: Any = exc_info.value.detail` and assert on `detail`. "
            "For every expected error assert the status code and the complete `detail`, including its message. "
            "Use the exact `test_name` from the planned cases."
        ) + (_DATA_ACCESS_RULES if target.group == "data-access" else "")
    return (
        "Write a standalone Vitest + React Testing Library file starting with `// @vitest-environment jsdom` "
        "that passes `eslint --max-warnings 0`, `vitest run`, and `tsc --noEmit`. "
        "Use `vi.mock` like the sample test; NEVER use child_process, fs, or real network fetch. "
        "Put reasoning in `analysis`, never in code comments. "
        "A click on a disabled button does nothing: if the component disables buttons while a request runs, "
        "wait until the button is enabled again before the next click. "
        "Use the exact `test_name` from the planned cases inside `it('<test_name>', ...)`."
    )


class GeminiAgentClient:
    """Calls Gemini Interactions API with store=False and strict JSON schemas."""

    def __init__(
        self,
        *,
        api_key: str | None = None,
        model: str = DEFAULT_MODEL,
        timeout_seconds: float = 60.0,
        max_retries: int = 3,
        backoff_seconds: float = 2.0,
        client: Any | None = None,
    ) -> None:
        self._api_key = (api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")).strip()
        self.model = model
        self._timeout_seconds = timeout_seconds
        self._max_retries = max_retries
        self._backoff_seconds = backoff_seconds
        self._client = client
        self._per_thread = threading.local()
        self.usage = UsageStats()

    def _get_client(self) -> Any:
        if self._client is not None:
            return self._client
        # genai.Client creates parts of itself lazily without a lock: use one per thread.
        own = getattr(self._per_thread, "client", None)
        if own is not None:
            return own
        if not self._api_key:
            raise EnvError("GEMINI_API_KEY is not set.")
        try:
            genai: Any = importlib.import_module("google.genai")
        except ImportError as exc:
            raise EnvError(
                "google-genai is not installed. Run: pip install -e 'apps/api[llm]'"
            ) from exc
        timeout_ms = max(1_000, int(self._timeout_seconds * 1000))
        own = genai.Client(api_key=self._api_key, http_options={"timeout": timeout_ms})
        self._per_thread.client = own
        return own

    def _call_structured(
        self,
        system_instruction: str,
        user_prompt: str,
        schema_cls: type[BaseModel],
    ) -> Any:
        started = time.monotonic()
        try:
            return self._call_with_retries(system_instruction, user_prompt, schema_cls)
        finally:
            self.usage.add_wait(time.monotonic() - started)

    def _call_with_retries(
        self,
        system_instruction: str,
        user_prompt: str,
        schema_cls: type[BaseModel],
    ) -> Any:
        client = self._get_client()
        last_exc: Exception | None = None
        for attempt in range(self._max_retries):
            try:
                interaction = client.interactions.create(
                    model=self.model,
                    system_instruction=system_instruction,
                    input=user_prompt,
                    generation_config={"temperature": 0.1},
                    response_format={
                        "type": "text",
                        "mime_type": "application/json",
                        "schema": schema_cls.model_json_schema(),
                    },
                    store=False,
                )
                inp, out, tot = _extract_usage(interaction)
                self.usage.add(inp, out, tot)
                raw_text = getattr(interaction, "output_text", None)
                if not isinstance(raw_text, str) or not raw_text.strip():
                    raise ValueError("Gemini returned an empty output_text payload.")
                return schema_cls.model_validate_json(raw_text)
            except (ValidationError, ValueError) as exc:
                last_exc = exc
                break
            except Exception as exc:
                last_exc = exc
                if _is_retryable_status(exc) and attempt + 1 < self._max_retries:
                    time.sleep(self._backoff_seconds * (2**attempt))
                    continue
                if _is_quota_error(exc):
                    raise EnvError(f"Gemini quota exhausted or rate-limited: {exc}") from exc
                raise
        raise RuntimeError(f"Gemini structured call failed: {last_exc}")

    def plan_cases(self, ctx: TargetContext) -> list[PlannedCase]:
        kind_hint = (
            "Use snake_case pytest function names starting with `test_`."
            if ctx.target.kind == "backend"
            else "Use exact Vitest `it(...)` test titles."
        )
        boundary_note = (
            "Include boundary cases (exact equality at thresholds, null/empty values)."
            if ctx.target.has_boundaries
            else f"No numeric boundary required ({ctx.target.boundary_reason}), but include normal and error cases."
        )
        system = (
            "You are a spec-first unit test planner. You are NOT shown function bodies. "
            "Derive test cases from the specification and function signatures. "
            "For every case with source='spec', copy an EXACT verbatim substring from the specification into evidence_quote. "
            "If a behavior is not stated in the spec, mark source='inferred_from_code' with an empty evidence_quote. "
            "Be explicit about input_state (including post-reload/mocked response states) and expected_behavior."
        )
        spec_block = ctx.spec_text if ctx.spec_text.strip() else "(No specification provided.)"
        prompt = (
            f"Target: {ctx.target.name} ({ctx.target.kind}, group={ctx.target.group})\n"
            f"{kind_hint}\n{boundary_note}\n\n"
            f"=== SPECIFICATION ===\n{spec_block}\n\n"
            f"=== SIGNATURES (NO BODY) ===\n{ctx.signatures}\n"
        )
        resp: PlanResponse = self._call_structured(system, prompt, PlanResponse)
        return _to_planned_cases(resp.cases)

    def generate_tests(
        self, ctx: TargetContext, cases: list[PlannedCase]
    ) -> tuple[str, list[PlannedCase]]:
        system = (
            f"You are a unit test author. {_writing_rules(ctx.target)} "
            "For LOCKED spec cases, assert the exact spec-defined expected behavior and post-reload state "
            "even if you suspect the current implementation has a bug. "
            "You may add extra code-only cases in added_inferred_cases with source='inferred_from_code'."
        )
        prompt = (
            f"Output path: {ctx.target.output_path}\n\n"
            f"=== PLANNED CASES ===\n{_format_cases(cases)}\n\n"
            f"=== TARGET SOURCE ===\n{ctx.full_sources}\n\n"
            f"=== SAMPLE TEST (FOLLOW STYLE) ===\n{ctx.sample_test_code}\n"
        )
        resp: CodeResponse = self._call_structured(system, prompt, CodeResponse)
        return resp.code, _to_inferred_cases(resp.added_inferred_cases)

    def repair_tests(
        self,
        ctx: TargetContext,
        cases: list[PlannedCase],
        prev_code: str,
        failure_stage: str,
        failure_detail: str,
    ) -> tuple[str, list[PlannedCase]]:
        system = (
            f"You are repairing a unit test file. {_writing_rules(ctx.target)} "
            "First use `analysis` to trace the target source and find the cause of each failure or the exact "
            "result that differs for each surviving mutant, including which error message each version gives. "
            "CRITICAL RULE: NEVER remove, rename, or alter any assertion or expected post-state in a LOCKED spec case. "
            "Only fix imports, types, lint issues, test setup/mocks, or add new assertions/cases to kill surviving mutants. "
            "List every test you add in added_inferred_cases. "
            "If a LOCKED spec case fails because the app code violates the spec, keep that assertion untouched."
        )
        prompt = (
            f"Target: {ctx.target.name} ({ctx.target.kind})\n"
            f"Failed stage: {failure_stage}\n\n"
            f"=== FAILURE / SURVIVING MUTANTS ===\n{failure_detail[:12000]}\n\n"
            f"=== PLANNED CASES ===\n{_format_cases(cases)}\n\n"
            f"=== TARGET SOURCE ===\n{ctx.full_sources}\n\n"
            f"=== PREVIOUS TEST CODE ===\n{prev_code}\n"
        )
        resp: CodeResponse = self._call_structured(system, prompt, CodeResponse)
        return resp.code, _to_inferred_cases(resp.added_inferred_cases)
