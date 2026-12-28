from __future__ import annotations

from typing import Any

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


class GeminiSemanticVerifier:
    """Gemini Interactions API adapter (default: gemini-3.5-flash-lite on v1, store=False)."""

    def __init__(
        self,
        *,
        api_key: str,
        model: str = "gemini-3.5-flash-lite",
        timeout_seconds: float = 15.0,
        client: Any | None = None,
    ) -> None:
        self._api_key = api_key
        self._model = model
        self._timeout_seconds = timeout_seconds
        self._client = client

    @property
    def provider(self) -> str:
        return "gemini"

    @property
    def model(self) -> str:
        return self._model

    def _get_client(self) -> Any:
        if self._client is not None:
            return self._client
        if not self._api_key.strip():
            raise RuntimeError("GEMINI_API_KEY is required for GeminiSemanticVerifier.")
        try:
            import importlib

            genai: Any = importlib.import_module("google.genai")
        except ImportError as exc:
            raise RuntimeError(
                "google-genai>=3.8.0 is not installed. "
                "Install it with: pip install 'google-genai>=3.8.0'"
            ) from exc
        timeout_ms = max(1_000, int(self._timeout_seconds * 1000))
        self._client = genai.Client(
            api_key=self._api_key,
            http_options={"timeout": timeout_ms},
        )
        return self._client

    def verify(
        self,
        prompt: RenderedPrompt,
        tasks: list[SemanticCriterionTask],
    ) -> ProviderVerifyResult:
        if not tasks:
            return ProviderVerifyResult(provider=self.provider, model=self._model)
        try:
            client = self._get_client()
            interaction = client.interactions.create(
                model=self._model,
                system_instruction=prompt.system_instruction,
                input=prompt.user_prompt,
                generation_config={"temperature": prompt.temperature},
                response_format={
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": SemanticBatchEnvelope.model_json_schema(),
                },
                store=False,
            )
            raw_text = getattr(interaction, "output_text", None)
            if not isinstance(raw_text, str) or not raw_text.strip():
                return ProviderVerifyResult(
                    provider=self.provider,
                    model=self._model,
                    diagnostics=["Gemini returned an empty output_text payload."],
                    failed=True,
                )
            envelope = SemanticBatchEnvelope.model_validate_json(raw_text)
        except (ValidationError, ValueError) as exc:
            return ProviderVerifyResult(
                provider=self.provider,
                model=self._model,
                diagnostics=[f"Gemini returned invalid structured output: {exc}"],
                failed=True,
            )
        except Exception as exc:
            return ProviderVerifyResult(
                provider=self.provider,
                model=self._model,
                diagnostics=[f"Gemini verification failed: {exc}"],
                failed=True,
            )
        return ProviderVerifyResult(
            assessments=envelope.assessments,
            provider=self.provider,
            model=self._model,
        )


class GeminiProofreader:
    """Gemini Interactions API adapter for minor-fix proofreading (store=False)."""

    def __init__(
        self,
        *,
        api_key: str,
        model: str = "gemini-3.5-flash-lite",
        timeout_seconds: float = 15.0,
        client: Any | None = None,
    ) -> None:
        self._api_key = api_key
        self._model = model
        self._timeout_seconds = timeout_seconds
        self._client = client

    @property
    def provider(self) -> str:
        return "gemini"

    @property
    def model(self) -> str:
        return self._model

    def _get_client(self) -> Any:
        if self._client is not None:
            return self._client
        if not self._api_key.strip():
            raise RuntimeError("GEMINI_API_KEY is required for GeminiProofreader.")
        try:
            import importlib

            genai: Any = importlib.import_module("google.genai")
        except ImportError as exc:
            raise RuntimeError(
                "google-genai>=3.8.0 is not installed. "
                "Install it with: pip install 'google-genai>=3.8.0'"
            ) from exc
        timeout_ms = max(1_000, int(self._timeout_seconds * 1000))
        self._client = genai.Client(
            api_key=self._api_key,
            http_options={"timeout": timeout_ms},
        )
        return self._client

    def proofread(
        self,
        prompt: RenderedPrompt,
        tasks: list[ProofreadFieldTask],
    ) -> ProofreadProviderResult:
        if not tasks:
            return ProofreadProviderResult(provider=self.provider, model=self._model)
        try:
            client = self._get_client()
            interaction = client.interactions.create(
                model=self._model,
                system_instruction=prompt.system_instruction,
                input=prompt.user_prompt,
                generation_config={"temperature": prompt.temperature},
                response_format={
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": ProofreadBatchEnvelope.model_json_schema(),
                },
                store=False,
            )
            raw_text = getattr(interaction, "output_text", None)
            if not isinstance(raw_text, str) or not raw_text.strip():
                return ProofreadProviderResult(
                    provider=self.provider,
                    model=self._model,
                    diagnostics=["Gemini proofreader returned an empty output_text payload."],
                    failed=True,
                )
            envelope = ProofreadBatchEnvelope.model_validate_json(raw_text)
        except (ValidationError, ValueError) as exc:
            return ProofreadProviderResult(
                provider=self.provider,
                model=self._model,
                diagnostics=[f"Gemini proofreader returned invalid structured output: {exc}"],
                failed=True,
            )
        except Exception as exc:
            return ProofreadProviderResult(
                provider=self.provider,
                model=self._model,
                diagnostics=[f"Gemini proofreading failed: {exc}"],
                failed=True,
            )
        return ProofreadProviderResult(
            suggestions=envelope.suggestions,
            provider=self.provider,
            model=self._model,
        )
