from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.core.db import check_db_connection
from app.modules.auth.router import router as auth_router
from app.modules.drafts.router import router as drafts_router
from app.modules.llm.proofread_service import ProofreadingService
from app.modules.llm.service import SemanticVerificationService
from app.modules.notifications.router import router as notifications_router
from app.modules.presets.router import router as presets_router
from app.modules.rendering.router import router as rendering_router
from app.modules.submissions.apply_router import router as apply_router
from app.modules.submissions.router import router as submissions_router
from app.modules.tasks.comments_router import router as comments_router
from app.modules.tasks.router import router as tasks_router
from app.modules.tasks.subtasks_router import router as subtasks_router
from app.modules.templates.router import router as form_generations_router
from app.modules.templates.template_router import router as templates_router
from app.modules.workspaces.router import router as workspaces_router


@asynccontextmanager
async def lifespan(application: FastAPI) -> AsyncIterator[None]:
    """Initialize app-scoped singletons once per process."""
    active_settings = get_settings()
    application.state.semantic_service = SemanticVerificationService.from_settings(
        active_settings.to_llm_settings(),
        warmup=active_settings.app_env != "test",
    )
    application.state.proofreading_service = ProofreadingService.from_settings(
        active_settings.to_llm_settings(),
    )
    yield


settings = get_settings()

app = FastAPI(
    title="Document: Fill and Deliver API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "X-Render-Snapshot-Id", "X-Artifact-SHA256", "ETag"],
)

app.include_router(auth_router)
app.include_router(presets_router)
app.include_router(form_generations_router)
app.include_router(templates_router)
app.include_router(drafts_router)
app.include_router(rendering_router)
app.include_router(workspaces_router)
app.include_router(tasks_router)
app.include_router(subtasks_router)
app.include_router(comments_router)
app.include_router(submissions_router)
app.include_router(apply_router)
app.include_router(notifications_router)


@app.get("/api/health", tags=["health"])
def health_check() -> JSONResponse:
    """Return application and PostgreSQL health status."""
    db_ok = check_db_connection()
    payload = {
        "status": "ok" if db_ok else "degraded",
        "environment": settings.app_env,
        "database": "connected" if db_ok else "disconnected",
    }
    code = status.HTTP_200_OK if db_ok else status.HTTP_503_SERVICE_UNAVAILABLE
    return JSONResponse(status_code=code, content=payload)
