from __future__ import annotations

from typing import Annotated

from fastapi import Depends, Request

from app.core.config import get_settings
from app.modules.llm.service import SemanticVerificationService


def get_semantic_service(request: Request) -> SemanticVerificationService:
    """Return the app-scoped singleton SemanticVerificationService."""
    service = getattr(request.app.state, "semantic_service", None)
    if isinstance(service, SemanticVerificationService):
        return service
    settings = get_settings()
    service = SemanticVerificationService.from_settings(
        settings.to_llm_settings(),
        warmup=settings.app_env != "test",
    )
    request.app.state.semantic_service = service
    return service


SemanticServiceDep = Annotated[SemanticVerificationService, Depends(get_semantic_service)]
