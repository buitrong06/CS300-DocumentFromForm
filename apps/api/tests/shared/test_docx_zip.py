from __future__ import annotations

from io import BytesIO
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile

import pytest

from app.modules.presets.importer import PresetImportError, analyze_preset_docx
from app.modules.templates.schemas import FillRequest, FormGeneration
from app.modules.templates.services.docx_analyzer import DocxAnalysisError, DocxAnalyzer
from app.modules.templates.services.docx_filler import DocxFiller, DocxFillError
from app.modules.templates.services.docx_preview import DocxPreviewError, DocxPreviewRenderer
from app.shared import docx_zip


def _build_compressible_docx(payload_size: int) -> bytes:
    content_types = (
        '<?xml version="1.0"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        "</Types>"
    )
    padding = "A" * payload_size
    document = (
        '<?xml version="1.0"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body><w:p><w:r><w:t>{padding}</w:t></w:r></w:p><w:sectPr/></w:body>"
        "</w:document>"
    )
    stream = BytesIO()
    with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("word/document.xml", document)
    return stream.getvalue()


def test_read_safe_docx_parts_rejects_oversized_uncompressed_content() -> None:
    compressed = _build_compressible_docx(20_000)
    assert len(compressed) < 1_000

    with pytest.raises(BadZipFile, match="size limit"):
        docx_zip.read_safe_docx_parts(compressed, max_uncompressed_bytes=4_096)

    with pytest.raises(BadZipFile, match="size limit"):
        docx_zip.validate_docx_zip(compressed, max_uncompressed_bytes=4_096)


def test_read_safe_docx_parts_rejects_too_many_entries() -> None:
    stream = BytesIO()
    with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
        for i in range(6):
            archive.writestr(f"entry_{i}.xml", b"<x/>")

    with pytest.raises(BadZipFile, match="too many"):
        docx_zip.read_safe_docx_parts(stream.getvalue(), max_entries=5)


def test_docx_readers_reject_zip_over_uncompressed_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(docx_zip, "MAX_DOCX_UNCOMPRESSED_BYTES", 4_096)
    compressed = _build_compressible_docx(20_000)

    with pytest.raises(DocxAnalysisError):
        DocxAnalyzer().analyze(compressed, "bomb.docx")

    empty_generation = FormGeneration(
        id="gen-1",
        filename="bomb.docx",
        sha256="0" * 64,
        status="ready",
        revision=1,
        blocks=[],
        candidates=[],
    )
    with pytest.raises(DocxPreviewError):
        DocxPreviewRenderer().render(compressed, empty_generation)

    with pytest.raises(DocxFillError):
        DocxFiller().fill(compressed, empty_generation, FillRequest(values={}))

    with pytest.raises(PresetImportError):
        analyze_preset_docx(compressed, "bomb.docx")
