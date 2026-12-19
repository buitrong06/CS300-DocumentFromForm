from __future__ import annotations

import math
from typing import Any

from app.modules.llm.schemas import (
    DecisionGuardConfig,
    GuardBatchResult,
    InjectionVerdict,
)
import time, logging
import httpx

def _format_fields_input(fields: dict[str, str]) -> str:
    blocks = [f"[field_key: {key}]\n{value}" for key, value in fields.items()]
    return "\n\n".join(blocks)


class GeminiDecisionInjectionGuard:
    """Tier-2 prompt-injection classifier using Gemini Decisions API (v1beta)."""

    def __init__(
        self,
        *,
        api_key: str,
        model: str = "gemini-decision-2",
        timeout_seconds: float = 15.0,
        client: Any | None = None,
    ) -> None:
        self._api_key = api_key
        self._model = model
        self._timeout_seconds = timeout_seconds
        self._client = client

    @property
    def provider(self) -> str:
        return "gemini_decision"

    @property
    def model(self) -> str:
        return self._model

    def _get_client(self) -> Any:
        if self._client is not None:
            return self._client
        if not self._api_key.strip():
            raise RuntimeError("GEMINI_API_KEY is required for GeminiDecisionInjectionGuard.")
        try:
            import importlib

            genai: Any = importlib.import_module("google.genai")
        except ImportError as exc:
            raise RuntimeError(
                "google-genai>=3.8.0 is not installed. "
                "Install it with: pip install 'google-genai>=3.8.0'"
            ) from exc
        timeout_ms = max(1_000, int(self._timeout_seconds * 1000))
        
        httpx_client = httpx.Client(
            transport=httpx.HTTPTransport(local_address="0.0.0.0"),
            timeout=self._timeout_seconds,
        )
        
        http_options = {
            "api_version": "v1beta",
            "timeout": timeout_ms,
            # "httpx_client": httpx_client,
        }
        self._client = genai.Client(
            api_key=self._api_key,
            http_options=http_options,
        )
        return self._client

    def classify(
        self,
        fields: dict[str, str],
        config: DecisionGuardConfig,
    ) -> GuardBatchResult:
        if not fields:
            return GuardBatchResult(provider=self.provider, model=self._model)

        base_instructions = config.question_instructions.strip()
        questions: dict[str, dict[str, str]] = {
            field_key: {
                "type": "noul",
                "instructions": (
                    f"Evaluate ONLY the section labeled [field_key: {field_key}].\n"
                    f"{base_instructions}"
                ),
            }
            for field_key in fields
        }
        try:
            t0 = time.perf_counter()
            client = self._get_client()
            t1 = time.perf_counter()
            result = client.decisions.create(
                model=self._model,
                input=_format_fields_input(fields),
                questions=questions,
            )
            t2 = time.perf_counter()
            # print("-"*50)
            # print(f"[GUARD] get_client={t1-t0:.3f}s | decisions.create={t2-t1:.3f}s | fields={len(fields)}")
            # print("-"*50)
            answers = getattr(result, "answers", None)
            if not isinstance(answers, dict):
                return GuardBatchResult(
                    provider=self.provider,
                    model=self._model,
                    diagnostics=["Decisions API returned no answers mapping."],
                    failed=True,
                )
        except Exception as exc:
            return GuardBatchResult(
                provider=self.provider,
                model=self._model,
                diagnostics=[f"Decisions API injection guard failed: {exc}"],
                failed=True,
            )

        verdicts: dict[str, InjectionVerdict] = {}
        diagnostics: list[str] = []
        failed = False
        for field_key in fields:
            answer = answers.get(field_key)
            noul = getattr(answer, "noul", None)
            confidence = getattr(answer, "confidence", None)
            if (
                isinstance(noul, bool)
                or isinstance(confidence, bool)
                or not isinstance(noul, (int, float))
                or not isinstance(confidence, (int, float))
                or not math.isfinite(noul)
                or not math.isfinite(confidence)
            ):
                diagnostics.append(
                    f"Decisions API missing calibrated answer for field '{field_key}'."
                )
                failed = True
                verdicts[field_key] = InjectionVerdict(
                    field_key=field_key,
                    is_flagged=config.fail_mode == "uncertain",
                    provider=self.provider,
                    reason="missing_decision_answer",
                )
                continue
            score = max(0.0, min(1.0, float(noul)))
            conf = max(0.0, min(1.0, float(confidence)))
            flagged = score >= config.block_threshold and conf >= config.min_confidence
            verdicts[field_key] = InjectionVerdict(
                field_key=field_key,
                is_flagged=flagged,
                score=score,
                confidence=conf,
                provider=self.provider,
                reason="decision_flagged" if flagged else "clean",
            )
        return GuardBatchResult(
            verdicts=verdicts,
            provider=self.provider,
            model=self._model,
            diagnostics=diagnostics,
            failed=failed,
        )
