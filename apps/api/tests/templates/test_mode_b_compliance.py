"""Mode B: optional FormattingPreset compliance and safe page/font normalization."""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from io import BytesIO
from typing import Any, cast
from urllib.parse import quote
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt
from fastapi.testclient import TestClient
from lxml import etree
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.core.models import DocumentTemplate, FileArtifact, FormattingPreset, User
from app.main import app
from app.modules.templates.store import DOCX_MEDIA_TYPE
from app.shared.storage import ObjectStore, get_object_store

PRESET_CORE: dict[str, Any] = {
    "page": {
        "size": "A4",
        "orientation": "portrait",
        "margin": {"top": 20, "bottom": 18, "left": 30, "right": 15},
    },
    "font": {"family": "Times New Roman"},
    "styles": {"body": {"size": 14}},
}
ALT_CORE: dict[str, Any] = {
    "page": {
        "size": "A4",
        "orientation": "portrait",
        "margin": {"top": 25, "bottom": 18, "left": 30, "right": 15},
    },
    "font": {"family": "Times New Roman"},
    "styles": {"body": {"size": 14}},
}
CHECKED_PATHS = {
    "core.page.size",
    "core.page.margin.top",
    "core.page.margin.bottom",
    "core.page.margin.left",
    "core.page.margin.right",
    "core.font.family",
    "core.styles.body.size",
}
COMMENTS_XML = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    '<w:comment w:id="0" w:author="DocFill" w:date="2026-01-15T00:00:00Z" w:initials="DF">'
    "<w:p><w:r><w:t>Giữ nguyên ghi chú</w:t></w:r></w:p>"
    "</w:comment></w:comments>"
)
BODY_TEXT = (
    "Nội dung công văn này được soạn để kiểm tra thể thức khổ giấy, "
    "lề trang và phông chữ mặc định của văn bản hành chính. "
    "Đoạn này đủ dài để nhận ra kiểu nội dung mà không phải là tiêu đề."
)


def _preset(
    db: Session,
    owner: User,
    *,
    name: str,
    core: dict[str, Any],
    status: str = "published",
    document_types: dict[str, Any] | None = None,
) -> int:
    preset = FormattingPreset(
        slug=f"mode-b-{uuid4().hex}",
        version=1,
        name=name,
        is_builtin=False,
        status=status,
        core=core,
        document_types=document_types or {},
        created_by=owner.id,
    )
    db.add(preset)
    db.flush()
    return int(preset.id)


def _set_doc_defaults(document: Any, family: str, half_points: str) -> None:
    styles = document.styles.element
    defaults = styles.find(qn("w:docDefaults"))
    if defaults is None:
        defaults = OxmlElement("w:docDefaults")
        styles.insert(0, defaults)
    r_pr_default = defaults.find(qn("w:rPrDefault"))
    if r_pr_default is None:
        r_pr_default = OxmlElement("w:rPrDefault")
        defaults.append(r_pr_default)
    r_pr = r_pr_default.find(qn("w:rPr"))
    if r_pr is None:
        r_pr = OxmlElement("w:rPr")
        r_pr_default.append(r_pr)
    fonts = r_pr.find(qn("w:rFonts"))
    if fonts is None:
        fonts = OxmlElement("w:rFonts")
        r_pr.insert(0, fonts)
    for attribute in list(fonts.attrib):
        if "Theme" in attribute:
            del fonts.attrib[attribute]
    for slot in ("ascii", "hAnsi", "cs", "eastAsia"):
        fonts.set(qn(f"w:{slot}"), family)
    for tag in ("w:sz", "w:szCs"):
        node = r_pr.find(qn(tag))
        if node is None:
            node = OxmlElement(tag)
            r_pr.append(node)
        node.set(qn("w:val"), half_points)


def _clear_normal_font(document: Any) -> None:
    """Body text should inherit docDefaults, which is the only font normalization edits."""
    r_pr = document.styles["Normal"].element.find(qn("w:rPr"))
    if r_pr is None:
        return
    for tag in ("w:rFonts", "w:sz", "w:szCs"):
        node = r_pr.find(qn(tag))
        if node is not None:
            r_pr.remove(node)


def _mark_comment(paragraph: Any) -> None:
    run = paragraph.runs[0]._r
    start = OxmlElement("w:commentRangeStart")
    start.set(qn("w:id"), "0")
    end = OxmlElement("w:commentRangeEnd")
    end.set(qn("w:id"), "0")
    reference_run = OxmlElement("w:r")
    reference = OxmlElement("w:commentReference")
    reference.set(qn("w:id"), "0")
    reference_run.append(reference)
    run.addprevious(start)
    run.addnext(end)
    end.addnext(reference_run)


def _inject_comments(source: bytes) -> bytes:
    with ZipFile(BytesIO(source)) as archive:
        files = {name: archive.read(name) for name in archive.namelist()}
    types = files["[Content_Types].xml"].decode("utf-8")
    override = (
        '<Override PartName="/word/comments.xml" ContentType='
        '"application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>'
    )
    if "/word/comments.xml" not in types:
        types = types.replace("</Types>", f"{override}</Types>")
    files["[Content_Types].xml"] = types.encode("utf-8")
    rels_name = "word/_rels/document.xml.rels"
    rels = files[rels_name].decode("utf-8")
    if "comments.xml" not in rels:
        relationship = (
            '<Relationship Id="rIdComments" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" '
            'Target="comments.xml"/>'
        )
        rels = rels.replace("</Relationships>", f"{relationship}</Relationships>")
    files[rels_name] = rels.encode("utf-8")
    files["word/comments.xml"] = COMMENTS_XML.encode("utf-8")
    out = BytesIO()
    with ZipFile(out, "w", compression=ZIP_DEFLATED) as archive:
        for name, payload in files.items():
            archive.writestr(name, payload)
    return out.getvalue()


def sample_docx() -> bytes:
    """Letter page, 12.7 mm margins, Calibri 11 pt defaults, one explicitly styled run."""
    document = Document()
    section = document.sections[0]
    section.page_width = Mm(215.9)
    section.page_height = Mm(279.4)
    section.top_margin = Mm(12.7)
    section.bottom_margin = Mm(12.7)
    section.left_margin = Mm(12.7)
    section.right_margin = Mm(12.7)
    _clear_normal_font(document)
    _set_doc_defaults(document, "Calibri", "22")
    document.add_paragraph(BODY_TEXT)
    styled = document.add_paragraph()
    styled_run = styled.add_run("Phông riêng")
    styled_run.font.name = "Arial"
    styled_run.font.size = Pt(16)
    styled_run.bold = True
    _mark_comment(styled)
    table = document.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "A1"
    table.cell(0, 1).text = "A2"
    table.cell(1, 0).text = "B1"
    table.cell(1, 1).text = "B2"
    document.add_paragraph("{{ho_ten}}")
    buffer = BytesIO()
    document.save(buffer)
    return _inject_comments(buffer.getvalue())


def _upload(
    client: TestClient, source: bytes, preset_id: int | None = None
) -> dict[str, Any]:
    response = client.post(
        "/api/templates/uploaded-docx",
        content=source,
        headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote("mau-mode-b.docx")},
        params={} if preset_id is None else {"preset_id": preset_id},
    )
    assert response.status_code == 201, response.text
    return cast(dict[str, Any], response.json())


def _paths(report: dict[str, Any] | None) -> set[str]:
    if report is None:
        return set()
    return {str(item["path"]) for item in cast(list[dict[str, Any]], report["deviations"])}


def _deviation(report: dict[str, Any], path: str) -> dict[str, Any]:
    for item in cast(list[dict[str, Any]], report["deviations"]):
        if item["path"] == path:
            return item
    raise AssertionError(path)


def _accept(review: dict[str, Any]) -> dict[str, Any]:
    candidates: list[dict[str, Any]] = []
    for candidate in cast(list[dict[str, Any]], review["candidates"]):
        updated = dict(candidate)
        updated["status"] = "accepted"
        candidates.append(updated)
    return {"revision": review["revision"], "candidates": candidates}


def _source_ref(
    postgres_sessions: sessionmaker[Session], template_id: int
) -> tuple[int, str]:
    with postgres_sessions() as db:
        template = db.get(DocumentTemplate, template_id)
        assert template is not None and template.source_artifact_id is not None
        artifact = db.get(FileArtifact, template.source_artifact_id)
        assert artifact is not None
        return int(template.source_artifact_id), artifact.storage_key


def _object_store() -> ObjectStore:
    factory = cast(Callable[[], Settings], app.dependency_overrides[get_settings])
    return get_object_store(factory())


def _paragraph_rpr(source: bytes) -> list[bytes]:
    document = Document(BytesIO(source))
    found: list[bytes] = []
    for paragraph in document.paragraphs:
        for run in paragraph.runs:
            r_pr = run._r.find(qn("w:rPr"))
            found.append(etree.tostring(r_pr) if r_pr is not None else b"")
    return found


def _tables(source: bytes) -> list[bytes]:
    document = Document(BytesIO(source))
    return [etree.tostring(table._tbl) for table in document.tables]


def _comments(source: bytes) -> bytes:
    with ZipFile(BytesIO(source)) as archive:
        return archive.read("word/comments.xml")


def _page_docx(*, left: float, body_half_points: str) -> bytes:
    document = Document()
    section = document.sections[0]
    section.page_width = Mm(210)
    section.page_height = Mm(297)
    section.top_margin = Mm(22)
    section.bottom_margin = Mm(22)
    section.left_margin = Mm(left)
    section.right_margin = Mm(18)
    _clear_normal_font(document)
    _set_doc_defaults(document, "Times New Roman", body_half_points)
    document.add_paragraph(BODY_TEXT)
    buffer = BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def test_allowed_ranges_accept_values_between_the_preset_bounds(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
) -> None:
    core = {
        "page": {
            "size": "A4",
            "orientation": "portrait",
            "margin": {"top": 20, "bottom": 20, "left": 30, "right": 15},
            "margin_allowed": {
                "top": [20, 25],
                "bottom": [20, 25],
                "left": [30, 35],
                "right": [15, 20],
            },
        },
        "font": {"family": "Times New Roman"},
        "styles": {"body": {"size": 14, "size_allowed": [13, 14]}},
    }
    with postgres_sessions.begin() as db:
        preset_id = _preset(db, owner, name="NĐ 30 khoảng", core=core)

    inside = _upload(client, _page_docx(left=34, body_half_points="26"), preset_id)
    assert _paths(inside["compliance"]) == set()

    outside = _upload(client, _page_docx(left=40, body_half_points="24"), preset_id)
    assert _paths(outside["compliance"]) == {
        "core.page.margin.left",
        "core.styles.body.size",
    }
    assert "30–35" in _deviation(outside["compliance"], "core.page.margin.left")["message"]
    assert "13–14" in _deviation(outside["compliance"], "core.styles.body.size")["message"]


def test_upload_with_preset_is_still_reported_after_reload(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
) -> None:
    with postgres_sessions.begin() as db:
        preset_id = _preset(db, owner, name="NĐ 30", core=PRESET_CORE)
    source = sample_docx()

    created = _upload(client, source, preset_id)

    assert created["preset_id"] == preset_id
    assert created["compliance"]["preset_id"] == preset_id
    assert created["compliance"]["preset_name"] == "NĐ 30"
    assert CHECKED_PATHS <= _paths(created["compliance"])
    reloaded = client.get(f"/api/templates/{created['id']}")
    assert reloaded.status_code == 200, reloaded.text
    assert reloaded.json()["compliance"] == created["compliance"]

    review = cast(dict[str, Any], created["review"])
    assert review["candidates"]
    saved = client.put(
        f"/api/templates/{created['id']}/field-review",
        json=_accept(review),
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["compliance"] == created["compliance"]


def test_put_compliance_preset_without_a_second_upload(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
) -> None:
    with postgres_sessions.begin() as db:
        preset_id = _preset(db, owner, name="NĐ 30", core=PRESET_CORE)
    created = _upload(client, sample_docx())
    template_id = created["id"]
    artifact_id, storage_key = _source_ref(postgres_sessions, template_id)
    assert created["preset_id"] is None
    assert created["compliance"] is None

    attached = client.put(
        f"/api/templates/{template_id}/compliance-preset",
        json={"preset_id": preset_id},
    )
    assert attached.status_code == 200, attached.text
    assert attached.json()["preset_id"] == preset_id
    assert CHECKED_PATHS <= _paths(attached.json()["compliance"])
    assert _source_ref(postgres_sessions, template_id) == (artifact_id, storage_key)

    reloaded = client.get(f"/api/templates/{template_id}")
    assert reloaded.status_code == 200, reloaded.text
    assert reloaded.json()["compliance"] == attached.json()["compliance"]


def test_put_preset_change_replaces_report_and_null_clears_it(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
) -> None:
    with postgres_sessions.begin() as db:
        first_id = _preset(db, owner, name="Lề 20", core=PRESET_CORE)
        second_id = _preset(db, owner, name="Lề 25", core=ALT_CORE)
    created = _upload(client, sample_docx(), first_id)
    template_id = created["id"]
    assert _deviation(created["compliance"], "core.page.margin.top")["expected"] == "20"

    changed = client.put(
        f"/api/templates/{template_id}/compliance-preset",
        json={"preset_id": second_id},
    )
    assert changed.status_code == 200, changed.text
    body = changed.json()
    assert body["preset_id"] == second_id
    assert body["compliance"]["preset_name"] == "Lề 25"
    assert _deviation(body["compliance"], "core.page.margin.top")["expected"] == "25"

    cleared = client.put(
        f"/api/templates/{template_id}/compliance-preset",
        json={"preset_id": None},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["preset_id"] is None
    assert cleared.json()["compliance"] is None
    reloaded = client.get(f"/api/templates/{template_id}")
    assert reloaded.json()["preset_id"] is None
    assert reloaded.json()["compliance"] is None


def test_upload_rejects_unknown_or_unpublished_preset(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
) -> None:
    with postgres_sessions.begin() as db:
        reviewing_id = _preset(
            db, owner, name="Chưa xuất bản", core=PRESET_CORE, status="reviewing"
        )
    source = sample_docx()
    unknown = client.post(
        "/api/templates/uploaded-docx",
        content=source,
        headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote("mau.docx")},
        params={"preset_id": 999_999},
    )
    assert unknown.status_code == 422, unknown.text
    unpublished = client.post(
        "/api/templates/uploaded-docx",
        content=source,
        headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote("mau.docx")},
        params={"preset_id": reviewing_id},
    )
    assert unpublished.status_code == 422, unpublished.text
    with postgres_sessions() as db:
        assert db.scalar(select(DocumentTemplate.id)) is None


def test_normalize_writes_a_new_artifact_and_keeps_the_original_bytes(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
) -> None:
    with postgres_sessions.begin() as db:
        preset_id = _preset(db, owner, name="NĐ 30", core=PRESET_CORE)
    source = sample_docx()
    created = _upload(client, source, preset_id)
    template_id = int(created["id"])
    old_artifact_id, old_key = _source_ref(postgres_sessions, template_id)
    assert CHECKED_PATHS <= _paths(created["compliance"])

    normalized_response = client.post(f"/api/templates/{template_id}/normalize-page-font")
    assert normalized_response.status_code == 200, normalized_response.text
    body = normalized_response.json()
    assert body["source_artifact_id"] != old_artifact_id
    assert CHECKED_PATHS.isdisjoint(_paths(body["compliance"]))

    with postgres_sessions() as db:
        template = db.get(DocumentTemplate, template_id)
        assert template is not None
        new_artifact = db.get(FileArtifact, template.source_artifact_id)
        old_artifact = db.get(FileArtifact, old_artifact_id)
        assert new_artifact is not None and old_artifact is not None
        assert old_artifact.storage_key == old_key
        assert new_artifact.storage_key != old_key
        assert old_artifact.sha256 == hashlib.sha256(source).hexdigest()
        new_key = new_artifact.storage_key
    store = _object_store()
    assert store.get_bytes(old_key) == source
    normalized = store.get_bytes(new_key)
    assert normalized != source

    document = Document(BytesIO(normalized))
    section = document.sections[0]
    assert section.page_width is not None
    assert section.page_height is not None
    assert section.top_margin is not None
    assert section.bottom_margin is not None
    assert section.left_margin is not None
    assert section.right_margin is not None
    assert section.page_width.twips == Mm(210).twips
    assert section.page_height.twips == Mm(297).twips
    assert section.top_margin.twips == Mm(20).twips
    assert section.bottom_margin.twips == Mm(18).twips
    assert section.left_margin.twips == Mm(30).twips
    assert section.right_margin.twips == Mm(15).twips
    styles = document.styles.element
    fonts = styles.find(
        f"{qn('w:docDefaults')}/{qn('w:rPrDefault')}/{qn('w:rPr')}/{qn('w:rFonts')}"
    )
    assert fonts is not None
    for slot in ("ascii", "hAnsi", "cs", "eastAsia"):
        assert fonts.get(qn(f"w:{slot}")) == "Times New Roman"
    for tag in ("w:sz", "w:szCs"):
        size = styles.find(
            f"{qn('w:docDefaults')}/{qn('w:rPrDefault')}/{qn('w:rPr')}/{qn(tag)}"
        )
        assert size is not None
        assert size.get(qn("w:val")) == "28"

    assert _paragraph_rpr(source) == _paragraph_rpr(normalized)
    assert _tables(source) == _tables(normalized)
    assert _comments(source) == _comments(normalized) == COMMENTS_XML.encode("utf-8")
    with ZipFile(BytesIO(normalized)) as archive:
        assert b"{{ho_ten}}" in archive.read("word/document.xml")

    reloaded = client.get(f"/api/templates/{template_id}")
    assert reloaded.json()["compliance"] == body["compliance"]
    assert reloaded.json()["source_artifact_id"] == body["source_artifact_id"]


def test_normalize_without_preset_is_conflict(
    client: TestClient, postgres_sessions: sessionmaker[Session]
) -> None:
    created = _upload(client, sample_docx())
    template_id = int(created["id"])
    before = _source_ref(postgres_sessions, template_id)
    response = client.post(f"/api/templates/{template_id}/normalize-page-font")
    assert response.status_code == 409, response.text
    assert _source_ref(postgres_sessions, template_id) == before


def test_normalize_and_put_on_published_template_keep_the_artifact(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
) -> None:
    with postgres_sessions.begin() as db:
        preset_id = _preset(db, owner, name="NĐ 30", core=PRESET_CORE)
        other_id = _preset(db, owner, name="Lề 25", core=ALT_CORE)
    created = _upload(client, sample_docx(), preset_id)
    template_id = int(created["id"])
    review = cast(dict[str, Any], created["review"])
    saved = client.put(
        f"/api/templates/{template_id}/field-review",
        json=_accept(review),
    )
    assert saved.status_code == 200, saved.text
    published = client.post(f"/api/templates/{template_id}/publish")
    assert published.status_code == 200, published.text
    assert published.json()["status"] == "published"
    assert published.json()["compliance"]["preset_id"] == preset_id
    before = _source_ref(postgres_sessions, template_id)

    normalize = client.post(f"/api/templates/{template_id}/normalize-page-font")
    assert normalize.status_code == 409, normalize.text
    change = client.put(
        f"/api/templates/{template_id}/compliance-preset",
        json={"preset_id": other_id},
    )
    assert change.status_code == 409, change.text
    clear = client.put(
        f"/api/templates/{template_id}/compliance-preset",
        json={"preset_id": None},
    )
    assert clear.status_code == 409, clear.text
    assert _source_ref(postgres_sessions, template_id) == before
    reloaded = client.get(f"/api/templates/{template_id}")
    assert reloaded.json()["preset_id"] == preset_id
    assert reloaded.json()["compliance"]["preset_id"] == preset_id


def test_missing_template_is_not_found(client: TestClient) -> None:
    missing = client.put(
        "/api/templates/999999/compliance-preset",
        json={"preset_id": None},
    )
    assert missing.status_code == 404, missing.text
    normalize = client.post("/api/templates/999999/normalize-page-font")
    assert normalize.status_code == 404, normalize.text


def test_preset_template_cannot_be_normalized(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
) -> None:
    with postgres_sessions.begin() as db:
        preset_id = _preset(
            db,
            owner,
            name="Tờ trình",
            core=PRESET_CORE,
            document_types={"van_ban_co_ten_loai": {"variants": {"to_trinh": {}}}},
        )
    created = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": preset_id,
            "document_type_key": "to_trinh",
            "name": "Tờ trình Mode A",
            "org_constants": {"issuing_org": "TRƯỜNG X", "signer_title": "HIỆU TRƯỞNG"},
        },
    )
    assert created.status_code == 201, created.text
    template_id = int(created.json()["id"])
    before = _source_ref(postgres_sessions, template_id)
    normalize = client.post(f"/api/templates/{template_id}/normalize-page-font")
    assert normalize.status_code == 409, normalize.text
    change = client.put(
        f"/api/templates/{template_id}/compliance-preset",
        json={"preset_id": preset_id},
    )
    assert change.status_code == 409, change.text
    assert _source_ref(postgres_sessions, template_id) == before
    assert created.json()["compliance"] is None


def test_normalize_rejects_template_published_before_lock(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
    tmp_path: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.modules.templates import mode_b_compliance

    with postgres_sessions.begin() as db:
        preset_id = _preset(db, owner, name="NĐ 30 Đua", core=PRESET_CORE)
    created = _upload(client, sample_docx(), preset_id)
    template_id = int(created["id"])
    before = _source_ref(postgres_sessions, template_id)

    real_normalize = mode_b_compliance.normalize_docx_page_and_font

    def publish_then_normalize(*args: Any, **kwargs: Any) -> bytes:
        result = real_normalize(*args, **kwargs)
        # Simulate another session publishing between tx #1 and tx #2.
        with postgres_sessions.begin() as other_db:
            target = other_db.get(DocumentTemplate, template_id)
            assert target is not None
            target.status = "published"
        return result

    monkeypatch.setattr(mode_b_compliance, "normalize_docx_page_and_font", publish_then_normalize)
    with (
        postgres_sessions() as db,
        pytest.raises(mode_b_compliance.ModeBComplianceError) as exc_info,
    ):
        mode_b_compliance.normalize_uploaded_page_font(
            db, owner.id, tmp_path / "storage", template_id
        )

    assert exc_info.value.status_code == 409
    assert _source_ref(postgres_sessions, template_id) == before
