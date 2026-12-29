from __future__ import annotations

from typing import Annotated

from fastapi import Depends, Request

from app.core.config import get_settings
from app.modules.llm.proofread_service import ProofreadingService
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


def get_proofreading_service(request: Request) -> ProofreadingService:
    """Return the app-scoped singleton ProofreadingService."""
    service = getattr(request.app.state, "proofreading_service", None)
    if isinstance(service, ProofreadingService):
        return service
    settings = get_settings()
    service = ProofreadingService.from_settings(settings.to_llm_settings())
    request.app.state.proofreading_service = service
    return service


SemanticServiceDep = Annotated[SemanticVerificationService, Depends(get_semantic_service)]
ProofreadingServiceDep = Annotated[ProofreadingService, Depends(get_proofreading_service)]
