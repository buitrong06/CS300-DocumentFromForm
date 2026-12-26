"""Rendering-infrastructure regressions that stay in the PA04 bucket.

Form, preset, and template cases live in ``tests/form/test_uc_gap_regressions.py``.
This file keeps the render-queue cases so its module name does not collide with that package.
"""

from __future__ import annotations

import threading
from io import BytesIO
from typing import Any, cast
from urllib.parse import quote
from zipfile import ZipFile

import pytest
from docx import Document
from fastapi.testclient import TestClient
from lxml import etree

from app.core.config import Settings
from app.modules.rendering import service as rendering_service
from app.modules.rendering.service import mark_as_draft
from app.modules.templates.services.docx_analyzer import NS
from app.modules.templates.store import DOCX_MEDIA_TYPE


def assert_run_properties_in_schema_order(root: etree._Element) -> None:
    order = ["rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "color", "sz", "szCs", "u"]
    for properties in root.iterfind(".//w:rPr", NS):
        names = [etree.QName(child).localname for child in properties]
        known = [order.index(name) for name in names if name in order]
        assert known == sorted(known), names


def document_root(payload: bytes) -> etree._Element:
    with ZipFile(BytesIO(payload)) as archive:
        return etree.fromstring(archive.read("word/document.xml"))


def test_draft_mark_is_the_first_thing_in_the_document() -> None:
    document = Document()
    document.add_paragraph("Nội dung")
    stream = BytesIO()
    document.save(stream)

    root = document_root(mark_as_draft(stream.getvalue()))

    first = root.find("w:body", NS)[0]  # type: ignore[index]
    assert "".join(str(text) for text in first.itertext()) == "BẢN NHÁP"
    assert_run_properties_in_schema_order(root)


def upload(client: TestClient, *paragraphs: str) -> dict[str, Any]:
    document = Document()
    for text in paragraphs:
        document.add_paragraph(text)
    stream = BytesIO()
    document.save(stream)
    response = client.post(
        "/api/templates/uploaded-docx",
        content=stream.getvalue(),
        headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote("gap.docx")},
    )
    assert response.status_code == 201, response.text
    return cast(dict[str, Any], response.json())


def manual_candidate(identifier: str, start: int, end: int, block: str = "body/p:0") -> Any:
    return {
        "id": identifier,
        "label": identifier,
        "type": "short_text",
        "status": "accepted",
        "occurrences": [
            {"block_id": block, "start": start, "end": end, "path": block, "excerpt": ""}
        ],
        "methods": ["manual"],
        "confidence": 1,
    }


def review(client: TestClient, template: dict[str, Any], candidates: list[Any]) -> Any:
    return client.put(
        f"/api/templates/{template['id']}/field-review",
        json={"revision": template["review"]["revision"], "candidates": candidates},
    )


def test_concurrent_renders_of_one_version_share_one_pdf_artifact(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    template = upload(client, "Một đoạn văn bản cố định")
    assert review(client, template, [manual_candidate("a", 0, 3)]).status_code == 200
    assert client.post(f"/api/templates/{template['id']}/publish").status_code == 200
    draft = client.post(f"/api/templates/{template['id']}/drafts", json={"title": "Đua"}).json()[
        "draft"
    ]
    barrier = threading.Barrier(2, timeout=20)
    counter = iter(range(10))

    def racing_converter(docx: bytes, settings: Settings, still_wanted: object = None) -> bytes:
        number = next(counter)
        barrier.wait()  # both requests have passed the "no snapshot yet" check
        return f"%PDF-render-{number}".encode()

    monkeypatch.setattr(rendering_service, "convert_to_pdf", racing_converter)
    results: dict[str, Any] = {}

    def preview() -> None:
        results["preview"] = client.post(
            f"/api/drafts/{draft['id']}/renders/preview", json={"expected_version": 1}
        )

    def final() -> None:
        results["final"] = client.post(
            f"/api/drafts/{draft['id']}/exports",
            json={"expected_version": 1, "format": "pdf", "purpose": "final_export"},
        )

    threads = [threading.Thread(target=preview), threading.Thread(target=final)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)

    assert results["preview"].status_code == 200, results["preview"].text
    assert results["final"].status_code == 200, results["final"].text
    assert results["final"].headers["x-artifact-sha256"] == results["preview"].json()["sha256"]


def test_libreoffice_conversions_are_capped(monkeypatch: pytest.MonkeyPatch) -> None:
    active: list[int] = [0, 0]  # current, peak
    lock = threading.Lock()
    release = threading.Event()

    def slow(docx: bytes, settings: Settings) -> bytes:
        with lock:
            active[0] += 1
            active[1] = max(active)
        release.wait(timeout=0.3)
        with lock:
            active[0] -= 1
        return b"%PDF"

    monkeypatch.setattr(rendering_service, "_run_libreoffice", slow)
    settings = Settings(_env_file=None, render_timeout_seconds=30, render_service_url="")
    threads = [
        threading.Thread(target=rendering_service.convert_to_pdf, args=(b"x", settings))
        for _ in range(rendering_service.MAX_CONCURRENT_CONVERSIONS + 3)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)

    assert active[1] == rendering_service.MAX_CONCURRENT_CONVERSIONS


def test_render_queued_behind_a_newer_save_is_dropped_before_converting(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A stale preview must not hold a converter slot for a full conversion."""
    template = upload(client, "Một đoạn văn bản cố định")
    assert review(client, template, [manual_candidate("a", 0, 3)]).status_code == 200
    assert client.post(f"/api/templates/{template['id']}/publish").status_code == 200
    draft = client.post(f"/api/templates/{template['id']}/drafts", json={"title": "Cũ"}).json()[
        "draft"
    ]
    converted: list[bytes] = []

    class SlotGrantedAfterNewerSave:
        def acquire(self, timeout: float) -> bool:
            saved = client.put(
                f"/api/drafts/{draft['id']}",
                json={"expected_version": 1, "field_values": {"a": "mới"}},
            )
            assert saved.status_code == 200, saved.text
            return True

        def release(self) -> None:
            pass

    def record(docx: bytes, settings: Settings) -> bytes:
        converted.append(docx)
        return b"%PDF"

    monkeypatch.setattr(rendering_service, "_conversion_slots", SlotGrantedAfterNewerSave())
    monkeypatch.setattr(rendering_service, "_run_libreoffice", record)

    response = client.post(
        f"/api/drafts/{draft['id']}/renders/preview", json={"expected_version": 1}
    )

    assert response.status_code == 409, response.text
    assert converted == []
