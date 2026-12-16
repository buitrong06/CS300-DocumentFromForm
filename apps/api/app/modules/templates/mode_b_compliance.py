"""Mode B compliance: compare an uploaded DOCX with one FormattingPreset, and
optionally normalize page setup plus the document default font.

The check is read-only and reuses ``analyze_preset_docx``. Normalization writes
only ``w:sectPr`` (A4, orientation, four margins) and ``w:docDefaults`` (font
family and body size). It never restyles paragraphs, runs, tables, markers, or
comments, and it never overwrites the previous storage object.
"""

from __future__ import annotations

import copy
import hashlib
import zipfile
from collections.abc import Mapping
from io import BytesIO
from pathlib import Path
from typing import Annotated, Any, cast
from uuid import uuid4

from docx import Document
from docx.document import Document as WordDocument
from docx.enum.section import WD_ORIENT
from docx.opc.exceptions import PackageNotFoundError
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.core.models import FileArtifact, FormattingPreset
from app.modules.presets.importer import PresetImportError, PresetImportView, analyze_preset_docx
from app.modules.templates.store import DOCX_MEDIA_TYPE
from app.shared.storage import ObjectStore, coerce_object_store

UNREADABLE = "không đọc được"
_PRESET_UNAVAILABLE = "The selected FormattingPreset is unavailable"
_DRAFT_UPLOAD_REQUIRED = "Only a draft uploaded DOCX template can change its compliance preset"
_NORMALIZE_REQUIRED = (
    "Only a draft uploaded DOCX template with a FormattingPreset can be normalized"
)
_MARGIN_LABELS = (
    ("top", "Lề trên"),
    ("bottom", "Lề dưới"),
    ("left", "Lề trái"),
    ("right", "Lề phải"),
)
_PAGE_PATH = "core.page.size"
_FONT_PATH = "core.font.family"
_BODY_SIZE_PATH = "core.styles.body.size"


class ModeBComplianceError(Exception):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class ComplianceDeviation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    path: str
    expected: str
    actual: str
    message: str


class ComplianceReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preset_id: int
    preset_name: str
    deviations: list[ComplianceDeviation]


class SetCompliancePresetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preset_id: Annotated[int, Field(gt=0)] | None


def ensure_published_preset(db: Session, owner_id: int, preset_id: int) -> None:
    """Reject a preset the owner cannot attach to a new uploaded draft."""
    with db.begin():
        visible = _preset_is_visible(db, owner_id, preset_id)
    if not visible:
        raise ModeBComplianceError(422, _PRESET_UNAVAILABLE)


def set_uploaded_compliance_preset(
    db: Session,
    owner_id: int,
    template_id: int,
    preset_id: int | None,
) -> Any:
    """Attach, replace, or clear the compliance preset on an uploaded draft."""
    from app.modules.templates.lifecycle import owned_template, template_view

    with db.begin():
        row = owned_template(db, owner_id, template_id, for_update=True)
        if row is None:
            return None
        template, artifact = row
        if template.status != "draft" or template.source_type != "uploaded_docx":
            raise ModeBComplianceError(409, _DRAFT_UPLOAD_REQUIRED)
        if preset_id is not None and not _preset_is_visible(db, owner_id, preset_id):
            raise ModeBComplianceError(422, _PRESET_UNAVAILABLE)
        template.preset_id = preset_id
        return template_view(db, template, artifact)


def normalize_uploaded_page_font(
    db: Session,
    owner_id: int,
    storage: Path | ObjectStore,
    template_id: int,
) -> Any:
    """Write A4 margins and default font into a new artifact and retarget the draft.

    Bytes are stored under a new key. The previous artifact row and object stay
    untouched so the original upload can still be read.
    """
    from app.modules.templates.lifecycle import owned_template, template_view

    with db.begin():
        row = owned_template(db, owner_id, template_id)
        if row is None:
            return None
        template, artifact = row
        if (
            template.status != "draft"
            or template.source_type != "uploaded_docx"
            or template.preset_id is None
        ):
            raise ModeBComplianceError(409, _NORMALIZE_REQUIRED)
        preset = db.get(FormattingPreset, template.preset_id)
        if preset is None:
            raise ModeBComplianceError(409, _NORMALIZE_REQUIRED)
        core = copy.deepcopy(preset.core) if isinstance(preset.core, dict) else {}
        preset_id = int(preset.id)
        filename = artifact.original_filename
        storage_key = artifact.storage_key

    store = coerce_object_store(storage)
    try:
        source = store.get_bytes(storage_key)
    except FileNotFoundError as exc:
        raise ModeBComplianceError(422, "The original template DOCX is unavailable") from exc
    try:
        normalized = normalize_docx_page_and_font(source, core)
    except (PackageNotFoundError, ValueError, KeyError, zipfile.BadZipFile) as exc:
        raise ModeBComplianceError(422, "The DOCX file could not be normalized") from exc

    new_storage_key = f"template-sources/{uuid4()}.docx"
    store.put_bytes(new_storage_key, normalized, content_type=DOCX_MEDIA_TYPE)
    digest = hashlib.sha256(normalized).hexdigest()
    view: Any = None
    try:
        with db.begin():
            locked = owned_template(db, owner_id, template_id, for_update=True)
            if locked is None:
                view = None
            else:
                current, _previous = locked
                if (
                    current.status != "draft"
                    or current.source_type != "uploaded_docx"
                    or current.preset_id != preset_id
                ):
                    raise ModeBComplianceError(409, _NORMALIZE_REQUIRED)
                new_artifact = FileArtifact(
                    storage_key=new_storage_key,
                    original_filename=filename,
                    mime_type=DOCX_MEDIA_TYPE,
                    byte_size=len(normalized),
                    sha256=digest,
                    uploaded_by=owner_id,
                )
                db.add(new_artifact)
                db.flush()
                # Point the template at the new artifact. Leave the old row and object.
                current.source_artifact_id = new_artifact.id
                view = template_view(db, current, new_artifact)
    except Exception as exc:
        commit_unknown = isinstance(exc, DBAPIError) and exc.connection_invalidated
        if not commit_unknown:
            _delete_quiet(store, new_storage_key)
        raise
    if view is None:
        _delete_quiet(store, new_storage_key)
        return None
    return view


def attach_compliance(db: Session, storage: Path | ObjectStore, view: Any) -> Any:
    """Add a fresh compliance report to an uploaded template view that has a preset.

    Other template views are returned unchanged. Call this outside the transaction
    that built the view so the DOCX is not parsed while a row lock is held.
    """
    if (
        getattr(view, "source_type", None) != "uploaded_docx"
        or getattr(view, "preset_id", None) is None
        or getattr(view, "source_artifact_id", None) is None
    ):
        return view
    preset_id = int(view.preset_id)
    artifact_id = int(view.source_artifact_id)
    with db.begin():
        preset = db.get(FormattingPreset, preset_id)
        artifact = db.get(FileArtifact, artifact_id)
        if preset is None or artifact is None:
            return view.model_copy(update={"compliance": None})
        core = copy.deepcopy(preset.core) if isinstance(preset.core, dict) else {}
        preset_name = str(preset.name)
        storage_key = artifact.storage_key
        filename = artifact.original_filename
    try:
        source: bytes | None = coerce_object_store(storage).get_bytes(storage_key)
    except FileNotFoundError:
        source = None
    report = build_compliance_report(source, filename, preset_id, preset_name, core)
    return view.model_copy(update={"compliance": report})


def build_compliance_report(
    source: bytes | None,
    filename: str,
    preset_id: int,
    preset_name: str,
    core: Mapping[str, Any],
) -> ComplianceReport:
    if source is None:
        return _unreadable_report(preset_id, preset_name, core)
    try:
        analyzed = analyze_preset_docx(source, filename or "template.docx")
    except PresetImportError:
        return _unreadable_report(preset_id, preset_name, core)
    return _compare(analyzed, preset_id, preset_name, core)


_COMMENT_PARTS = (
    "word/comments.xml",
    "word/commentsExtended.xml",
    "word/commentsIds.xml",
    "word/commentsExtensible.xml",
    "word/people.xml",
)


def normalize_docx_page_and_font(source: bytes, core: Mapping[str, Any]) -> bytes:
    """Apply A4 section geometry and document-default font/size. Nothing else."""
    document = Document(BytesIO(source))
    _apply_sections(document, _mapping(core.get("page")))
    _apply_doc_defaults(document, core)
    buffer = BytesIO()
    document.save(buffer)
    # python-docx rewrites known parts on save, including the XML declaration
    # of comments.xml. Put the original comment parts back so they stay byte-identical.
    return _restore_comment_parts(source, buffer.getvalue())


def _restore_comment_parts(original: bytes, updated: bytes) -> bytes:
    with zipfile.ZipFile(BytesIO(original)) as source_zip:
        preserved = {
            name: source_zip.read(name)
            for name in source_zip.namelist()
            if name in _COMMENT_PARTS or name.startswith("word/comments")
        }
    if not preserved:
        return updated
    output = BytesIO()
    with zipfile.ZipFile(BytesIO(updated)) as updated_zip, zipfile.ZipFile(output, "w") as restored:
        present = set(updated_zip.namelist())
        for info in updated_zip.infolist():
            payload = preserved.get(info.filename, updated_zip.read(info.filename))
            restored.writestr(info, payload)
        for name, payload in preserved.items():
            if name not in present:
                restored.writestr(name, payload)
    return output.getvalue()


def _preset_is_visible(db: Session, owner_id: int, preset_id: int) -> bool:
    preset_row_id = db.scalar(
        select(FormattingPreset.id).where(
            FormattingPreset.id == preset_id,
            FormattingPreset.status == "published",
            FormattingPreset.is_builtin.is_(True) | (FormattingPreset.created_by == owner_id),
        )
    )
    return preset_row_id is not None


def _delete_quiet(store: ObjectStore, storage_key: str) -> None:
    try:
        store.delete(storage_key)
    except Exception:
        return


def _apply_sections(document: WordDocument, page: Mapping[str, Any]) -> None:
    orientation = page.get("orientation")
    if orientation not in {"portrait", "landscape"}:
        orientation = "portrait"
    width_mm, height_mm = (297.0, 210.0) if orientation == "landscape" else (210.0, 297.0)
    wanted = WD_ORIENT.LANDSCAPE if orientation == "landscape" else WD_ORIENT.PORTRAIT
    margins = _mapping(page.get("margin"))
    for section in document.sections:
        # Set dimensions after orientation. python-docx swaps width and height
        # when the orientation value changes, so the explicit size is applied last.
        section.page_width = Mm(width_mm)
        section.page_height = Mm(height_mm)
        section.orientation = wanted
        section.page_width = Mm(width_mm)
        section.page_height = Mm(height_mm)
        for key, attribute in (
            ("top", "top_margin"),
            ("bottom", "bottom_margin"),
            ("left", "left_margin"),
            ("right", "right_margin"),
        ):
            value = _number(margins.get(key))
            if value is not None:
                setattr(section, attribute, Mm(value))


def _apply_doc_defaults(document: WordDocument, core: Mapping[str, Any]) -> None:
    family = _text(_mapping(core.get("font")).get("family"))
    body_size = _number(_mapping(_mapping(core.get("styles")).get("body")).get("size"))
    if family is None and (body_size is None or body_size <= 0):
        return
    r_pr = _doc_defaults_r_pr(document.styles.element)
    if family is not None:
        _set_run_fonts(r_pr, family)
    if body_size is not None and body_size > 0:
        _set_half_points(r_pr, str(int(round(body_size * 2))))


def _doc_defaults_r_pr(styles_element: Any) -> Any:
    defaults = styles_element.find(qn("w:docDefaults"))
    if defaults is None:
        defaults = OxmlElement("w:docDefaults")
        styles_element.insert(0, defaults)
    r_pr_default = defaults.find(qn("w:rPrDefault"))
    if r_pr_default is None:
        r_pr_default = OxmlElement("w:rPrDefault")
        defaults.append(r_pr_default)
    r_pr = r_pr_default.find(qn("w:rPr"))
    if r_pr is None:
        r_pr = OxmlElement("w:rPr")
        r_pr_default.append(r_pr)
    return r_pr


def _set_run_fonts(r_pr: Any, family: str) -> None:
    fonts = r_pr.find(qn("w:rFonts"))
    if fonts is None:
        fonts = OxmlElement("w:rFonts")
        r_pr.insert(0, fonts)
    for attribute in list(fonts.attrib):
        if "Theme" in attribute:
            del fonts.attrib[attribute]
    for slot in ("ascii", "hAnsi", "cs", "eastAsia"):
        fonts.set(qn(f"w:{slot}"), family)


def _set_half_points(r_pr: Any, half_points: str) -> None:
    for tag in ("w:sz", "w:szCs"):
        node = r_pr.find(qn(tag))
        if node is None:
            node = OxmlElement(tag)
            r_pr.append(node)
        node.set(qn("w:val"), half_points)


def _compare(
    analyzed: PresetImportView,
    preset_id: int,
    preset_name: str,
    core: Mapping[str, Any],
) -> ComplianceReport:
    deviations: list[ComplianceDeviation] = []
    page = _mapping(core.get("page"))
    analyzed_page = _mapping(analyzed.core.get("page"))
    expected_size = _text(page.get("size")) or "A4"
    actual_size = _text(analyzed_page.get("size"))
    if actual_size is None:
        deviations.append(
            _deviation(_PAGE_PATH, expected_size, UNREADABLE, "Không đọc được khổ giấy.")
        )
    elif actual_size != expected_size:
        deviations.append(
            _deviation(
                _PAGE_PATH,
                expected_size,
                actual_size,
                f"Khổ giấy là {actual_size}, preset yêu cầu {expected_size}.",
            )
        )

    expected_margins = _mapping(page.get("margin"))
    allowed_margins = _mapping(page.get("margin_allowed"))
    actual_margins = _mapping(analyzed_page.get("margin"))
    for key, label in _MARGIN_LABELS:
        expected = _number(expected_margins.get(key))
        allowed = _bounds(allowed_margins.get(key))
        if expected is None and allowed is None:
            continue
        actual = _number(actual_margins.get(key))
        path = f"core.page.margin.{key}"
        expected_text = (
            _range_text(allowed) if allowed is not None else _format_number(expected or 0)
        )
        if actual is None:
            deviations.append(
                _deviation(path, expected_text, UNREADABLE, f"Không đọc được {label.lower()}.")
            )
            continue
        actual_text = _format_number(actual)
        if allowed is not None:
            low, high = allowed
            if actual < low - 0.6 or actual > high + 0.6:
                deviations.append(
                    _deviation(
                        path,
                        expected_text,
                        actual_text,
                        f"{label} là {actual_text} mm, preset cho phép {expected_text} mm.",
                    )
                )
        elif abs(actual - (expected or 0)) > 0.6:
            deviations.append(
                _deviation(
                    path,
                    expected_text,
                    actual_text,
                    f"{label} là {actual_text} mm, preset yêu cầu {expected_text} mm.",
                )
            )

    expected_family = _text(_mapping(core.get("font")).get("family"))
    if expected_family is not None:
        font_missing = any(
            flag.path == _FONT_PATH and flag.level == "missing" for flag in analyzed.flags
        )
        actual_family = (
            None if font_missing else _text(_mapping(analyzed.core.get("font")).get("family"))
        )
        if actual_family is None:
            deviations.append(
                _deviation(_FONT_PATH, expected_family, UNREADABLE, "Không đọc được phông chữ.")
            )
        elif actual_family.casefold() != expected_family.casefold():
            deviations.append(
                _deviation(
                    _FONT_PATH,
                    expected_family,
                    actual_family,
                    f"Phông chữ là {actual_family}, preset yêu cầu {expected_family}.",
                )
            )

    body_style = _mapping(_mapping(core.get("styles")).get("body"))
    expected_body = _number(body_style.get("size"))
    allowed_body = _bounds(body_style.get("size_allowed"))
    if expected_body is not None or allowed_body is not None:
        actual_body = _number(
            _mapping(_mapping(analyzed.core.get("styles")).get("body")).get("size")
        )
        expected_text = (
            _range_text(allowed_body, points=True)
            if allowed_body is not None
            else _format_points(expected_body or 0)
        )
        if actual_body is None:
            deviations.append(
                _deviation(
                    _BODY_SIZE_PATH,
                    expected_text,
                    UNREADABLE,
                    "Không đọc được cỡ chữ nội dung.",
                )
            )
        elif allowed_body is not None:
            low, high = (_round_half_point(allowed_body[0]), _round_half_point(allowed_body[1]))
            rounded = _round_half_point(actual_body)
            if rounded < low or rounded > high:
                actual_text = _format_points(actual_body)
                deviations.append(
                    _deviation(
                        _BODY_SIZE_PATH,
                        expected_text,
                        actual_text,
                        f"Cỡ chữ nội dung là {actual_text} pt, preset cho phép {expected_text} pt.",
                    )
                )
        elif _round_half_point(actual_body) != _round_half_point(expected_body or 0):
            actual_text = _format_points(actual_body)
            deviations.append(
                _deviation(
                    _BODY_SIZE_PATH,
                    expected_text,
                    actual_text,
                    f"Cỡ chữ nội dung là {actual_text} pt, preset yêu cầu {expected_text} pt.",
                )
            )
    return ComplianceReport(preset_id=preset_id, preset_name=preset_name, deviations=deviations)


def _unreadable_report(
    preset_id: int, preset_name: str, core: Mapping[str, Any]
) -> ComplianceReport:
    page = _mapping(core.get("page"))
    deviations = [
        _deviation(
            _PAGE_PATH,
            _text(page.get("size")) or "A4",
            UNREADABLE,
            "Không đọc được khổ giấy.",
        )
    ]
    for key, label in _MARGIN_LABELS:
        expected = _number(_mapping(page.get("margin")).get(key))
        if expected is None:
            continue
        deviations.append(
            _deviation(
                f"core.page.margin.{key}",
                _format_number(expected),
                UNREADABLE,
                f"Không đọc được {label.lower()}.",
            )
        )
    family = _text(_mapping(core.get("font")).get("family"))
    if family is not None:
        deviations.append(
            _deviation(_FONT_PATH, family, UNREADABLE, "Không đọc được phông chữ.")
        )
    body = _number(_mapping(_mapping(core.get("styles")).get("body")).get("size"))
    if body is not None:
        deviations.append(
            _deviation(
                _BODY_SIZE_PATH,
                _format_points(body),
                UNREADABLE,
                "Không đọc được cỡ chữ nội dung.",
            )
        )
    return ComplianceReport(preset_id=preset_id, preset_name=preset_name, deviations=deviations)


def _deviation(path: str, expected: str, actual: str, message: str) -> ComplianceDeviation:
    return ComplianceDeviation(path=path, expected=expected, actual=actual, message=message)


def _mapping(value: object) -> dict[str, Any]:
    if isinstance(value, dict):
        return cast(dict[str, Any], value)
    return {}


def _text(value: object) -> str | None:
    if isinstance(value, str):
        stripped = value.strip()
        return stripped or None
    return None


def _number(value: object) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int | float):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value.strip())
        except ValueError:
            return None
    return None


def _bounds(value: object) -> tuple[float, float] | None:
    """Read a preset ``[min, max]`` allowance. A single target is not a range."""
    if not isinstance(value, list) or len(value) != 2:
        return None
    low = _number(value[0])
    high = _number(value[1])
    if low is None or high is None:
        return None
    return (min(low, high), max(low, high))


def _range_text(bounds: tuple[float, float] | None, *, points: bool = False) -> str:
    if bounds is None:
        return ""
    low, high = bounds
    if points:
        low, high = _round_half_point(low), _round_half_point(high)
    if low == high:
        return _format_number(low)
    return f"{_format_number(low)}–{_format_number(high)}"


def _round_half_point(value: float) -> float:
    return round(value * 2) / 2


def _format_number(value: float) -> str:
    rounded = round(float(value), 1)
    if rounded.is_integer():
        return str(int(rounded))
    return f"{rounded:.1f}"


def _format_points(value: float) -> str:
    return _format_number(_round_half_point(value))
