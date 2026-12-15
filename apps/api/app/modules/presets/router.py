from __future__ import annotations

from typing import Annotated, Any
from urllib.parse import unquote

from fastapi import APIRouter, Body, Depends, Header, HTTPException, status
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.models import FormattingPreset
from app.modules.auth.dependencies import CurrentUserId
from app.modules.presets.detail import (
    PresetDetailView,
    PresetPreviewRequest,
    PresetPreviewView,
    field_views,
    preset_detail_view,
)
from app.modules.presets.importer import PresetImportError, PresetImportView, analyze_preset_docx
from app.modules.presets.service import (
    CreatePresetRequest,
    DraftPreviewRequest,
    PresetRequestError,
    create_preset,
    merge_blocks,
    validate_blocks,
)
from app.modules.templates.lifecycle import TemplatePublishError, generate_preset_source
from app.modules.templates.preset_skeletons import build_plan, preset_type_keys
from app.modules.templates.services.docx_preview import DocxPreviewError, DocxPreviewRenderer

router = APIRouter(prefix="/api/presets", tags=["presets"])
DOCX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
MAX_SAMPLE_BYTES = 25 * 1024 * 1024


class PresetOptionView(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    slug: str
    name: str
    version: int
    document_type_keys: list[str]


Database = Annotated[Session, Depends(get_db)]


def document_type_keys(document_types: dict[str, Any]) -> list[str]:
    """Document type keys in canonical preset order, not alphabetical order."""
    return preset_type_keys(document_types)


@router.get("", response_model=list[PresetOptionView])
def list_available_presets(owner_id: CurrentUserId, db: Database) -> list[PresetOptionView]:
    with db.begin():
        presets = list(
            db.scalars(
                select(FormattingPreset)
                .where(
                    FormattingPreset.status == "published",
                    FormattingPreset.is_builtin.is_(True)
                    | (FormattingPreset.created_by == owner_id),
                )
                .order_by(
                    FormattingPreset.is_builtin.desc(),
                    FormattingPreset.name,
                    FormattingPreset.id,
                )
            )
        )
        return [
            PresetOptionView(
                id=preset.id,
                slug=preset.slug,
                name=preset.name,
                version=preset.version,
                document_type_keys=document_type_keys(preset.document_types),
            )
            for preset in presets
        ]


def visible_preset(db: Session, owner_id: int, preset_id: int) -> FormattingPreset:
    preset = db.scalar(
        select(FormattingPreset).where(
            FormattingPreset.id == preset_id,
            FormattingPreset.status == "published",
            FormattingPreset.is_builtin.is_(True) | (FormattingPreset.created_by == owner_id),
        )
    )
    if preset is None:
        raise HTTPException(status_code=404, detail="FormattingPreset not found")
    return preset


@router.get("/{preset_id}", response_model=PresetDetailView)
def get_preset_detail(preset_id: int, owner_id: CurrentUserId, db: Database) -> PresetDetailView:
    with db.begin():
        return preset_detail_view(visible_preset(db, owner_id, preset_id))


@router.post("/{preset_id}/preview", response_model=PresetPreviewView)
def preview_preset_document_type(
    preset_id: int, request: PresetPreviewRequest, owner_id: CurrentUserId, db: Database
) -> PresetPreviewView:
    """Render one document type's template skeleton; nothing is saved."""
    with db.begin():
        preset = visible_preset(db, owner_id, preset_id)
        if request.document_type_key not in preset_type_keys(preset.document_types):
            raise HTTPException(
                status_code=422,
                detail="The selected FormattingPreset does not support the requested document type",
            )
        try:
            source, generation = generate_preset_source(
                preset,
                request.document_type_key,
                request.org_constants,
                "preview.docx",
                composition=request.composition,
            )
        except TemplatePublishError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        plan = build_plan(
            request.document_type_key,
            request.org_constants,
            core=preset.core,
            advanced=preset.advanced,
            document_types=preset.document_types,
            composition=request.composition,
        )
    try:
        html = DocxPreviewRenderer().render(source, generation)
    except DocxPreviewError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return PresetPreviewView(
        document_type_key=request.document_type_key, html=html, fields=field_views(plan)
    )


def _issue_error(exc: PresetRequestError) -> HTTPException:
    return HTTPException(
        status_code=exc.status_code,
        detail={"message": str(exc), "issues": [issue.model_dump() for issue in exc.issues]},
    )


@router.post("/import", response_model=PresetImportView)
def import_preset_docx(
    content: Annotated[bytes, Body(media_type=DOCX_MEDIA_TYPE)],
    owner_id: CurrentUserId,
    x_filename: Annotated[str | None, Header(alias="X-Filename")] = None,
) -> PresetImportView:
    """Read a sample DOCX into reviewable preset values (UC-A01 steps 1-4); nothing is saved."""
    filename = unquote(x_filename or "preset.docx")
    if "\x00" in filename or not filename.lower().endswith(".docx"):
        raise HTTPException(status_code=422, detail="Upload a .docx file")
    if len(content) > MAX_SAMPLE_BYTES:
        raise HTTPException(status_code=413, detail="The DOCX file must be 25 MB or smaller")
    try:
        return analyze_preset_docx(content, filename)
    except PresetImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("", response_model=PresetDetailView, status_code=status.HTTP_201_CREATED)
def save_reviewed_preset(
    request: CreatePresetRequest, owner_id: CurrentUserId, db: Database
) -> PresetDetailView:
    """Save the reviewed preset to the creator's library (UC-A01 steps 5-6)."""
    with db.begin():
        base = (
            visible_preset(db, owner_id, request.base_preset_id)
            if request.base_preset_id is not None
            else None
        )
        try:
            preset = create_preset(db, owner_id, request, base)
        except PresetRequestError as exc:
            raise _issue_error(exc) from exc
        return preset_detail_view(preset)


@router.post("/draft-preview", response_model=PresetPreviewView)
def preview_unsaved_preset(
    request: DraftPreviewRequest, owner_id: CurrentUserId, db: Database
) -> PresetPreviewView:
    """Test-render one document type with the values under review; nothing is saved."""
    with db.begin():
        base = (
            visible_preset(db, owner_id, request.base_preset_id)
            if request.base_preset_id is not None
            else None
        )
        blocks = merge_blocks(base, request.core, request.advanced)
    issues = validate_blocks(blocks.core, blocks.advanced)
    if issues:
        raise _issue_error(PresetRequestError(issues))
    if request.document_type_key not in preset_type_keys(blocks.document_types):
        raise HTTPException(
            status_code=422, detail="The preset does not support the requested document type"
        )
    transient = FormattingPreset(
        core=blocks.core, advanced=blocks.advanced, document_types=blocks.document_types
    )
    try:
        source, generation = generate_preset_source(
            transient,
            request.document_type_key,
            request.org_constants,
            "preview.docx",
            composition=request.composition,
        )
        plan = build_plan(
            request.document_type_key,
            request.org_constants,
            core=blocks.core,
            advanced=blocks.advanced,
            document_types=blocks.document_types,
            composition=request.composition,
        )
        html = DocxPreviewRenderer().render(source, generation)
    except (TemplatePublishError, DocxPreviewError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return PresetPreviewView(
        document_type_key=request.document_type_key, html=html, fields=field_views(plan)
    )
