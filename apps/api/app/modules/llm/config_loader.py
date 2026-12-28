from __future__ import annotations

import json
from pathlib import Path
from string import Template
from typing import Any

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.modules.llm.schemas import (
    DecisionGuardConfig,
    GuardAction,
    ProofreadFieldTask,
    RenderedPrompt,
    SemanticCriterionTask,
)

DEFAULT_CONFIGS_DIR = Path(__file__).resolve().parent / "configs"


class PromptDefaultsConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    temperature: float = Field(default=0.0, ge=0.0, le=1.0)
    confidence_threshold: float = Field(default=0.60, ge=0.0, le=1.0)
    max_items_per_batch: int = Field(default=20, ge=1, le=200)


class ProviderOverrideConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_suffix: str = ""
    temperature: float | None = Field(default=None, ge=0.0, le=1.0)


class SemanticPromptConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    version: str = Field(min_length=1)
    defaults: PromptDefaultsConfig = Field(default_factory=PromptDefaultsConfig)
    system_instruction: str = Field(min_length=1)
    user_template: str = Field(min_length=1)
    provider_overrides: dict[str, ProviderOverrideConfig] = Field(default_factory=dict)

    @model_validator(mode="after")
    def require_items_placeholder(self) -> SemanticPromptConfig:
        if "$items_json" not in self.user_template:
            raise ValueError("user_template must contain the '$items_json' placeholder")
        return self


class LocalGuardRulesConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    max_chars_per_field: int = Field(default=20_000, ge=1)
    allowed_punctuation: str = ".,;:!?-–—_/\\()[]{}\"'“”‘’«»%&+=*#@°§•…₫$€"
    non_vn_en_action: GuardAction = "flag_skip_llm"
    blocked_phrases: list[str] = Field(default_factory=list)


class InjectionGuardConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    version: str = Field(min_length=1)
    local_rules: LocalGuardRulesConfig = Field(default_factory=LocalGuardRulesConfig)
    decision_guard: DecisionGuardConfig


class InappropriateMatchingConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    case_insensitive: bool = True
    whole_word_unicode: bool = True
    ascii_fold_phrases_min_words: int = Field(default=3, ge=1)
    action: GuardAction = "flag_skip_llm"


class InappropriateTermsConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    version: str = Field(min_length=1)
    matching: InappropriateMatchingConfig = Field(default_factory=InappropriateMatchingConfig)
    terms: list[str] = Field(default_factory=list)


def _read_yaml_mapping(path: Path) -> dict[str, Any]:
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise ValueError(f"Unable to read LLM config file {path}: {exc}") from exc
    data = yaml.safe_load(raw)
    if not isinstance(data, dict):
        raise ValueError(f"LLM config file {path} must contain a YAML mapping")
    return data


class LLMConfigRegistry:
    """Loads, validates, caches, and renders YAML prompt and guardrail configs."""

    def __init__(
        self,
        *,
        configs_dir: Path | None = None,
        inappropriate_terms_file: Path | None = None,
        default_dir: Path = DEFAULT_CONFIGS_DIR,
    ) -> None:
        self._configs_dir = configs_dir
        self._inappropriate_terms_file = inappropriate_terms_file
        self._default_dir = default_dir
        self._semantic_cache: SemanticPromptConfig | None = None
        self._proofread_cache: SemanticPromptConfig | None = None
        self._guard_cache: InjectionGuardConfig | None = None
        self._terms_cache: InappropriateTermsConfig | None = None

    def clear_cache(self) -> None:
        self._semantic_cache = None
        self._proofread_cache = None
        self._guard_cache = None
        self._terms_cache = None

    def _resolve_path(self, filename: str, explicit: Path | None = None) -> Path:
        if explicit is not None:
            if not explicit.is_file():
                raise ValueError(f"Configured LLM file does not exist: {explicit}")
            return explicit
        if self._configs_dir is not None:
            candidate = self._configs_dir / filename
            if candidate.is_file():
                return candidate
        return self._default_dir / filename

    def get_semantic_prompt(self) -> SemanticPromptConfig:
        if self._semantic_cache is None:
            path = self._resolve_path("semantic_verify.yaml")
            self._semantic_cache = SemanticPromptConfig.model_validate(_read_yaml_mapping(path))
        return self._semantic_cache

    def get_proofread_prompt(self) -> SemanticPromptConfig:
        if self._proofread_cache is None:
            path = self._resolve_path("proofread.yaml")
            self._proofread_cache = SemanticPromptConfig.model_validate(_read_yaml_mapping(path))
        return self._proofread_cache

    def get_injection_guard(self) -> InjectionGuardConfig:
        if self._guard_cache is None:
            path = self._resolve_path("injection_guard.yaml")
            self._guard_cache = InjectionGuardConfig.model_validate(_read_yaml_mapping(path))
        return self._guard_cache

    def get_inappropriate_terms(self) -> InappropriateTermsConfig:
        if self._terms_cache is None:
            path = self._resolve_path(
                "inappropriate_terms.yaml",
                explicit=self._inappropriate_terms_file,
            )
            self._terms_cache = InappropriateTermsConfig.model_validate(_read_yaml_mapping(path))
        return self._terms_cache

    def render_semantic_prompt(
        self,
        *,
        provider: str,
        tasks: list[SemanticCriterionTask],
        sanitized_values: dict[str, str],
    ) -> RenderedPrompt:
        cfg = self.get_semantic_prompt()
        override = cfg.provider_overrides.get(provider)
        system_instruction = cfg.system_instruction.strip()
        if override and override.system_suffix.strip():
            system_instruction = f"{system_instruction}\n{override.system_suffix.strip()}"
        temperature = (
            override.temperature
            if override is not None and override.temperature is not None
            else cfg.defaults.temperature
        )
        items_payload = [
            {
                "field_key": task.field_key,
                "label": task.label,
                "criterion_id": task.criterion_id,
                "criterion": task.criterion,
                "value": sanitized_values.get(task.field_key, task.value),
            }
            for task in tasks
        ]
        items_json = json.dumps(items_payload, ensure_ascii=False, indent=2)
        user_prompt = Template(cfg.user_template).safe_substitute(
            items_json=items_json,
            item_count=len(tasks),
        ).strip()
        return RenderedPrompt(
            id=cfg.id,
            version=cfg.version,
            system_instruction=system_instruction,
            user_prompt=user_prompt,
            temperature=temperature,
            confidence_threshold=cfg.defaults.confidence_threshold,
            max_items_per_batch=cfg.defaults.max_items_per_batch,
        )

    def render_proofread_prompt(
        self,
        *,
        provider: str,
        tasks: list[ProofreadFieldTask],
        sanitized_values: dict[str, str],
    ) -> RenderedPrompt:
        cfg = self.get_proofread_prompt()
        override = cfg.provider_overrides.get(provider)
        system_instruction = cfg.system_instruction.strip()
        if override and override.system_suffix.strip():
            system_instruction = f"{system_instruction}\n{override.system_suffix.strip()}"
        temperature = (
            override.temperature
            if override is not None and override.temperature is not None
            else cfg.defaults.temperature
        )
        items_payload = [
            {
                "field_key": task.field_key,
                "label": task.label,
                "field_type": task.field_type,
                "value": sanitized_values.get(task.field_key, task.value),
            }
            for task in tasks
        ]
        items_json = json.dumps(items_payload, ensure_ascii=False, indent=2)
        user_prompt = Template(cfg.user_template).safe_substitute(
            items_json=items_json,
            item_count=len(tasks),
        ).strip()
        return RenderedPrompt(
            id=cfg.id,
            version=cfg.version,
            system_instruction=system_instruction,
            user_prompt=user_prompt,
            temperature=temperature,
            confidence_threshold=cfg.defaults.confidence_threshold,
            max_items_per_batch=cfg.defaults.max_items_per_batch,
        )
