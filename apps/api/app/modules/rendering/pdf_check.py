"""Detect PDFs that are structurally valid but paint nothing (a blank page)."""

from __future__ import annotations

import re
import zlib

_STREAM = re.compile(rb"<<(.*?)>>\s*stream\r?\n(.*?)\r?\nendstream", re.S)
_RESOURCES = re.compile(rb"/BaseFont\b|/FontDescriptor\b|/Subtype\s*/Image\b")
_PAINT_OPERATORS = re.compile(rb"\b(?:BT|Tj|TJ|Do|BI|sh|S|s|f|F|f\*|B|B\*|b|b\*)\b")


def pdf_is_blank(pdf: bytes) -> bool:
    """True only for a complete PDF whose pages draw no text, image, or path.

    Truncated or unparsable input is never judged blank, so this cannot reject a
    document it does not understand.
    """
    if not pdf.startswith(b"%PDF") or b"%%EOF" not in pdf:
        return False
    if _RESOURCES.search(pdf):
        return False
    for match in _STREAM.finditer(pdf):
        header, raw = match.group(1), match.group(2)
        if b"/Metadata" in header or b"/XML" in header:
            continue
        data = raw
        if b"/FlateDecode" in header:
            try:
                data = zlib.decompress(raw.strip(b"\r\n"))
            except zlib.error:
                return False
        if _PAINT_OPERATORS.search(data):
            return False
    return True
