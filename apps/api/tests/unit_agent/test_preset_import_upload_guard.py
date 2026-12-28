from __future__ import annotations

from typing import Any
from unittest.mock import patch

import pytest
from fastapi import HTTPException

from app.modules.presets.importer import PresetImportView
from app.modules.presets.router import MAX_SAMPLE_BYTES, import_preset_docx


def test_import_preset_docx_success_within_size_cap() -> None:
    content = b"PK\x03\x04some-docx-content"
    mock_view = PresetImportView(
        filename="sample.docx",
        sha256="abc123hash",
        suggested_name="Sample Preset",
        core={},
        advanced={},
        evidence={},
        flags=[],
        unsupported=[],
        detected_roles=[],
        missing_roles=[],
    )
    with patch(
        "app.modules.presets.router.analyze_preset_docx",
        return_value=mock_view,
    ) as mock_analyze:
        res = import_preset_docx(
            content=content,
            owner_id=1,
            x_filename="sample.docx",
        )
        assert res == mock_view
        mock_analyze.assert_called_once_with(content, "sample.docx")


def test_import_preset_docx_exact_boundary_size_cap() -> None:
    content = b"a" * MAX_SAMPLE_BYTES
    mock_view = PresetImportView(
        filename="boundary.docx",
        sha256="boundhash",
        suggested_name="Boundary Preset",
        core={},
        advanced={},
        evidence={},
        flags=[],
        unsupported=[],
        detected_roles=[],
        missing_roles=[],
    )
    with patch(
        "app.modules.presets.router.analyze_preset_docx",
        return_value=mock_view,
):
        res = import_preset_docx(
            content=content,
            owner_id=1,
            x_filename="boundary.docx",
        )
        assert res == mock_view


def test_import_preset_docx_exceeds_size_cap() -> None:
    content = b"a" * (MAX_SAMPLE_BYTES + 1)
    with pytest.raises(HTTPException) as exc_info:
        import_preset_docx(content=content, owner_id=1, x_filename="large.docx")
    detail: Any = exc_info.value.detail
    assert exc_info.value.status_code == 413
    assert detail == "The DOCX file must be 25 MB or smaller"


def test_import_preset_docx_empty_content() -> None:
    content = b""
    mock_view = PresetImportView(
        filename="preset.docx",
        sha256="emptyhash",
        suggested_name="Empty",
        core={},
        advanced={},
        evidence={},
        flags=[],
        unsupported=[],
        detected_roles=[],
        missing_roles=[],
    )
    with patch(
        "app.modules.presets.router.analyze_preset_docx",
        return_value=mock_view,
    ) as mock_analyze:
        res = import_preset_docx(content=content, owner_id=1, x_filename=None)
        assert res == mock_view
        mock_analyze.assert_called_once_with(content, "preset.docx")


def test_import_preset_docx_missing_x_filename_header() -> None:
    content = b"PK\x03\x04content"
    mock_view = PresetImportView(
        filename="preset.docx",
        sha256="def456hash",
        suggested_name="Default Preset Name",
        core={},
        advanced={},
        evidence={},
        flags=[],
        unsupported=[],
        detected_roles=[],
        missing_roles=[],
    )
    with patch(
        "app.modules.presets.router.analyze_preset_docx",
        return_value=mock_view,
    ) as mock_analyze:
        res = import_preset_docx(content=content, owner_id=1, x_filename=None)
        assert res == mock_view
        mock_analyze.assert_called_once_with(content, "preset.docx")


def test_import_preset_docx_invalid_extension_with_null_byte() -> None:
    content = b"PK\x03\x04content"
    with pytest.raises(HTTPException) as exc_info:
        import_preset_docx(content=content, owner_id=1, x_filename="\x00file.txt")
    detail: Any = exc_info.value.detail
    assert exc_info.value.status_code == 422
    assert detail == "Upload a .docx file"


def test_import_preset_docx_null_byte_in_docx_filename() -> None:
    content = b"PK\x03\x04content"
    with pytest.raises(HTTPException) as exc_info:
        import_preset_docx(content=content, owner_id=1, x_filename="file\x00.docx")
    detail: Any = exc_info.value.detail
    assert exc_info.value.status_code == 422
    assert detail == "Upload a .docx file"
