from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

from app.modules.llm.config_loader import (
    InappropriateTermsConfig,
    InjectionGuardConfig,
    LLMConfigRegistry,
)
from app.modules.llm.local_guard import evaluate_field_local
from app.modules.llm.ports import InjectionGuardPort, ProofreaderPort
from app.modules.llm.proofread_guard import (
    CandidateSuggestion,
    finalize_field_suggestions,
    ground_field_suggestions,
)
from app.modules.llm.proofread_rules import run_deterministic_proofread
from app.modules.llm.schemas import (
    CorrectionSuggestion,
    DecisionGuardConfig,
    LLMSettings,
    ProofreadFieldTask,
    ProofreadLLMStatus,
    RawCorrectionSuggestion,
)


class ProofreadingResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    suggestions: list[CorrectionSuggestion] = Field(default_factory=list)
    provider: str
    model: str
    guard_provider: str
    guard_model: str
    prompt_version: str
    llm_status: ProofreadLLMStatus = "ok"
    diagnostics: list[str] = Field(default_factory=list)


class ProofreadingService:
    """Hybrid UC-A08 proofreader: deterministic rules, guarded LLM, and mandatory post-checks."""

    def __init__(
        self,
        *,
        registry: LLMConfigRegistry,
        proofreader: ProofreaderPort,
        injection_guard: InjectionGuardPort,
    ) -> None:
        self._registry = registry
        self._proofreader = proofreader
        self._guard = injection_guard

    @classmethod
    def from_settings(cls, settings: LLMSettings) -> ProofreadingService:
        from app.modules.llm.factory import (
            build_injection_guard,
            build_llm_config_registry,
            build_proofreader,
        )

        return cls(
            registry=build_llm_config_registry(settings),
            proofreader=build_proofreader(settings),
            injection_guard=build_injection_guard(settings),
        )

    def _filter_fields_for_llm(
        self,
        tasks: list[ProofreadFieldTask],
        guard_cfg: InjectionGuardConfig,
        terms_cfg: InappropriateTermsConfig,
        decision_cfg: DecisionGuardConfig,
    ) -> tuple[list[ProofreadFieldTask], dict[str, str], list[str], bool]:
        diagnostics: list[str] = []
        sanitized_for_tier2: dict[str, str] = {}
        for task in tasks:
            local = evaluate_field_local(task.field_key, task.value, guard_cfg, terms_cfg)
            if not local.skip_llm:
                sanitized_for_tier2[task.field_key] = local.sanitized_text
            else:
                diagnostics.append(
                    f"Skipped LLM proofreading for field '{task.field_key}' due to LocalGuard."
                )

        if not sanitized_for_tier2:
            return [], {}, diagnostics, False

        blocked_keys: set[str] = set()
        guard_failed = False
        try:
            guard_batch = self._guard.classify(sanitized_for_tier2, decision_cfg)
        except Exception as exc:
            diagnostics.append(f"Unexpected injection guard error during proofreading: {exc}")
            guard_batch = None

        if guard_batch is None or guard_batch.failed:
            guard_failed = True
        if guard_batch is None:
            if decision_cfg.fail_mode == "uncertain":
                blocked_keys = set(sanitized_for_tier2)
        else:
            diagnostics.extend(guard_batch.diagnostics)
            if guard_batch.failed and decision_cfg.fail_mode == "uncertain":
                blocked_keys = set(sanitized_for_tier2)
            else:
                for key, verdict in guard_batch.verdicts.items():
                    if verdict.is_flagged:
                        blocked_keys.add(key)
                        diagnostics.append(
                            f"Skipped LLM proofreading for field '{key}' due to InjectionGuard."
                        )

        clean_tasks = [
            task
            for task in tasks
            if task.field_key in sanitized_for_tier2 and task.field_key not in blocked_keys
        ]
        return clean_tasks, sanitized_for_tier2, diagnostics, guard_failed

    def _run_llm_proofreader(
        self,
        clean_tasks: list[ProofreadFieldTask],
        sanitized_map: dict[str, str],
        max_items_per_batch: int,
    ) -> tuple[list[RawCorrectionSuggestion], list[str], set[str]]:
        """Return the raw suggestions, diagnostics, and keys of Fields the LLM really checked."""
        checked_keys: set[str] = set()
        raw_suggestions: list[RawCorrectionSuggestion] = []
        diagnostics: list[str] = []
        for start in range(0, len(clean_tasks), max_items_per_batch):
            batch = clean_tasks[start : start + max_items_per_batch]
            rendered = self._registry.render_proofread_prompt(
                provider=self._proofreader.provider,
                tasks=batch,
                sanitized_values=sanitized_map,
            )
            try:
                batch_result = self._proofreader.proofread(rendered, batch)
            except Exception as exc:
                diagnostics.append(f"Unexpected proofreader error: {exc}")
                continue
            diagnostics.extend(batch_result.diagnostics)
            if not batch_result.failed:
                checked_keys.update(task.field_key for task in batch)
            raw_suggestions.extend(batch_result.suggestions)
        return raw_suggestions, diagnostics, checked_keys

    def proofread(self, tasks: list[ProofreadFieldTask]) -> ProofreadingResult:
        prompt_cfg = self._registry.get_proofread_prompt()
        guard_cfg = self._registry.get_injection_guard()
        terms_cfg = self._registry.get_inappropriate_terms()

        if not tasks:
            return ProofreadingResult(
                provider=self._proofreader.provider,
                model=self._proofreader.model,
                guard_provider=self._guard.provider,
                guard_model=self._guard.model,
                prompt_version=prompt_cfg.version,
            )

        # Layer 1: Deterministic Vietnamese proofreading rules (always run).
        candidates_by_field: dict[str, list[CandidateSuggestion]] = {
            task.field_key: run_deterministic_proofread(task) for task in tasks
        }

        # Layer 2: Optional guarded LLM proofreader.
        diagnostics: list[str] = []
        llm_status: ProofreadLLMStatus = "disabled"
        if self._proofreader.provider != "disabled":
            clean_tasks, sanitized_map, guard_diagnostics, guard_failed = (
                self._filter_fields_for_llm(tasks, guard_cfg, terms_cfg, guard_cfg.decision_guard)
            )
            diagnostics.extend(guard_diagnostics)
            raw_llm, llm_diagnostics, checked_keys = self._run_llm_proofreader(
                clean_tasks,
                sanitized_map,
                prompt_cfg.defaults.max_items_per_batch,
            )
            diagnostics.extend(llm_diagnostics)

            unchecked = {task.field_key for task in tasks if task.value.strip()} - checked_keys
            if not unchecked:
                llm_status = "ok"
            elif not checked_keys and (guard_failed or clean_tasks):
                llm_status = "failed"
            else:
                llm_status = "partial"

            for task in clean_tasks:
                candidates_by_field[task.field_key].extend(
                    ground_field_suggestions(
                        [raw for raw in raw_llm if raw.field_key == task.field_key],
                        field_label=task.label,
                        source_text=task.value,
                        confidence_threshold=prompt_cfg.defaults.confidence_threshold,
                    )
                )
        else:
            diagnostics.append("LLM proofreader is disabled; deterministic rules ran.")

        # Layer 3: Mandatory deterministic post-check, overlap resolution, sensitive-entity tagging.
        final_suggestions: list[CorrectionSuggestion] = []
        for task in tasks:
            final_suggestions.extend(
                finalize_field_suggestions(
                    task.value,
                    candidates_by_field.get(task.field_key, []),
                )
            )

        return ProofreadingResult(
            suggestions=final_suggestions,
            provider=self._proofreader.provider,
            model=self._proofreader.model,
            guard_provider=self._guard.provider,
            guard_model=self._guard.model,
            prompt_version=prompt_cfg.version,
            llm_status=llm_status,
            diagnostics=diagnostics,
        )
