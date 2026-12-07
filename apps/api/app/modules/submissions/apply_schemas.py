from __future__ import annotations

from typing import Literal

from pydantic import JsonValue

from app.contracts._base import ContractModel, EntityId, Version

ApplyContext = Literal["parent_assignee", "root_assigner"]


class ApplyTargetDraft(ContractModel):
    id: EntityId
    template_id: EntityId
    version: Version


class ApplyTargetOption(ContractModel):
    id: EntityId
    title: str
    version: Version


class ApplyContribution(ContractModel):
    submission_id: EntityId
    source_task_id: EntityId
    public_code: str
    value: JsonValue


class ApplyFieldOption(ContractModel):
    template_field_id: EntityId
    field_key: str
    label: str
    current_value: JsonValue = None
    contributions: list[ApplyContribution]


class ApplyOptions(ContractModel):
    """`UC-B06` apply-options. `mode` and `template_id` are additive helpers for the UI."""

    mode: ApplyContext
    template_id: EntityId
    target_draft: ApplyTargetDraft | None
    targets: list[ApplyTargetOption]
    fields: list[ApplyFieldOption]


class ApplyResult(ContractModel):
    draft_id: EntityId
    draft_version: Version
    field_key: str
    value_after: str
    apply_log_id: EntityId
