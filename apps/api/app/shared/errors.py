from __future__ import annotations

from typing import Any, NoReturn

from fastapi import HTTPException

from app.contracts._base import ContractModel
from app.contracts.validation import ValidationResult


class FieldError(ContractModel):
    field: str
    code: str
    message: str


class ApiErrorDetail(ContractModel):
    code: str
    message: str
    field_errors: list[FieldError] | None = None
    validation: ValidationResult | None = None


def raise_api_error(
    status_code: int,
    code: str,
    message: str,
    *,
    field_errors: list[FieldError] | None = None,
    validation: ValidationResult | None = None,
) -> NoReturn:
    """Raise a structured HTTPException matching WORKSPACE_WORKFLOW_CONTRACT.md."""
    detail: dict[str, Any] = {"code": code, "message": message}
    if field_errors:
        detail["field_errors"] = [item.model_dump() for item in field_errors]
    if validation is not None:
        detail["validation"] = validation.model_dump(mode="json")
    raise HTTPException(status_code=status_code, detail=detail)
