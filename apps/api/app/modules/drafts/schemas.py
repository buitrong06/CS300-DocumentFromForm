from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.contracts.validation import ValidationResult
from app.contracts.workspace_workflow import AssignmentEditorContext
from app.modules.templates.lifecycle import TemplateFieldView


class CreateDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=500)


class RenameDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=500)
    expected_version: int | None = Field(default=None, ge=1)

    @field_validator("title")
    @classmethod
    def strip_non_empty_title(cls, value: str) -> str:
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("Title must not be empty")
        return trimmed


class DraftSavePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_version: int = Field(ge=1)
    field_values: dict[str, str] = Field(default_factory=dict)


class DraftView(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    template_id: int
    title: str
    is_personal: bool
    field_values: dict[str, str]
    version: int
    updated_at: datetime


class DraftSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    template_id: int
    template_name: str
    title: str
    version: int
    created_at: datetime
    updated_at: datetime


class DraftEditorView(BaseModel):
    model_config = ConfigDict(extra="forbid")

    draft: DraftView
    template_name: str
    fields: list[TemplateFieldView]
    validation: ValidationResult
    required_complete: int
    required_total: int
    assignment_context: AssignmentEditorContext | None = None
