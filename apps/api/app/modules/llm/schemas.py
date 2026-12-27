from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# Version stored with cached Draft findings so outdated assessments can be refreshed on demand.
SEMANTIC_CHECK_RESULT_VERSION = 2

Verdict = Literal["passed", "warning", "uncertain"]
LLMProviderName = Literal["disabled", "gemini", "ollama"]
GuardProviderName = Literal["disabled", "gemini_decision"]
GuardAction = Literal["flag_skip_llm", "warn_only"]
FailMode = Literal["uncertain", "allow"]
LocalIssueKind = Literal["blocked_phrase", "non_vn_en", "inappropriate_term", "too_long"]


class LLMSettings(BaseSettings):
    """Standalone settings for the LLM verification module (env-driven)."""

    model_config = SettingsConfigDict(
        env_file=(".env",),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    llm_enabled: bool = False
    llm_provider: LLMProviderName = "disabled"  # disabled | gemini | ollama
    llm_model: str = "gemini-3.5-flash-lite"
    llm_timeout_seconds: float = Field(default=15.0, gt=0.0, le=120.0)

    llm_injection_guard_provider: GuardProviderName = "disabled"  # disabled | gemini_decision
    llm_injection_guard_model: str = "gemini-decision-2"

    llm_configs_dir: str = ""
    llm_inappropriate_terms_file: str = ""

    gemini_api_key: str = ""
    ollama_base_url: str = "http://127.0.0.1:11434"

    @property
    def configs_dir_path(self) -> Path | None:
        raw = self.llm_configs_dir.strip()
        return Path(raw) if raw else None

    @property
    def inappropriate_terms_path(self) -> Path | None:
        raw = self.llm_inappropriate_terms_file.strip()
        return Path(raw) if raw else None


class SemanticCriterionTask(BaseModel):
    """One (field, semantic criterion) pair submitted for advisory verification."""

    model_config = ConfigDict(extra="forbid")

    field_key: str = Field(min_length=1, max_length=255)
    label: str = Field(min_length=1, max_length=255)
    criterion_id: str = Field(min_length=1, max_length=255)
    criterion: str = Field(min_length=1, max_length=10_000)
    value: str


class RawSemanticAssessment(BaseModel):
    """Structured judgement returned by an LLM adapter before deterministic grounding."""

    model_config = ConfigDict(extra="forbid")

    field_key: str = Field(min_length=1, max_length=255)
    criterion_id: str = Field(min_length=1, max_length=255)
    verdict: Verdict
    evidence_quote: str | None = Field(default=None, max_length=2_000)
    message: str = Field(min_length=1, max_length=2_000)
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)


class SemanticBatchEnvelope(BaseModel):
    """JSON schema envelope requested from structured-output LLM providers."""

    model_config = ConfigDict(extra="forbid")

    assessments: list[RawSemanticAssessment] = Field(default_factory=list)


class RenderedPrompt(BaseModel):
    """Prompt rendered from YAML config ready to pass into any SemanticVerifierPort."""

    model_config = ConfigDict(frozen=True)

    id: str
    version: str
    system_instruction: str
    user_prompt: str
    temperature: float = Field(ge=0.0, le=1.0)
    confidence_threshold: float = Field(ge=0.0, le=1.0)
    max_items_per_batch: int = Field(ge=1)


class DecisionGuardConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    block_threshold: float = Field(default=0.80, ge=0.0, le=1.0)
    min_confidence: float = Field(default=0.60, ge=0.0, le=1.0)
    fail_mode: FailMode = "uncertain"
    question_instructions: str = Field(min_length=1)


class InjectionVerdict(BaseModel):
    model_config = ConfigDict(frozen=True)

    field_key: str
    is_flagged: bool
    score: float | None = Field(default=None, ge=0.0, le=1.0)
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    provider: str
    reason: str | None = None


class GuardBatchResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    verdicts: dict[str, InjectionVerdict] = Field(default_factory=dict)
    provider: str
    model: str
    diagnostics: list[str] = Field(default_factory=list)
    failed: bool = False


class ProviderVerifyResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    assessments: list[RawSemanticAssessment] = Field(default_factory=list)
    provider: str
    model: str
    diagnostics: list[str] = Field(default_factory=list)
    failed: bool = False


class LocalGuardIssue(BaseModel):
    model_config = ConfigDict(frozen=True)

    field_key: str
    code: str
    kind: LocalIssueKind
    message: str
    evidence_quote: str | None = None
    skip_llm: bool = True


class LocalGuardFieldResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    field_key: str
    original_text: str
    sanitized_text: str
    issues: tuple[LocalGuardIssue, ...] = ()
    skip_llm: bool = False
