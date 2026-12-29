from __future__ import annotations

import httpx
from pydantic import ValidationError

from app.modules.llm.schemas import (
    ProofreadBatchEnvelope,
    ProofreadFieldTask,
    ProofreadProviderResult,
    ProviderVerifyResult,
    RenderedPrompt,
    SemanticBatchEnvelope,
    SemanticCriterionTask,
)


class OllamaSemanticVerifier:
    """Local Ollama-compatible /api/chat adapter implementing SemanticVerifierPort."""

    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        timeout_seconds: float = 30.0,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._model = model
        self._timeout_seconds = timeout_seconds
        self._http_client = http_client

    @property
    def provider(self) -> str:
        return "ollama"

    @property
    def model(self) -> str:
        return self._model

    def verify(
        self,
        prompt: RenderedPrompt,
        tasks: list[SemanticCriterionTask],
    ) -> ProviderVerifyResult:
        if not tasks:
            return ProviderVerifyResult(provider=self.provider, model=self._model)
        payload = {
            "model": self._model,
            "stream": False,
            "format": SemanticBatchEnvelope.model_json_schema(),
            "options": {"temperature": prompt.temperature},
            "messages": [
                {"role": "system", "content": prompt.system_instruction},
                {"role": "user", "content": prompt.user_prompt},
            ],
        }
        try:
            if self._http_client is not None:
                response = self._http_client.post(f"{self._base_url}/api/chat", json=payload)
            else:
                with httpx.Client(timeout=self._timeout_seconds) as client:
                    response = client.post(f"{self._base_url}/api/chat", json=payload)
            response.raise_for_status()
            content = response.json()["message"]["content"]
            envelope = SemanticBatchEnvelope.model_validate_json(content)
        except (httpx.HTTPError, KeyError, TypeError, ValidationError, ValueError) as exc:
            return ProviderVerifyResult(
                provider=self.provider,
                model=self._model,
                diagnostics=[f"Ollama verification failed: {exc}"],
                failed=True,
            )
        return ProviderVerifyResult(
            assessments=envelope.assessments,
            provider=self.provider,
            model=self._model,
        )


class OllamaProofreader:
    """Local Ollama-compatible /api/chat adapter implementing ProofreaderPort."""

    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        timeout_seconds: float = 30.0,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._model = model
        self._timeout_seconds = timeout_seconds
        self._http_client = http_client

    @property
    def provider(self) -> str:
        return "ollama"

    @property
    def model(self) -> str:
        return self._model

    def proofread(
        self,
        prompt: RenderedPrompt,
        tasks: list[ProofreadFieldTask],
    ) -> ProofreadProviderResult:
        if not tasks:
            return ProofreadProviderResult(provider=self.provider, model=self._model)
        payload = {
            "model": self._model,
            "stream": False,
            "format": ProofreadBatchEnvelope.model_json_schema(),
            "options": {"temperature": prompt.temperature},
            "messages": [
                {"role": "system", "content": prompt.system_instruction},
                {"role": "user", "content": prompt.user_prompt},
            ],
        }
        try:
            if self._http_client is not None:
                response = self._http_client.post(f"{self._base_url}/api/chat", json=payload)
            else:
                with httpx.Client(timeout=self._timeout_seconds) as client:
                    response = client.post(f"{self._base_url}/api/chat", json=payload)
            response.raise_for_status()
            content = response.json()["message"]["content"]
            envelope = ProofreadBatchEnvelope.model_validate_json(content)
        except (httpx.HTTPError, KeyError, TypeError, ValidationError, ValueError) as exc:
            return ProofreadProviderResult(
                provider=self.provider,
                model=self._model,
                diagnostics=[f"Ollama proofreading failed: {exc}"],
                failed=True,
            )
        return ProofreadProviderResult(
            suggestions=envelope.suggestions,
            provider=self.provider,
            model=self._model,
        )
