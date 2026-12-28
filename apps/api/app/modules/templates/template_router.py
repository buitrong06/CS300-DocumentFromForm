from __future__ import annotations

from typing import Annotated, cast
from urllib.parse import quote, unquote

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db import get_db
from app.modules.auth.dependencies import CurrentUserId
from app.modules.demo.guard import require_mock_mode
from app.modules.demo.task_mock_data import templates_payload
from app.modules.drafts.schemas import CreateDraftRequest, DraftEditorView
from app.modules.drafts.service import get_editor_view
from app.modules.templates.bindings import BindingError
from app.modules.templates.checklist import (
    ApproveChecklistRequest,
    ChecklistStateError,
    ChecklistValidationError,
    TemplateChecklistView,
    get_template_checklist,
    propose_template_checklist,
    save_template_checklist,
)
from app.modules.templates.lifecycle import (
    ContentCheckView,
    CreatePresetTemplateRequest,
    RenameTemplateRequest,
    TemplateDraftView,
    TemplatePublishError,
    TemplateSummary,
    UpdatePresetCompositionRequest,
    archive_template,
    create_preset_template,
    create_uploaded_template,
    fields_for_template,
    finalize_one_off_personal_draft,
    list_templates,
    owned_template,
    publish_template,
    rename_template,
    save_field_review,
    template_view,
    test_fill,
    update_preset_composition,
)
from app.modules.templates.mode_b_compliance import (
    ModeBComplianceError,
    SetCompliancePresetRequest,
    attach_compliance,
    ensure_published_preset,
    normalize_uploaded_page_font,
    set_uploaded_compliance_preset,
)
from app.modules.templates.router import filler, preview_renderer
from app.modules.templates.schemas import FillRequest, GenerationPatch
from app.modules.templates.services.docx_analyzer import DocxAnalysisError
from app.modules.templates.services.docx_filler import DocxFillError
from app.modules.templates.services.docx_preview import DocxPreviewError
from app.modules.templates.store import DOCX_MEDIA_TYPE, RevisionConflict
from app.modules.validation.service import check_values
from app.shared.storage import get_object_store

router = APIRouter(prefix="/api/templates", tags=["templates"])


Database = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings)]


def _with_compliance(db: Session, settings: Settings, view: TemplateDraftView) -> TemplateDraftView:
    return cast(TemplateDraftView, attach_compliance(db, get_object_store(settings), view))


@router.post(
    "/uploaded-docx",
    response_model=TemplateDraftView,
    status_code=status.HTTP_201_CREATED,
)
def create_uploaded_docx_template(
    content: Annotated[bytes, Body(media_type=DOCX_MEDIA_TYPE)],
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
    x_filename: Annotated[str | None, Header(alias="X-Filename")] = None,
    one_off: bool = False,
    preset_id: Annotated[int | None, Query(gt=0)] = None,
) -> TemplateDraftView:
    filename = unquote(x_filename or "template.docx")
    if "\x00" in filename or not filename.lower().endswith(".docx"):
        raise HTTPException(status_code=422, detail="Upload a .docx file")
    if len(content) > 25 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="The DOCX file must be 25 MB or smaller")
    try:
        if preset_id is not None:
            ensure_published_preset(db, owner_id, preset_id)
        created = create_uploaded_template(
            db,
            owner_id,
            get_object_store(settings),
            content,
            filename,
            is_one_off=one_off,
            preset_id=preset_id,
        )
    except DocxAnalysisError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except ModeBComplianceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    return _with_compliance(db, settings, created)


@router.post("/from-preset", response_model=TemplateDraftView, status_code=status.HTTP_201_CREATED)
def create_preset_template_draft(
    request: CreatePresetTemplateRequest,
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
) -> TemplateDraftView:
    try:
        created = create_preset_template(db, owner_id, get_object_store(settings), request)
    except TemplatePublishError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return _with_compliance(db, settings, created)


@router.get("", response_model=list[TemplateSummary])
def list_template_library(owner_id: CurrentUserId, db: Database) -> list[TemplateSummary]:
    with db.begin():
        return list_templates(db, owner_id)


@router.get("/mock", response_model=list[TemplateSummary])
def get_mock_templates(_: Annotated[None, Depends(require_mock_mode)]) -> list[TemplateSummary]:
    """Static template library for local Create Task demos (404 outside development)."""
    return templates_payload()


@router.patch("/{template_id}", response_model=TemplateSummary)
def rename_template_route(
    template_id: int,
    request: RenameTemplateRequest,
    owner_id: CurrentUserId,
    db: Database,
) -> TemplateSummary:
    """Rename a Template from its Library card settings menu."""
    try:
        renamed = rename_template(db, owner_id, template_id, request.name)
    except TemplatePublishError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if renamed is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return renamed


@router.delete("/{template_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_template_route(template_id: int, owner_id: CurrentUserId, db: Database) -> Response:
    """Remove a Template from the Library (archived, not hard-deleted)."""
    deleted = archive_template(db, owner_id, template_id)
    if deleted is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{template_id}", response_model=TemplateDraftView)
def get_template(
    template_id: int, owner_id: CurrentUserId, db: Database, settings: AppSettings
) -> TemplateDraftView:
    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Template not found")
        template, artifact = row
        view = template_view(db, template, artifact)
    return _with_compliance(db, settings, view)


@router.put("/{template_id}/preset-composition", response_model=TemplateDraftView)
def put_preset_composition(
    template_id: int,
    request: UpdatePresetCompositionRequest,
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
) -> TemplateDraftView:
    try:
        saved = update_preset_composition(
            db, owner_id, get_object_store(settings), template_id, request
        )
    except TemplatePublishError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if saved is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return _with_compliance(db, settings, saved)


@router.get("/{template_id}/source-docx")
def download_template_source_docx(
    template_id: int, owner_id: CurrentUserId, db: Database, settings: AppSettings
) -> Response:
    """Download the blank frame .docx so it can be edited in Word."""
    store = get_object_store(settings)
    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Template not found")
        _, artifact = row
        storage_key = artifact.storage_key
        filename = quote(artifact.original_filename or "khung.docx", safe="")
    try:
        source = store.get_bytes(storage_key)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Template source document not found") from exc
    return Response(
        content=source,
        media_type=DOCX_MEDIA_TYPE,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{filename}"},
    )


@router.get("/{template_id}/source-preview", response_class=Response)
def get_template_source_preview(
    template_id: int, owner_id: CurrentUserId, db: Database, settings: AppSettings
) -> Response:
    store = get_object_store(settings)
    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Template not found")
        template, artifact = row
        view = template_view(db, template, artifact)
        if view.review is None:
            raise HTTPException(status_code=422, detail="Template has no field review")
        storage_key = artifact.storage_key
    try:
        source = store.get_bytes(storage_key)
        html = preview_renderer.render(source, view.review)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Template source document not found") from exc
    except DocxPreviewError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return Response(content=html, media_type="text/html; charset=utf-8")


@router.put("/{template_id}/field-review", response_model=TemplateDraftView)
def update_template_field_review(
    template_id: int,
    patch: GenerationPatch,
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
) -> TemplateDraftView:
    try:
        saved = save_field_review(db, owner_id, get_object_store(settings), template_id, patch)
    except BindingError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RevisionConflict as exc:
        raise HTTPException(
            status_code=409, detail="This Template changed elsewhere. Reload before saving."
        ) from exc
    except TemplatePublishError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if saved is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return _with_compliance(db, settings, saved)


@router.get("/{template_id}/checklist", response_model=TemplateChecklistView)
def get_checklist_route(
    template_id: int, owner_id: CurrentUserId, db: Database
) -> TemplateChecklistView:
    view = get_template_checklist(db, owner_id, template_id)
    if view is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return view


@router.post("/{template_id}/checklist/propose", response_model=TemplateChecklistView)
def propose_checklist_route(
    template_id: int, owner_id: CurrentUserId, db: Database
) -> TemplateChecklistView:
    try:
        proposed = propose_template_checklist(db, owner_id, template_id)
    except ChecklistStateError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    if proposed is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return proposed


@router.put("/{template_id}/checklist", response_model=TemplateChecklistView)
def save_checklist_route(
    template_id: int,
    request: ApproveChecklistRequest,
    owner_id: CurrentUserId,
    db: Database,
) -> TemplateChecklistView:
    try:
        saved = save_template_checklist(db, owner_id, template_id, request)
    except ChecklistStateError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    except ChecklistValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "message": str(exc),
                "issues": [issue.model_dump(mode="json") for issue in exc.issues],
            },
        ) from exc
    if saved is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return saved


@router.put("/{template_id}/compliance-preset", response_model=TemplateDraftView)
def put_compliance_preset(
    template_id: int,
    request: SetCompliancePresetRequest,
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
) -> TemplateDraftView:
    try:
        saved = set_uploaded_compliance_preset(db, owner_id, template_id, request.preset_id)
    except ModeBComplianceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    if saved is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return _with_compliance(db, settings, saved)


@router.post("/{template_id}/normalize-page-font", response_model=TemplateDraftView)
def post_normalize_page_font(
    template_id: int, owner_id: CurrentUserId, db: Database, settings: AppSettings
) -> TemplateDraftView:
    try:
        saved = normalize_uploaded_page_font(
            db, owner_id, get_object_store(settings), template_id
        )
    except ModeBComplianceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    if saved is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return _with_compliance(db, settings, saved)


@router.post("/{template_id}/test-fill")
def test_fill_template(
    template_id: int,
    request: FillRequest,
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
) -> Response:
    try:
        result = test_fill(db, owner_id, get_object_store(settings), template_id)
        if result is None:
            raise HTTPException(status_code=404, detail="Template not found")
        generation, source = result
        output = filler.fill(source, generation, request)
    except TemplatePublishError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except DocxFillError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    filename = quote(filler.output_filename(generation.filename), safe="")
    return Response(
        content=output,
        media_type=DOCX_MEDIA_TYPE,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{filename}"},
    )


@router.post("/{template_id}/test-check", response_model=ContentCheckView)
def test_check_template(
    template_id: int, request: FillRequest, owner_id: CurrentUserId, db: Database
) -> ContentCheckView:
    with db.begin():
        if owned_template(db, owner_id, template_id) is None:
            raise HTTPException(status_code=404, detail="Template not found")
        fields = fields_for_template(db, template_id)
        unknown = sorted(set(request.values) - {field.field_key for field in fields})
        if unknown:
            raise HTTPException(status_code=422, detail=f"Unknown Field keys: {', '.join(unknown)}")
        findings, gate = check_values(dict(request.values), fields)
        return ContentCheckView(
            checked_field_keys=[field.field_key for field in fields],
            findings=findings,
            gate=gate,
        )


@router.post("/{template_id}/publish", response_model=TemplateDraftView)
def publish_template_draft(
    template_id: int, owner_id: CurrentUserId, db: Database, settings: AppSettings
) -> TemplateDraftView:
    try:
        published = publish_template(
            db, owner_id, template_id, storage=get_object_store(settings)
        )
    except TemplatePublishError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if published is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return _with_compliance(db, settings, published)


@router.post(
    "/{template_id}/one-off-draft",
    response_model=DraftEditorView,
    status_code=status.HTTP_201_CREATED,
)
def create_one_off_personal_draft(
    template_id: int,
    request: CreateDraftRequest,
    owner_id: CurrentUserId,
    db: Database,
    settings: AppSettings,
) -> DraftEditorView:
    try:
        draft_id = finalize_one_off_personal_draft(
            db, owner_id, template_id, request.title, storage=get_object_store(settings)
        )
    except TemplatePublishError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if draft_id is None:
        raise HTTPException(status_code=404, detail="Template not found")
    view = get_editor_view(db, owner_id, draft_id)
    if view is None:
        raise RuntimeError("Created Draft could not be loaded")
    return view
