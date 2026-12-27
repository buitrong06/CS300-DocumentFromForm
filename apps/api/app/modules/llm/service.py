from __future__ import annotations

import hashlib
import json

from pydantic import BaseModel, ConfigDict, Field

from app.contracts.validation import FindingKind, FindingStatus, ValidationFinding
from app.modules.llm.config_loader import (
    InappropriateTermsConfig,
    InjectionGuardConfig,
    LLMConfigRegistry,
)
from app.modules.llm.grounding import ground_assessment, uncertain_finding
from app.modules.llm.local_guard import evaluate_field_local
from app.modules.llm.ports import InjectionGuardPort, SemanticVerifierPort
from app.modules.llm.schemas import (
    DecisionGuardConfig,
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
    has_incomplete_assessments: bool = False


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
    def from_settings(
        cls,
        settings: LLMSettings,
        *,
        warmup: bool = False,
    ) -> SemanticVerificationService:
        from app.modules.llm.factory import (
            build_injection_guard,
            build_llm_config_registry,
            build_semantic_verifier,
        )

        registry = build_llm_config_registry(settings)
        verifier = build_semantic_verifier(settings)
        guard = build_injection_guard(settings)
        if (
            warmup
            and settings.llm_injection_guard_provider != "disabled"
            and guard.provider not in {"disabled", "null", "none"}
        ):
            decision_cfg = registry.get_injection_guard().decision_guard
            guard.classify({"_warmup": "ok"}, decision_cfg)
        return cls(
            registry=registry,
            verifier=verifier,
            injection_guard=guard,
        )

    def _run_local_guard(
        self,
        tasks: list[SemanticCriterionTask],
        guard_cfg: InjectionGuardConfig,
        terms_cfg: InappropriateTermsConfig,
    ) -> tuple[
        dict[str, LocalGuardFieldResult],
        list[ValidationFinding],
        dict[str, str],
    ]:
        """Tier 1: deterministic sanitization, EN/VN allowlist, blocked phrases, and terms."""
        field_values: dict[str, str] = {}
        for task in tasks:
            field_values.setdefault(task.field_key, task.value)

        local_results: dict[str, LocalGuardFieldResult] = {}
        guard_findings: list[ValidationFinding] = []
        fields_for_tier2: dict[str, str] = {}
        for field_key, raw_value in field_values.items():
            local = evaluate_field_local(field_key, raw_value, guard_cfg, terms_cfg)
            local_results[field_key] = local
            for issue in local.issues:
                is_warning = issue.kind in {"non_vn_en", "inappropriate_term"}
                if is_warning or issue.skip_llm:
                    message = issue.message
                    if issue.skip_llm:
                        message += " Chưa kiểm tra ngữ nghĩa cho trường này."
                    guard_findings.append(
                        ValidationFinding(
                            field_key=field_key,
                            kind=FindingKind.SEMANTIC_CRITERION,
                            status=FindingStatus.WARNING if is_warning else FindingStatus.UNCERTAIN,
                            code=issue.code,
                            message=message,
                            evidence_quote=issue.evidence_quote,
                        )
                    )
            if not local.skip_llm:
                fields_for_tier2[field_key] = local.sanitized_text

        return local_results, guard_findings, fields_for_tier2

    def _run_injection_guard(
        self,
        fields_for_tier2: dict[str, str],
        decision_cfg: DecisionGuardConfig,
    ) -> tuple[dict[str, InjectionVerdict], dict[str, str], list[str]]:
        """Tier 2: semantic prompt-injection classification (e.g., gemini-decision-2)."""
        if not fields_for_tier2:
            return {}, {}, []

        diagnostics: list[str] = []
        injection_verdicts: dict[str, InjectionVerdict] = {}
        blocked: dict[str, str] = {}

        try:
            guard_batch = self._guard.classify(fields_for_tier2, decision_cfg)
        except Exception as exc:
            diagnostics.append(f"Unexpected injection guard error: {exc}")
            guard_batch = None

        if guard_batch is None:
            if decision_cfg.fail_mode == "uncertain":
                reason = (
                    "Không thể xác minh an toàn nội dung tự động; "
                    "vui lòng tự rà soát theo tiêu chí."
                )
                blocked = dict.fromkeys(fields_for_tier2, reason)
            return injection_verdicts, blocked, diagnostics

        diagnostics.extend(guard_batch.diagnostics)
        injection_verdicts.update(guard_batch.verdicts)
        if guard_batch.failed and decision_cfg.fail_mode == "uncertain":
            reason = (
                "Dịch vụ kiểm tra an toàn nội dung gặp sự cố; "
                "vui lòng tự rà soát theo tiêu chí."
            )
            blocked = dict.fromkeys(fields_for_tier2, reason)
            return injection_verdicts, blocked, diagnostics

        for field_key, verdict in guard_batch.verdicts.items():
            if verdict.is_flagged:
                blocked[field_key] = (
                    "Không thể kiểm tra ngữ nghĩa tự động cho trường này "
                    "vì có dấu hiệu chỉ thị bất thường; vui lòng tự rà soát."
                )
        return injection_verdicts, blocked, diagnostics

    def _invoke_verifier_batches(
        self,
        tasks: list[SemanticCriterionTask],
        sanitized_map: dict[str, str],
        max_items_per_batch: int,
        raw_assessments: dict[tuple[str, str], RawSemanticAssessment],
        diagnostics: list[str],
    ) -> bool:
        failed = False
        for start in range(0, len(tasks), max_items_per_batch):
            batch = tasks[start : start + max_items_per_batch]
            rendered = self._registry.render_semantic_prompt(
                provider=self._verifier.provider,
                tasks=batch,
                sanitized_values=sanitized_map,
            )
            try:
                batch_result = self._verifier.verify(rendered, batch)
            except Exception as exc:
                diagnostics.append(f"Unexpected semantic verifier error: {exc}")
                failed = True
                continue
            diagnostics.extend(batch_result.diagnostics)
            if batch_result.failed:
                failed = True
            for assessment in batch_result.assessments:
                raw_assessments[(assessment.field_key, assessment.criterion_id)] = assessment
        return failed

    def _run_verifier(
        self,
        clean_tasks: list[SemanticCriterionTask],
        sanitized_map: dict[str, str],
        max_items_per_batch: int,
    ) -> tuple[dict[tuple[str, str], RawSemanticAssessment], bool, list[str]]:
        """Tier 3: batched semantic verification on fields that cleared Tiers 1 and 2."""
        if self._verifier.provider == "disabled":
            return {}, False, ["LLM semantic verifier is disabled."]
        if not clean_tasks:
            return {}, False, []

        raw_assessments: dict[tuple[str, str], RawSemanticAssessment] = {}
        diagnostics: list[str] = []
        verifier_failed = self._invoke_verifier_batches(
            clean_tasks,
            sanitized_map,
            max_items_per_batch,
            raw_assessments,
            diagnostics,
        )

        # Retry once for any tasks omitted by the provider on a non-failed call.
        if not verifier_failed:
            missing = [
                task
                for task in clean_tasks
                if (task.field_key, task.criterion_id) not in raw_assessments
            ]
            if missing:
                retry_failed = self._invoke_verifier_batches(
                    missing,
                    sanitized_map,
                    max_items_per_batch,
                    raw_assessments,
                    diagnostics,
                )
                verifier_failed = verifier_failed or retry_failed

        return raw_assessments, verifier_failed, diagnostics

    def _build_findings(
        self,
        tasks: list[SemanticCriterionTask],
        guard_findings: list[ValidationFinding],
        blocked_field_keys: dict[str, str],
        raw_assessments: dict[tuple[str, str], RawSemanticAssessment],
        *,
        verifier_failed: bool,
        confidence_threshold: float,
    ) -> list[ValidationFinding]:
        """Tier 4: deterministic evidence grounding for every criterion task."""
        findings = list(guard_findings)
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
                    confidence_threshold=confidence_threshold,
                )
            )
        return findings

    def compute_cache_key(self, tasks: list[SemanticCriterionTask]) -> str:
        prompt_cfg = self._registry.get_semantic_prompt()
        guard_cfg = self._registry.get_injection_guard()
        terms_cfg = self._registry.get_inappropriate_terms()
        return compute_check_cache_key(
            tasks=tasks,
            provider=self._verifier.provider,
            model=self._verifier.model,
            guard_provider=self._guard.provider,
            guard_model=self._guard.model,
            prompt_version=prompt_cfg.version,
            guard_config_version=guard_cfg.version,
            terms_config_version=terms_cfg.version,
        )

    def verify(self, tasks: list[SemanticCriterionTask]) -> SemanticVerificationResult:
        prompt_cfg = self._registry.get_semantic_prompt()
        guard_cfg = self._registry.get_injection_guard()
        terms_cfg = self._registry.get_inappropriate_terms()
        cache_key = self.compute_cache_key(tasks)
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

        local_results, guard_findings, fields_for_tier2 = (
            self._run_local_guard(tasks, guard_cfg, terms_cfg)
        )
        injection_verdicts, guard_blocked, guard_diagnostics = self._run_injection_guard(
            fields_for_tier2,
            guard_cfg.decision_guard,
        )
        eligible_tasks = [task for task in tasks if task.field_key in fields_for_tier2]
        clean_tasks = [task for task in eligible_tasks if task.field_key not in guard_blocked]
        raw_assessments, verifier_failed, verifier_diagnostics = self._run_verifier(
            clean_tasks,
            fields_for_tier2,
            prompt_cfg.defaults.max_items_per_batch,
        )

        findings = self._build_findings(
            eligible_tasks,
            guard_findings,
            guard_blocked,
            raw_assessments,
            verifier_failed=verifier_failed,
            confidence_threshold=prompt_cfg.defaults.confidence_threshold,
        )

        has_incomplete_assessments = self._verifier.provider != "disabled" and (
            verifier_failed
            or any(
                (task.field_key, task.criterion_id) not in raw_assessments
                for task in clean_tasks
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
            diagnostics=[*guard_diagnostics, *verifier_diagnostics],
            has_incomplete_assessments=has_incomplete_assessments,
        )
