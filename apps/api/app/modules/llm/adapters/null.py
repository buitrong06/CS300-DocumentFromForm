from __future__ import annotations

from app.modules.llm.schemas import (
    DecisionGuardConfig,
    GuardBatchResult,
    InjectionVerdict,
    ProofreadFieldTask,
    ProofreadProviderResult,
    ProviderVerifyResult,
    RenderedPrompt,
    SemanticCriterionTask,
)


class NullSemanticVerifier:
    """No-op verifier used when LLM verification is disabled or unconfigured."""

    def __init__(self, *, reason: str = "LLM semantic verification is disabled.") -> None:
        self._reason = reason

    @property
    def provider(self) -> str:
        return "disabled"

    @property
    def model(self) -> str:
        return "none"

    def verify(
        self,
        prompt: RenderedPrompt,
        tasks: list[SemanticCriterionTask],
    ) -> ProviderVerifyResult:
        del prompt, tasks
        return ProviderVerifyResult(
            provider=self.provider,
            model=self.model,
            diagnostics=[self._reason],
            failed=False,
        )


class NullProofreader:
    """No-op LLM proofreader used when LLM proofreading is disabled or unconfigured."""

    def __init__(self, *, reason: str = "LLM proofreading is disabled.") -> None:
        self._reason = reason

    @property
    def provider(self) -> str:
        return "disabled"

    @property
    def model(self) -> str:
        return "none"

    def proofread(
        self,
        prompt: RenderedPrompt,
        tasks: list[ProofreadFieldTask],
    ) -> ProofreadProviderResult:
        del prompt, tasks
        return ProofreadProviderResult(
            provider=self.provider,
            model=self.model,
            diagnostics=[self._reason],
            failed=False,
        )


class NullInjectionGuard:
    """No-op Tier-2 injection guard used when semantic classification is disabled."""

    def __init__(self, *, reason: str = "Semantic injection guard is disabled.") -> None:
        self._reason = reason

    @property
    def provider(self) -> str:
        return "disabled"

    @property
    def model(self) -> str:
        return "none"

    def classify(
        self,
        fields: dict[str, str],
        config: DecisionGuardConfig,
    ) -> GuardBatchResult:
        del config
        return GuardBatchResult(
            verdicts={
                field_key: InjectionVerdict(
                    field_key=field_key,
                    is_flagged=False,
                    provider=self.provider,
                    reason="guard_disabled",
                )
                for field_key in fields
            },
            provider=self.provider,
            model=self.model,
            diagnostics=[self._reason],
            failed=False,
        )
