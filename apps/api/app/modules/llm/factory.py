from __future__ import annotations

from app.modules.llm.adapters.gemini import GeminiProofreader, GeminiSemanticVerifier
from app.modules.llm.adapters.gemini_decision_guard import GeminiDecisionInjectionGuard
from app.modules.llm.adapters.null import (
    NullInjectionGuard,
    NullProofreader,
    NullSemanticVerifier,
)
from app.modules.llm.adapters.ollama import OllamaProofreader, OllamaSemanticVerifier
from app.modules.llm.config_loader import LLMConfigRegistry
from app.modules.llm.ports import InjectionGuardPort, ProofreaderPort, SemanticVerifierPort
from app.modules.llm.schemas import LLMSettings


def build_llm_config_registry(settings: LLMSettings) -> LLMConfigRegistry:
    """Create a YAML config registry respecting optional override env paths."""
    return LLMConfigRegistry(
        configs_dir=settings.configs_dir_path,
        inappropriate_terms_file=settings.inappropriate_terms_path,
    )


def build_semantic_verifier(settings: LLMSettings) -> SemanticVerifierPort:
    """Construct the configured SemanticVerifierPort adapter (falls back to Null)."""
    if not settings.llm_enabled or settings.llm_provider == "disabled":
        return NullSemanticVerifier(reason="LLM semantic verification is disabled.")
    if settings.llm_provider == "gemini":
        if not settings.gemini_api_key.strip():
            return NullSemanticVerifier(
                reason="GEMINI_API_KEY is missing; falling back to NullSemanticVerifier."
            )
        return GeminiSemanticVerifier(
            api_key=settings.gemini_api_key,
            model=settings.llm_model,
            timeout_seconds=settings.llm_timeout_seconds,
        )
    if settings.llm_provider == "ollama":
        if not settings.ollama_base_url.strip() or not settings.llm_model.strip():
            return NullSemanticVerifier(
                reason="OLLAMA_BASE_URL or LLM_MODEL is missing; falling back to Null."
            )
        return OllamaSemanticVerifier(
            base_url=settings.ollama_base_url,
            model=settings.llm_model,
            timeout_seconds=settings.llm_timeout_seconds,
        )
    return NullSemanticVerifier(reason=f"Unknown LLM provider: {settings.llm_provider}")


def build_proofreader(settings: LLMSettings) -> ProofreaderPort:
    """Construct the configured ProofreaderPort adapter (falls back to Null)."""
    if not settings.llm_enabled or settings.llm_provider == "disabled":
        return NullProofreader(reason="LLM proofreading is disabled.")
    if settings.llm_provider == "gemini":
        if not settings.gemini_api_key.strip():
            return NullProofreader(
                reason="GEMINI_API_KEY is missing; falling back to NullProofreader."
            )
        return GeminiProofreader(
            api_key=settings.gemini_api_key,
            model=settings.llm_model,
            timeout_seconds=settings.llm_timeout_seconds,
        )
    if settings.llm_provider == "ollama":
        if not settings.ollama_base_url.strip() or not settings.llm_model.strip():
            return NullProofreader(
                reason="OLLAMA_BASE_URL or LLM_MODEL is missing; falling back to Null."
            )
        return OllamaProofreader(
            base_url=settings.ollama_base_url,
            model=settings.llm_model,
            timeout_seconds=settings.llm_timeout_seconds,
        )
    return NullProofreader(reason=f"Unknown LLM provider: {settings.llm_provider}")


def build_injection_guard(settings: LLMSettings) -> InjectionGuardPort:
    """Construct the configured Tier-2 InjectionGuardPort adapter (falls back to Null)."""
    if (
        not settings.llm_enabled
        or settings.llm_injection_guard_provider == "disabled"
    ):
        return NullInjectionGuard(reason="Semantic injection guard is disabled.")
    if settings.llm_injection_guard_provider == "gemini_decision":
        if not settings.gemini_api_key.strip():
            return NullInjectionGuard(
                reason="GEMINI_API_KEY is missing; falling back to NullInjectionGuard."
            )
        return GeminiDecisionInjectionGuard(
            api_key=settings.gemini_api_key,
            model=settings.llm_injection_guard_model,
            timeout_seconds=settings.llm_timeout_seconds,
        )
    return NullInjectionGuard(
        reason=f"Unknown injection guard provider: {settings.llm_injection_guard_provider}"
    )
