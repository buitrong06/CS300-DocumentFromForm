from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, cast
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.templates import TemplateFieldType, TemplateSourceType
from app.contracts.validation import GateDecision, ValidationFinding
from app.core.models import (
    DocumentDraft,
    DocumentTemplate,
    FileArtifact,
    FormattingPreset,
    TemplateField,
    User,
)
from app.modules.templates.bindings import BindingError, validate_accepted_bindings
from app.modules.templates.preset_renderer import render_plan
from app.modules.templates.preset_skeletons import PresetPlanError, build_plan, preset_type_keys
from app.modules.templates.schemas import (
    CandidateStatus,
    DetectionMethod,
    FieldCandidate,
    FieldRules,
    FieldType,
    FillRequest,
    FormGeneration,
    GenerationPatch,
    Instruction,
    SourceLocation,
)
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.services.docx_filler import DocxFiller, DocxFillError
from app.modules.templates.store import FormGenerationStore, RevisionConflict
from app.shared.storage import ObjectStore, coerce_object_store


class TemplateFieldView(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    field_key: str
    label: str
    field_type: str
    is_required: bool
    instructions: str | None
    display_order: int
    bindings: list[dict[str, Any]]
    choice_options: list[dict[str, Any]]
    automatic_rules: list[dict[str, Any]]
    semantic_criteria: list[dict[str, Any]]


class TemplateDraftView(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    slug: str
    name: str
    version: int
    status: Literal["draft", "published", "archived"]
    source_type: str
    preset_id: int | None
    document_type_key: str | None
    source_artifact_id: int | None
    org_constants: dict[str, Any]
    is_one_off: bool = False
    published_at: datetime | None
    review: FormGeneration | None
    fields: list[TemplateFieldView]


class TemplateSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int
    name: str
    version: int
    status: Literal["draft", "published", "archived"]
    source_type: str
    created_at: datetime
    published_at: datetime | None


class ContentCheckView(BaseModel):
    """UC-A05 test-mode result; sample values are never persisted."""

    model_config = ConfigDict(extra="forbid")

    checked_field_keys: list[str]
    findings: list[ValidationFinding]
    gate: GateDecision


def list_templates(db: Session, owner_id: int) -> list[TemplateSummary]:
    templates = db.scalars(
        select(DocumentTemplate)
        .where(
            DocumentTemplate.owner_id == owner_id,
            DocumentTemplate.is_one_off.is_(False),
        )
        .order_by(DocumentTemplate.created_at.desc(), DocumentTemplate.id.desc())
    )
    return [
        TemplateSummary(
            id=template.id,
            name=template.name,
            version=template.version,
            status=cast(Literal["draft", "published", "archived"], template.status),
            source_type=template.source_type,
            created_at=template.created_at,
            published_at=template.published_at,
        )
        for template in templates
    ]


class CreatePresetTemplateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preset_id: int = Field(gt=0)
    document_type_key: str = Field(min_length=1, max_length=255)
    name: str = Field(min_length=1, max_length=255)
    org_constants: dict[str, str] = Field(default_factory=dict)


class TemplatePublishError(ValueError):
    pass


def active_owner_id(db: Session, firebase_uid: str) -> int | None:
    return db.scalar(select(User.id).where(User.firebase_uid == firebase_uid, User.is_active))


def owned_template(
    db: Session, owner_id: int, template_id: int, *, for_update: bool = False
) -> tuple[DocumentTemplate, FileArtifact] | None:
    query = (
        select(DocumentTemplate, FileArtifact)
        .join(FileArtifact, DocumentTemplate.source_artifact_id == FileArtifact.id)
        .where(DocumentTemplate.id == template_id, DocumentTemplate.owner_id == owner_id)
    )
    if for_update:
        query = query.with_for_update(of=DocumentTemplate)
    return db.execute(query).one_or_none()


def fields_for_template(db: Session, template_id: int) -> list[TemplateField]:
    return list(
        db.scalars(
            select(TemplateField)
            .where(TemplateField.template_id == template_id)
            .order_by(TemplateField.display_order, TemplateField.id)
        )
    )


def template_field_view(field: TemplateField) -> TemplateFieldView:
    return TemplateFieldView(
        id=field.id,
        field_key=field.field_key,
        label=field.label,
        field_type=field.field_type,
        is_required=field.is_required,
        instructions=field.instructions,
        display_order=field.display_order,
        bindings=list(field.bindings),
        choice_options=list(field.choice_options),
        automatic_rules=list(field.automatic_rules),
        semantic_criteria=list(field.semantic_criteria),
    )


def generation_from_template(
    template: DocumentTemplate, artifact: FileArtifact
) -> FormGeneration | None:
    if template.extraction_state is None:
        return None
    return FormGeneration.model_validate(
        {
            **template.extraction_state,
            "id": template.slug,
            "filename": artifact.original_filename,
            "sha256": artifact.sha256,
            "created_at": template.created_at,
        }
    )


def template_view(
    db: Session, template: DocumentTemplate, artifact: FileArtifact
) -> TemplateDraftView:
    return TemplateDraftView(
        id=template.id,
        slug=template.slug,
        name=template.name,
        version=template.version,
        status=cast(Literal["draft", "published", "archived"], template.status),
        source_type=template.source_type,
        preset_id=template.preset_id,
        document_type_key=template.document_type_key,
        source_artifact_id=template.source_artifact_id,
        org_constants=dict(template.org_constants),
        is_one_off=template.is_one_off,
        published_at=template.published_at,
        review=generation_from_template(template, artifact),
        fields=[template_field_view(field) for field in fields_for_template(db, template.id)],
    )


def load_source(storage: Path | ObjectStore, artifact: FileArtifact | str) -> bytes:
    storage_key = artifact if isinstance(artifact, str) else artifact.storage_key
    try:
        return coerce_object_store(storage).get_bytes(storage_key)
    except FileNotFoundError as exc:
        raise TemplatePublishError("The original template DOCX is unavailable") from exc


def create_uploaded_template(
    db: Session,
    owner_id: int,
    storage: Path | ObjectStore,
    source: bytes,
    filename: str,
    *,
    is_one_off: bool = False,
) -> TemplateDraftView:
    generation = DocxAnalyzer().analyze(source, filename)
    store = FormGenerationStore(db, owner_id, storage)
    store.create(generation, source, is_one_off=is_one_off)
    with db.begin():
        row = owned_template_by_slug(db, owner_id, generation.id)
        if row is None:
            raise RuntimeError("The uploaded template was not persisted")
        template, artifact = row
        return template_view(db, template, artifact)


def owned_template_by_slug(
    db: Session, owner_id: int, slug: str, *, for_update: bool = False
) -> tuple[DocumentTemplate, FileArtifact] | None:
    query = (
        select(DocumentTemplate, FileArtifact)
        .join(FileArtifact, DocumentTemplate.source_artifact_id == FileArtifact.id)
        .where(
            DocumentTemplate.owner_id == owner_id,
            DocumentTemplate.slug == slug,
            DocumentTemplate.version == 1,
        )
    )
    if for_update:
        query = query.with_for_update(of=DocumentTemplate)
    return db.execute(query).one_or_none()


def save_field_review(
    db: Session,
    owner_id: int,
    storage: Path | ObjectStore,
    template_id: int,
    patch: GenerationPatch,
) -> TemplateDraftView | None:
    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            return None
        template, _ = row
        if template.status != "draft":
            raise TemplatePublishError("Published Templates cannot be reconfigured in place")
        slug = template.slug
    try:
        generation = FormGenerationStore(db, owner_id, storage).update(slug, patch)
    except RevisionConflict:
        raise
    if generation is None:
        return None
    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            return None
        template, artifact = row
        return template_view(db, template, artifact)


def test_fill(
    db: Session,
    owner_id: int,
    storage: Path | ObjectStore,
    template_id: int,
) -> tuple[FormGeneration, bytes] | None:
    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            return None
        template, artifact = row
        generation = generation_from_template(template, artifact)
        if generation is None:
            raise TemplatePublishError("The Template has no configured field review")
        storage_key = artifact.storage_key
    source = load_source(storage, storage_key)
    return generation, source


def _sample_fill_values(accepted: list[FieldCandidate]) -> dict[str, str]:
    values: dict[str, str] = {}
    for field in accepted:
        if DetectionMethod.CHECKBOX in field.methods:
            values[field.id] = "checked"
        elif field.type is FieldType.DATE:
            values[field.id] = "2026-01-15"
        elif field.type in {FieldType.NUMBER, FieldType.MONEY}:
            values[field.id] = "1000"
        elif field.type is FieldType.CHOICE and field.options:
            values[field.id] = field.options[0].value
        elif field.type is FieldType.LONG_TEXT:
            values[field.id] = (
                '{"type":"doc","content":[{"type":"paragraph",'
                '"content":[{"type":"text","text":"x"}]}]}'
            )
        else:
            values[field.id] = "x"
    return values


def _validate_docx_fillability(
    storage: Path | ObjectStore, storage_key: str, generation: FormGeneration
) -> None:
    source = load_source(storage, storage_key)
    accepted = [
        candidate
        for candidate in generation.candidates
        if candidate.status is CandidateStatus.ACCEPTED
    ]
    try:
        DocxFiller().fill(
            source,
            generation,
            FillRequest(values=_sample_fill_values(accepted)),
            allow_missing_required=True,
        )
    except DocxFillError as exc:
        raise TemplatePublishError(str(exc)) from exc


def _validate_reviewed_fields(
    template: DocumentTemplate, artifact: FileArtifact
) -> FormGeneration:
    generation = generation_from_template(template, artifact)
    if generation is None:
        raise TemplatePublishError("The Template has no reviewed field configuration")
    if generation.status != "ready" or any(
        candidate.status is CandidateStatus.PROPOSED for candidate in generation.candidates
    ):
        raise TemplatePublishError("Review every detected field before publishing the Template")
    accepted = [
        candidate
        for candidate in generation.candidates
        if candidate.status is CandidateStatus.ACCEPTED
    ]
    if not accepted:
        raise TemplatePublishError("A published Template requires at least one accepted Field")
    if len({candidate.id for candidate in accepted}) != len(accepted):
        raise TemplatePublishError("Accepted Field identifiers must be unique")
    try:
        validate_accepted_bindings(generation.blocks, accepted)
    except BindingError as exc:
        raise TemplatePublishError(str(exc)) from exc
    return generation


def publish_template(
    db: Session,
    owner_id: int,
    template_id: int,
    *,
    storage: Path | ObjectStore | None = None,
) -> TemplateDraftView | None:
    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            return None
        template, artifact = row
        if template.is_one_off:
            raise TemplatePublishError(
                "One-off personal documents cannot be published to the template library"
            )
        if template.status == "published":
            return template_view(db, template, artifact)
        generation = _validate_reviewed_fields(template, artifact)
        storage_key = artifact.storage_key
    if storage is not None:
        _validate_docx_fillability(storage, storage_key, generation)
    with db.begin():
        row = owned_template(db, owner_id, template_id, for_update=True)
        if row is None:
            return None
        template, artifact = row
        if template.is_one_off:
            raise TemplatePublishError(
                "One-off personal documents cannot be published to the template library"
            )
        if template.status == "published":
            return template_view(db, template, artifact)
        _validate_reviewed_fields(template, artifact)
        template.status = "published"
        template.published_at = datetime.now(UTC)
        return template_view(db, template, artifact)


def finalize_one_off_personal_draft(
    db: Session,
    owner_id: int,
    template_id: int,
    title: str,
    *,
    storage: Path | ObjectStore | None = None,
) -> int | None:
    trimmed_title = title.strip()
    if not trimmed_title:
        raise TemplatePublishError("Personal document title must not be empty")
    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            return None
        template, artifact = row
        if not template.is_one_off:
            raise TemplatePublishError(
                "Only one-off personal documents can create a one-off personal Draft"
            )
        existing_draft_id = db.scalar(
            select(DocumentDraft.id)
            .where(DocumentDraft.template_id == template.id)
            .limit(1)
        )
        if existing_draft_id is not None:
            raise TemplatePublishError(
                "A Draft has already been created for this one-off personal document"
            )
        generation = _validate_reviewed_fields(template, artifact)
        storage_key = artifact.storage_key
    if storage is not None:
        _validate_docx_fillability(storage, storage_key, generation)
    with db.begin():
        row = owned_template(db, owner_id, template_id, for_update=True)
        if row is None:
            return None
        template, artifact = row
        if not template.is_one_off:
            raise TemplatePublishError(
                "Only one-off personal documents can create a one-off personal Draft"
            )
        existing_draft_id = db.scalar(
            select(DocumentDraft.id)
            .where(DocumentDraft.template_id == template.id)
            .limit(1)
        )
        if existing_draft_id is not None:
            raise TemplatePublishError(
                "A Draft has already been created for this one-off personal document"
            )
        _validate_reviewed_fields(template, artifact)
        template.status = "published"
        template.published_at = datetime.now(UTC)
        draft = DocumentDraft(
            template_id=template.id,
            owner_id=owner_id,
            title=trimmed_title,
            is_personal=True,
            field_values={},
            version=1,
        )
        db.add(draft)
        db.flush()
        return draft.id


def create_preset_template(
    db: Session,
    owner_id: int,
    storage: Path | ObjectStore,
    request: CreatePresetTemplateRequest,
) -> TemplateDraftView:
    with db.begin():
        preset = db.scalar(
            select(FormattingPreset).where(
                FormattingPreset.id == request.preset_id,
                FormattingPreset.status == "published",
                (FormattingPreset.is_builtin.is_(True) | (FormattingPreset.created_by == owner_id)),
            )
        )
        if preset is None:
            raise TemplatePublishError("The selected FormattingPreset is unavailable")
        if request.document_type_key not in preset_document_type_keys(preset.document_types):
            raise TemplatePublishError(
                "The selected FormattingPreset does not support the requested document type"
            )
        source, generation = generate_preset_source(
            preset, request.document_type_key, request.org_constants, f"{request.name}.docx"
        )
        preset_id = preset.id
    store = FormGenerationStore(db, owner_id, storage)
    store.create_template(
        generation,
        source,
        source_type=TemplateSourceType.PRESET,
        preset_id=preset_id,
        document_type_key=request.document_type_key,
        name=request.name,
        org_constants=cast(dict[str, object], request.org_constants),
    )
    with db.begin():
        row = owned_template_by_slug(db, owner_id, generation.id)
        if row is None:
            raise RuntimeError("The generated template was not persisted")
        template, artifact = row
        return template_view(db, template, artifact)


def generate_preset_source(
    preset: FormattingPreset,
    document_type_key: str,
    org_constants: dict[str, str],
    filename: str,
) -> tuple[bytes, FormGeneration]:
    """Build the DOCX skeleton for one preset document type and its typed Field review."""
    source = build_supported_preset_docx(
        document_type_key,
        org_constants,
        core=preset.core,
        advanced=preset.advanced,
        document_types=preset.document_types,
    )
    generation = apply_preset_field_defaults(
        DocxAnalyzer().analyze(source, filename),
        document_type_key,
        org_constants=org_constants,
        advanced=preset.advanced,
        document_types=preset.document_types,
    )
    return source, generation


def build_supported_preset_docx(
    document_type_key: str,
    org_constants: dict[str, str],
    *,
    core: dict[str, Any] | None = None,
    advanced: dict[str, Any] | None = None,
    document_types: dict[str, Any] | None = None,
) -> bytes:
    try:
        plan = build_plan(
            document_type_key,
            org_constants,
            core=core,
            advanced=advanced,
            document_types=document_types,
        )
    except PresetPlanError as exc:
        raise TemplatePublishError(str(exc)) from exc
    return render_plan(plan, core or {}, advanced or {})


def _as_mapping(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def apply_preset_field_defaults(
    generation: FormGeneration,
    document_type_key: str,
    *,
    org_constants: dict[str, str] | None = None,
    advanced: dict[str, Any] | None = None,
    document_types: dict[str, Any] | None = None,
) -> FormGeneration:
    """Give the preset's slots stable keys, labels, types, and deterministic rules."""
    specs = build_plan(
        document_type_key,
        org_constants,
        advanced=advanced,
        document_types=document_types,
    ).field_map()
    for candidate in generation.candidates:
        spec = specs.get(candidate.label.casefold())
        if spec is None:
            continue
        candidate.id = candidate.label.casefold()
        candidate.label = spec.label
        candidate.type = spec.type
        candidate.rules.required = spec.required
        candidate.rules.min_length = spec.min_length
        candidate.rules.currency = spec.currency
        candidate.rules.format = spec.format
        if spec.instruction:
            candidate.instructions = [Instruction(text=spec.instruction)]
    return generation


def preset_document_type_keys(document_types: dict[str, Any]) -> set[str]:
    return set(preset_type_keys(document_types))


def candidate_from_field(field: TemplateField) -> FieldCandidate:
    rules_data: dict[str, Any] = {"required": field.is_required}
    for rule in field.automatic_rules:
        rule_type = rule.get("rule_type")
        if isinstance(rule_type, str) and rule_type in FieldRules.model_fields:
            rules_data[rule_type] = rule.get("value")
    field_type = (
        FieldType.MONEY
        if field.field_type == TemplateFieldType.AMOUNT_OF_MONEY
        else FieldType(field.field_type)
    )
    return FieldCandidate(
        id=field.field_key,
        label=field.label,
        type=field_type,
        status=CandidateStatus.ACCEPTED,
        occurrences=[SourceLocation.model_validate(binding) for binding in field.bindings],
        methods=[DetectionMethod.MANUAL],
        confidence=1,
        instructions=[
            Instruction(text=line)
            for line in (field.instructions or "").splitlines()
            if line.strip()
        ],
        options=list(field.choice_options),
        rules=FieldRules.model_validate(rules_data),
    )


def generation_for_published_template(
    db: Session, template: DocumentTemplate, artifact: FileArtifact
) -> FormGeneration:
    fields = fields_for_template(db, template.id)
    return FormGeneration(
        id=template.slug,
        filename=artifact.original_filename,
        sha256=artifact.sha256,
        status="ready",
        revision=1,
        candidates=[candidate_from_field(field) for field in fields],
    )


def template_source_type(template: DocumentTemplate) -> TemplateSourceType:
    return TemplateSourceType(template.source_type)


def generated_storage_key() -> str:
    return f"template-sources/{uuid4()}.docx"
