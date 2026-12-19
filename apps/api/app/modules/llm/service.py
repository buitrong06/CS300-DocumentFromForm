from __future__ import annotations

import hashlib
import json

from pydantic import BaseModel, ConfigDict, Field

from app.contracts.validation import FindingKind, FindingStatus, ValidationFinding
from app.modules.llm.config_loader import LLMConfigRegistry
from app.modules.llm.grounding import ground_assessment, uncertain_finding
from app.modules.llm.local_guard import evaluate_field_local
from app.modules.llm.ports import InjectionGuardPort, SemanticVerifierPort
from app.modules.llm.schemas import (
    InjectionVerdict,
    LLMSettings,
    LocalGuardFieldResult,
    RawSemanticAssessment,
    SemanticCriterionTask,
)


class SemanticVerificationResult(BaseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True)

    findings: list[ValidationFinding] = Field(default_factory=list)
    local_results: dict[str, LocalGuardFieldResult] = Field(default_factory=dict)
    injection_verdicts: dict[str, InjectionVerdict] = Field(default_factory=dict)
    provider: str
    model: str
    guard_provider: str
    guard_model: str
    prompt_version: str
    guard_config_version: str
    terms_config_version: str
    cache_key: str
    diagnostics: list[str] = Field(default_factory=list)


def compute_check_cache_key(
    *,
    tasks: list[SemanticCriterionTask],
    provider: str,
    model: str,
    guard_provider: str,
    guard_model: str,
    prompt_version: str,
    guard_config_version: str,
    terms_config_version: str,
) -> str:
    payload = {
        "provider": provider,
        "model": model,
        "guard_provider": guard_provider,
        "guard_model": guard_model,
        "prompt_version": prompt_version,
        "guard_config_version": guard_config_version,
        "terms_config_version": terms_config_version,
        "tasks": [
            {
                "field_key": task.field_key,
                "criterion_id": task.criterion_id,
                "criterion": task.criterion,
                "value": task.value,
            }
            for task in sorted(tasks, key=lambda t: (t.field_key, t.criterion_id))
        ],
    }
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


class SemanticVerificationService:
    """Four-tier advisory semantic verifier: LocalGuard -> InjectionGuard -> LLM -> Grounding."""

    def __init__(
        self,
        *,
        registry: LLMConfigRegistry,
        verifier: SemanticVerifierPort,
        injection_guard: InjectionGuardPort,
    ) -> None:
        self._registry = registry
        self._verifier = verifier
        self._guard = injection_guard

    @classmethod
    def from_settings(cls, settings: LLMSettings) -> SemanticVerificationService:
        from app.modules.llm.factory import (
            build_injection_guard,
            build_llm_config_registry,
            build_semantic_verifier,
        )

        return cls(
            registry=build_llm_config_registry(settings),
            verifier=build_semantic_verifier(settings),
            injection_guard=build_injection_guard(settings),
        )

    def verify(self, tasks: list[SemanticCriterionTask]) -> SemanticVerificationResult:
        prompt_cfg = self._registry.get_semantic_prompt()
        guard_cfg = self._registry.get_injection_guard()
        terms_cfg = self._registry.get_inappropriate_terms()
        cache_key = compute_check_cache_key(
            tasks=tasks,
            provider=self._verifier.provider,
            model=self._verifier.model,
            guard_provider=self._guard.provider,
            guard_model=self._guard.model,
            prompt_version=prompt_cfg.version,
            guard_config_version=guard_cfg.version,
            terms_config_version=terms_cfg.version,
        )
        if not tasks:
            return SemanticVerificationResult(
                provider=self._verifier.provider,
                model=self._verifier.model,
                guard_provider=self._guard.provider,
                guard_model=self._guard.model,
                prompt_version=prompt_cfg.version,
                guard_config_version=guard_cfg.version,
                terms_config_version=terms_cfg.version,
                cache_key=cache_key,
            )

        # Tier 1: Deterministic local sanitization & policy guardrails per unique field.
        field_values: dict[str, str] = {}
        for task in tasks:
            field_values.setdefault(task.field_key, task.value)

        local_results: dict[str, LocalGuardFieldResult] = {}
        guard_findings: list[ValidationFinding] = []
        fields_for_tier2: dict[str, str] = {}
        blocked_field_keys: dict[str, str] = {}

        for field_key, raw_value in field_values.items():
            local = evaluate_field_local(field_key, raw_value, guard_cfg, terms_cfg)
            local_results[field_key] = local
            for issue in local.issues:
                if issue.kind in {"non_vn_en", "inappropriate_term"}:
                    guard_findings.append(
                        ValidationFinding(
                            field_key=field_key,
                            kind=FindingKind.SEMANTIC_CRITERION,
                            status=FindingStatus.WARNING,
                            code=issue.code,
                            message=issue.message,
                            evidence_quote=issue.evidence_quote,
                        )
                    )
            if local.skip_llm:
                blocked_field_keys[field_key] = local.issues[0].message
            else:
                fields_for_tier2[field_key] = local.sanitized_text

        diagnostics: list[str] = []
        injection_verdicts: dict[str, InjectionVerdict] = {}

        # Tier 2: Semantic prompt-injection classification (e.g., gemini-decision-2).
        if fields_for_tier2:
            try:
                guard_batch = self._guard.classify(fields_for_tier2, guard_cfg.decision_guard)
            except Exception as exc:
                diagnostics.append(f"Unexpected injection guard error: {exc}")
                guard_batch = None
            if guard_batch is None:
                if guard_cfg.decision_guard.fail_mode == "uncertain":
                    for field_key in fields_for_tier2:
                        blocked_field_keys[field_key] = (
                            "Không thể xác minh an toàn nội dung tự động; "
                            "vui lòng tự rà soát theo tiêu chí."
                        )
            else:
                diagnostics.extend(guard_batch.diagnostics)
                injection_verdicts.update(guard_batch.verdicts)
                if guard_batch.failed and guard_cfg.decision_guard.fail_mode == "uncertain":
                    for field_key in fields_for_tier2:
                        blocked_field_keys[field_key] = (
                            "Dịch vụ kiểm tra an toàn nội dung gặp sự cố; "
                            "vui lòng tự rà soát theo tiêu chí."
                        )
                else:
                    for field_key, verdict in guard_batch.verdicts.items():
                        if verdict.is_flagged:
                            blocked_field_keys[field_key] = (
                                "Không thể kiểm tra ngữ nghĩa tự động cho trường này "
                                "vì có dấu hiệu chỉ thị bất thường; vui lòng tự rà soát."
                            )

        # Tier 3: Semantic verification for clean tasks only, batched per max_items_per_batch.
        clean_tasks = [task for task in tasks if task.field_key not in blocked_field_keys]
        raw_assessments: dict[tuple[str, str], RawSemanticAssessment] = {}
        verifier_failed = False

        if self._verifier.provider == "disabled":
            diagnostics.append("LLM semantic verifier is disabled.")
        elif clean_tasks:
            sanitized_map = {k: v.sanitized_text for k, v in local_results.items()}
            batch_size = prompt_cfg.defaults.max_items_per_batch
            for start in range(0, len(clean_tasks), batch_size):
                batch = clean_tasks[start : start + batch_size]
                rendered = self._registry.render_semantic_prompt(
                    provider=self._verifier.provider,
                    tasks=batch,
                    sanitized_values=sanitized_map,
                )
                try:
                    batch_result = self._verifier.verify(rendered, batch)
                except Exception as exc:
                    diagnostics.append(f"Unexpected semantic verifier error: {exc}")
                    verifier_failed = True
                    continue
                diagnostics.extend(batch_result.diagnostics)
                if batch_result.failed:
                    verifier_failed = True
                for assessment in batch_result.assessments:
                    raw_assessments[(assessment.field_key, assessment.criterion_id)] = assessment

        # Tier 4: Deterministic evidence grounding for every criterion task.
        findings = list(guard_findings)
        threshold = prompt_cfg.defaults.confidence_threshold
        for task in tasks:
            if task.field_key in blocked_field_keys:
                findings.append(uncertain_finding(task, blocked_field_keys[task.field_key]))
                continue
            if self._verifier.provider == "disabled":
                findings.append(
                    uncertain_finding(
                        task,
                        "Kiểm tra ngữ nghĩa chưa được bật; đây chỉ là cảnh báo.",
                    )
                )
                continue
            found_assessment = raw_assessments.get((task.field_key, task.criterion_id))
            if found_assessment is None:
                msg = (
                    "Không nhận được đánh giá ngữ nghĩa từ dịch vụ AI; vui lòng tự rà soát."
                    if verifier_failed
                    else "Dịch vụ AI không trả về kết quả cho tiêu chí này; vui lòng tự rà soát."
                )
                findings.append(uncertain_finding(task, msg))
                continue
            findings.append(
                ground_assessment(
                    found_assessment,
                    task,
                    task.value,
                    confidence_threshold=threshold,
                )
            )

        return SemanticVerificationResult(
            findings=findings,
            local_results=local_results,
            injection_verdicts=injection_verdicts,
            provider=self._verifier.provider,
            model=self._verifier.model,
            guard_provider=self._guard.provider,
            guard_model=self._guard.model,
            prompt_version=prompt_cfg.version,
            guard_config_version=guard_cfg.version,
            terms_config_version=terms_cfg.version,
            cache_key=cache_key,
            diagnostics=diagnostics,
        )
