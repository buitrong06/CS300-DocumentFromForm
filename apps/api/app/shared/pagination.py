from __future__ import annotations

import base64
import binascii
import json
from collections.abc import Callable, Sequence
from typing import Any

from app.contracts._base import ContractModel
from app.shared.errors import raise_api_error

DEFAULT_PAGE_LIMIT = 25
MAX_PAGE_LIMIT = 100


class Page[T](ContractModel):
    items: list[T]
    next_cursor: str | None = None


def encode_cursor(payload: dict[str, Any]) -> str:
    """Encode a cursor dictionary into an unpadded URL-safe base64 string."""
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True, default=str).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def decode_cursor(cursor: str) -> dict[str, Any]:
    """Decode an opaque pagination cursor or raise 422 INVALID_CURSOR."""
    if not cursor or not cursor.strip():
        raise_api_error(422, "INVALID_CURSOR", "Pagination cursor must not be empty.")
    padded = cursor + "=" * (-len(cursor) % 4)
    try:
        decoded = base64.urlsafe_b64decode(padded.encode("ascii"))
        parsed = json.loads(decoded.decode("utf-8"))
    except (ValueError, UnicodeDecodeError, binascii.Error):
        raise_api_error(422, "INVALID_CURSOR", "Invalid pagination cursor.")
    if not isinstance(parsed, dict):
        raise_api_error(422, "INVALID_CURSOR", "Invalid pagination cursor.")
    return parsed


def build_page[T](
    rows: Sequence[T],
    limit: int,
    cursor_for: Callable[[T], dict[str, Any]],
) -> Page[T]:
    """Slice a `limit + 1` query result into a Page with optional `next_cursor`."""
    has_more = len(rows) > limit
    items = list(rows[:limit])
    next_cursor = encode_cursor(cursor_for(items[-1])) if has_more and items else None
    return Page(items=items, next_cursor=next_cursor)
