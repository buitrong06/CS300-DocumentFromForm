from __future__ import annotations

from typing import Protocol

from app.modules.llm.schemas import (
    DecisionGuardConfig,
    GuardBatchResult,
    ProofreadFieldTask,
    ProofreadProviderResult,
    ProviderVerifyResult,
    RenderedPrompt,
    SemanticCriterionTask,
)


class SemanticVerifierPort(Protocol):
    """Port implemented by every swappable LLM verification adapter."""

    @property
    def provider(self) -> str: ...

    @property
    def model(self) -> str: ...

    def verify(
        self,
        prompt: RenderedPrompt,
        tasks: list[SemanticCriterionTask],
    ) -> ProviderVerifyResult: ...


class ProofreaderPort(Protocol):
    """Port implemented by every swappable LLM minor-fix proofreading adapter."""

    @property
    def provider(self) -> str: ...

    @property
    def model(self) -> str: ...

    def proofread(
        self,
        prompt: RenderedPrompt,
        tasks: list[ProofreadFieldTask],
    ) -> ProofreadProviderResult: ...


class InjectionGuardPort(Protocol):
    """Port implemented by semantic prompt-injection classifiers."""

    @property
    def provider(self) -> str: ...

    @property
    def model(self) -> str: ...

    def classify(
        self,
        fields: dict[str, str],
        config: DecisionGuardConfig,
    ) -> GuardBatchResult: ...
