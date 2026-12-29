from __future__ import annotations

from typing import Any

import pytest
from fastapi import HTTPException

from app.shared.pagination import build_page, decode_cursor, encode_cursor


def test_encode_cursor_valid_payload() -> None:
    payload = {"id": 10, "created_at": "2023-01-01T00:00:00Z"}
    encoded = encode_cursor(payload)
    assert isinstance(encoded, str)
    assert len(encoded) > 0


def test_decode_cursor_valid() -> None:
    payload = {"id": 10, "created_at": "2023-01-01T00:00:00Z"}
    encoded = encode_cursor(payload)
    decoded = decode_cursor(encoded)
    assert decoded == payload


def test_decode_cursor_invalid() -> None:
    with pytest.raises(HTTPException) as exc_info:
        decode_cursor("invalid-cursor-string!!!")
    assert exc_info.value.status_code == 422
    detail: Any = exc_info.value.detail
    assert detail["code"] == "INVALID_CURSOR"
    assert detail["message"] == "Invalid pagination cursor."


def test_build_page_default_limit() -> None:
    rows = list(range(30))
    page = build_page(rows, limit=25, cursor_for=lambda x: {"id": x})
    assert len(page.items) == 25
    assert page.next_cursor is not None


def test_build_page_boundary_max_limit() -> None:
    rows = list(range(150))
    page = build_page(rows, limit=100, cursor_for=lambda x: {"id": x})
    assert len(page.items) == 100
    assert page.next_cursor is not None


def test_build_page_empty_rows() -> None:
    rows: list[int] = []
    page = build_page(rows, limit=25, cursor_for=lambda x: {"id": x})
    assert page.items == []
    assert page.next_cursor is None


def test_decode_cursor_whitespace_raises() -> None:
    with pytest.raises(HTTPException) as exc_info:
        decode_cursor("   ")
    assert exc_info.value.status_code == 422
    detail: Any = exc_info.value.detail
    assert detail["code"] == "INVALID_CURSOR"
    assert detail["message"] == "Pagination cursor must not be empty."


def test_build_page_exact_limit_rows() -> None:
    rows = list(range(25))
    page = build_page(rows, limit=25, cursor_for=lambda x: {"id": x})
    assert len(page.items) == 25
    assert page.next_cursor is None
