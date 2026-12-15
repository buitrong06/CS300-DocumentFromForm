from __future__ import annotations

from io import BytesIO
from zipfile import BadZipFile, ZipFile

MAX_DOCX_ENTRIES = 2_000
MAX_DOCX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024
_CHUNK_BYTES = 64 * 1024


def read_safe_zip_entry(archive: ZipFile, name: str, *, max_bytes: int) -> bytes:
    """Read one ZIP entry without trusting header sizes to avoid zip-bomb allocation."""
    chunks: list[bytes] = []
    total = 0
    with archive.open(name) as entry:
        while True:
            chunk = entry.read(_CHUNK_BYTES)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise BadZipFile("DOCX uncompressed content exceeds the allowed size limit")
            chunks.append(chunk)
    return b"".join(chunks)


def _check_archive_limits(
    archive: ZipFile, *, max_uncompressed_bytes: int, max_entries: int
) -> list[str]:
    infos = archive.infolist()
    if len(infos) > max_entries:
        raise BadZipFile("DOCX contains too many archive entries")
    declared_total = 0
    for info in infos:
        if info.file_size < 0:
            raise BadZipFile("Invalid ZIP entry size")
        declared_total += info.file_size
        if declared_total > max_uncompressed_bytes:
            raise BadZipFile("DOCX uncompressed content exceeds the allowed size limit")
    return [info.filename for info in infos]


def read_safe_docx_parts(
    source: bytes,
    *,
    max_uncompressed_bytes: int | None = None,
    max_entries: int | None = None,
) -> dict[str, bytes]:
    """Extract all DOCX ZIP entries after enforcing entry-count and inflated-byte caps."""
    byte_limit = (
        MAX_DOCX_UNCOMPRESSED_BYTES if max_uncompressed_bytes is None else max_uncompressed_bytes
    )
    entry_limit = MAX_DOCX_ENTRIES if max_entries is None else max_entries
    with ZipFile(BytesIO(source)) as archive:
        names = _check_archive_limits(
            archive,
            max_uncompressed_bytes=byte_limit,
            max_entries=entry_limit,
        )
        parts: dict[str, bytes] = {}
        remaining = byte_limit
        for name in names:
            payload = read_safe_zip_entry(archive, name, max_bytes=remaining)
            remaining -= len(payload)
            parts[name] = payload
        return parts


def validate_docx_zip(
    source: bytes,
    *,
    max_uncompressed_bytes: int | None = None,
    max_entries: int | None = None,
) -> None:
    """Verify a DOCX ZIP stays within entry-count and inflated-byte caps before parsing."""
    byte_limit = (
        MAX_DOCX_UNCOMPRESSED_BYTES if max_uncompressed_bytes is None else max_uncompressed_bytes
    )
    entry_limit = MAX_DOCX_ENTRIES if max_entries is None else max_entries
    with ZipFile(BytesIO(source)) as archive:
        names = _check_archive_limits(
            archive,
            max_uncompressed_bytes=byte_limit,
            max_entries=entry_limit,
        )
        remaining = byte_limit
        for name in names:
            with archive.open(name) as entry:
                while chunk := entry.read(_CHUNK_BYTES):
                    remaining -= len(chunk)
                    if remaining < 0:
                        raise BadZipFile(
                            "DOCX uncompressed content exceeds the allowed size limit"
                        )
