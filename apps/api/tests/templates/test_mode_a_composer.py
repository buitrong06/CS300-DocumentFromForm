"""Mode A structured composition: outline, auto-accept, and blank DOCX download."""

from __future__ import annotations

from io import BytesIO
from typing import Any
from zipfile import ZipFile

import pytest
from docx import Document
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import DocumentTemplate, FormattingPreset, User
from app.core.seed import load_preset_example_yaml
from app.modules.templates.composition import (
    BlockToggleSpec,
    BodyFieldItem,
    BodyFixedItem,
    BodySectionSpec,
    ComposerFieldType,
    HeadingStyle,
    PresetTemplateComposition,
    parse_body_sections,
)
from app.modules.templates.lifecycle import (
    TemplatePublishError,
    _require_org_constants,
    build_supported_preset_docx,
)
from app.modules.templates.preset_skeletons import build_plan

PRESET = load_preset_example_yaml()
ORG = {"issuing_org": "TRƯỜNG X", "signer_title": "HIỆU TRƯỞNG"}
STARTER_KEYS = ("quyet_dinh", "ke_hoach", "bao_cao", "thong_bao", "to_trinh", "cong_van")


def _sections(key: str) -> list[BodySectionSpec]:
    types = PRESET["document_types"]
    if key in types:
        return parse_body_sections(types[key].get("default_body_sections"))
    variants = types["van_ban_co_ten_loai"]["variants"]
    return parse_body_sections(variants[key].get("default_body_sections"))


def _field(key: str, label: str, field_type: ComposerFieldType = "long_text") -> BodyFieldItem:
    return BodyFieldItem(kind="field", key=key, label=label, field_type=field_type)


def _section(section_id: str, title: str, *items: BodyFieldItem | BodyFixedItem) -> BodySectionSpec:
    return BodySectionSpec(id=section_id, title=title, items=list(items))


def _composition(
    *sections: BodySectionSpec, heading: HeadingStyle = "dieu"
) -> PresetTemplateComposition:
    return PresetTemplateComposition(
        heading_style=heading,
        body_sections=list(sections),
    )


def _save_preset(postgres_sessions: sessionmaker[Session], owner: User) -> int:
    with postgres_sessions.begin() as db:
        preset = FormattingPreset(
            slug=f"composer-{owner.id}",
            version=1,
            name="Composer",
            is_builtin=False,
            status="published",
            core=PRESET["core"],
            advanced=PRESET["advanced"],
            document_types=PRESET["document_types"],
            created_by=owner.id,
        )
        db.add(preset)
        db.flush()
        return preset.id


def _texts(source: bytes) -> list[str]:
    return [paragraph.text for paragraph in Document(BytesIO(source)).paragraphs]


def _document_xml(source: bytes) -> str:
    with ZipFile(BytesIO(source)) as archive:
        return archive.read("word/document.xml").decode("utf-8")


def test_omitted_composition_keeps_the_existing_to_trinh_plan() -> None:
    plan = build_plan(
        "to_trinh",
        ORG,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )

    proposal_keys = [
        field.key
        for field in plan.fields
        if field.key in {"noi_dung_de_xuat", "kinh_phi_du_kien"}
    ]
    assert proposal_keys == ["noi_dung_de_xuat", "kinh_phi_du_kien"]


def test_yaml_starters_have_one_field_in_each_section() -> None:
    for key in STARTER_KEYS:
        sections = _sections(key)
        assert sections, key
        for section in sections:
            fields = [item for item in section.items if item.kind == "field"]
            assert len(fields) == 1, key


def test_build_plan_uses_composition_for_order_add_and_remove() -> None:
    first = _composition(
        _section("sau", "Sau", _field("sau", "Sau")),
        _section("truoc", "Trước", _field("truoc", "Trước")),
    )
    added = _composition(
        _section(
            "sau",
            "Sau",
            BodyFixedItem(kind="fixed", text="Đoạn khóa."),
            _field("sau", "Sau"),
        ),
        _section("truoc", "Trước", _field("truoc", "Trước")),
        _section("them", "Thêm", _field("them", "Thêm")),
    )
    removed = _composition(_section("truoc", "Trước", _field("truoc", "Trước")))

    original_source = build_supported_preset_docx(
        "quyet_dinh",
        ORG,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
        composition=first,
    )
    extra_source = build_supported_preset_docx(
        "quyet_dinh",
        ORG,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
        composition=added,
    )
    removed_source = build_supported_preset_docx(
        "quyet_dinh",
        ORG,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
        composition=removed,
    )
    original = _texts(original_source)
    without_sau = _texts(removed_source)

    original_xml = _document_xml(original_source)
    extra_xml = _document_xml(extra_source)
    removed_xml = _document_xml(removed_source)
    assert original.index("Điều 1. Sau") < original.index("Điều 2. Trước")
    assert "docfill_field_sau_" in original_xml and "docfill_field_truoc_" in original_xml
    assert extra_xml.index("Đoạn khóa.") < extra_xml.index("docfill_field_sau_")
    assert "docfill_field_them_" in extra_xml
    assert "docfill_field_sau_" not in removed_xml
    assert "Điều 1. Trước" in without_sau


def test_fixed_marker_text_does_not_become_a_field() -> None:
    composition = _composition(
        _section(
            "khoa",
            "",
            BodyFixedItem(kind="fixed", text="Khóa {{bi_mat}} và chỗ …"),
            _field("noi_dung_rieng", "Nội dung riêng"),
        ),
        heading="none",
    )
    source = build_supported_preset_docx(
        "thong_bao",
        ORG,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
        composition=composition,
    )
    plan = build_plan(
        "thong_bao",
        ORG,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
        composition=composition,
    )

    assert "bi_mat" not in {field.key for field in plan.fields}
    assert "{{bi_mat}}" not in "\n".join(_texts(source))
    assert "docfill_field_noi_dung_rieng_" in _document_xml(source)
    assert "docfill_field_bi_mat_" not in _document_xml(source)


def test_composed_numeric_field_carries_deterministic_numeric_rules(
    client: TestClient, owner: User, postgres_sessions: sessionmaker[Session]
) -> None:
    preset_id = _save_preset(postgres_sessions, owner)
    composition = _composition(
        _section(
            "chi_phi",
            "Chi phí",
            BodyFieldItem(
                kind="field",
                key="chi_phi",
                label="Chi phí",
                field_type="money",
                minimum=1000,
                maximum=500000,
                decimal_places=0,
            ),
        ),
        heading="none",
    )
    response = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": preset_id,
            "document_type_key": "phu_luc",
            "name": "Phụ lục chi phí",
            "composition": composition.model_dump(mode="json"),
        },
    )

    assert response.status_code == 201, response.text
    candidate = next(
        item for item in response.json()["review"]["candidates"] if item["id"] == "chi_phi"
    )
    assert candidate["rules"]["minimum"] == 1000
    assert candidate["rules"]["maximum"] == 500000
    assert candidate["rules"]["decimal_places"] == 0


def test_absent_can_cu_drops_the_slot_even_on_a_decision() -> None:
    composition = PresetTemplateComposition(can_cu=BlockToggleSpec(mode="absent"))
    plan = build_plan(
        "quyet_dinh",
        ORG,
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
        composition=composition,
    )

    assert "can_cu" not in {field.key for field in plan.fields}
    assert "noi_dung" in {field.key for field in plan.fields}


def test_composition_round_trip_auto_accepts_and_downloads_a_docx(
    client: TestClient, owner: User, postgres_sessions: sessionmaker[Session]
) -> None:
    preset_id = _save_preset(postgres_sessions, owner)
    composition = _composition(
        _section("mot", "Một", _field("muc_mot", "Mục một")),
        _section("hai", "Hai", _field("muc_hai", "Mục hai", "short_text")),
    )
    created = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": preset_id,
            "document_type_key": "quyet_dinh",
            "name": "Quyết định soạn",
            "org_constants": ORG,
            "composition": composition.model_dump(mode="json"),
        },
    )
    assert created.status_code == 201, created.text
    template = created.json()
    assert template["review"]["status"] == "ready"
    assert {item["status"] for item in template["review"]["candidates"]} == {"accepted"}
    assert "muc_mot" in {field["field_key"] for field in template["fields"]}
    assert template["preset_composition"]["body_sections"][0]["id"] == "mot"

    swapped = _composition(
        _section("hai", "Hai", _field("muc_hai", "Mục hai", "short_text")),
        _section("mot", "Một", _field("muc_mot", "Mục một")),
    )
    updated = client.put(
        f"/api/templates/{template['id']}/preset-composition",
        json={"org_constants": ORG, "composition": swapped.model_dump(mode="json")},
    )
    assert updated.status_code == 200, updated.text
    body = updated.json()
    assert body["review"]["revision"] == template["review"]["revision"] + 1
    section_ids = [
        section["id"] for section in body["preset_composition"]["body_sections"]
    ]
    assert section_ids == ["hai", "mot"]
    assert {item["status"] for item in body["review"]["candidates"]} == {"accepted"}
    texts = _texts(client.get(f"/api/templates/{template['id']}/source-docx").content)
    assert texts.index("Điều 1. Hai") < texts.index("Điều 2. Một")

    downloaded = client.get(f"/api/templates/{template['id']}/source-docx")
    assert downloaded.status_code == 200, downloaded.text
    assert downloaded.content.startswith(b"PK")
    assert "attachment" in downloaded.headers["content-disposition"]
    assert downloaded.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )


def test_create_rejects_blank_required_org_constants(
    client: TestClient, owner: User, postgres_sessions: sessionmaker[Session]
) -> None:
    preset_id = _save_preset(postgres_sessions, owner)
    response = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": preset_id,
            "document_type_key": "quyet_dinh",
            "name": "Thiếu chức vụ",
            "org_constants": {"issuing_org": "TRƯỜNG X"},
        },
    )

    assert response.status_code == 422, response.text
    assert "Chức vụ người ký" in response.json()["detail"]


def test_require_org_constants_skips_phu_luc_and_enforces_headered_types() -> None:
    preset = FormattingPreset(
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
    )
    _require_org_constants(preset, "phu_luc", {})
    _require_org_constants(preset, "quyet_dinh", ORG)
    with pytest.raises(TemplatePublishError, match="Cơ quan ban hành"):
        _require_org_constants(preset, "quyet_dinh", {"signer_title": "HIỆU TRƯỞNG"})


def test_phu_luc_template_creates_and_reconfigures_without_org_constants(
    client: TestClient, owner: User, postgres_sessions: sessionmaker[Session]
) -> None:
    preset_id = _save_preset(postgres_sessions, owner)
    created = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": preset_id,
            "document_type_key": "phu_luc",
            "name": "Phụ lục danh sách",
            "org_constants": {},
        },
    )
    assert created.status_code == 201, created.text
    template_id = created.json()["id"]

    composition = _composition(
        _section("bang", "DANH SÁCH", _field("ghi_chu", "Ghi chú", "short_text")),
        heading="muc_la_ma",
    )
    updated = client.put(
        f"/api/templates/{template_id}/preset-composition",
        json={"org_constants": {}, "composition": composition.model_dump(mode="json")},
    )
    assert updated.status_code == 200, updated.text
    assert "ghi_chu" in {field["field_key"] for field in updated.json()["fields"]}


def test_body_money_field_defaults_to_vnd_unless_explicitly_changed_or_cleared() -> None:
    defaulted = BodyFieldItem(kind="field", key="kinh_phi", label="Kinh phí", field_type="money")
    cleared = BodyFieldItem(
        kind="field", key="kinh_phi", label="Kinh phí", field_type="money", currency=None
    )
    usd = BodyFieldItem(
        kind="field", key="kinh_phi", label="Kinh phí", field_type="money", currency="USD"
    )

    assert defaulted.currency == "VND"
    assert cleared.currency is None
    assert BodyFieldItem.model_validate(cleared.model_dump(mode="json")).currency is None
    assert usd.currency == "USD"


def test_update_preset_composition_rejects_template_published_before_lock(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
    tmp_path: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.core.models import FileArtifact
    from app.modules.templates import lifecycle
    from app.modules.templates.lifecycle import UpdatePresetCompositionRequest

    preset_id = _save_preset(postgres_sessions, owner)
    created = client.post(
        "/api/templates/from-preset",
        json={
            "preset_id": preset_id,
            "document_type_key": "phu_luc",
            "name": "Phụ lục đua publish",
            "org_constants": {},
        },
    )
    assert created.status_code == 201, created.text
    template_id = int(created.json()["id"])
    with postgres_sessions() as db:
        row = db.get(DocumentTemplate, template_id)
        assert row is not None and row.source_artifact_id is not None
        artifact = db.get(FileArtifact, row.source_artifact_id)
        assert artifact is not None
        original_key = artifact.storage_key

    real_generate = lifecycle.generate_preset_source

    def publish_then_generate(*args: Any, **kwargs: Any) -> Any:
        result = real_generate(*args, **kwargs)
        # Simulate another session publishing between tx #1 and tx #2.
        with postgres_sessions.begin() as other_db:
            target = other_db.get(DocumentTemplate, template_id)
            assert target is not None
            target.status = "published"
        return result

    monkeypatch.setattr(lifecycle, "generate_preset_source", publish_then_generate)
    composition = _composition(
        _section("bang", "DANH SÁCH", _field("ghi_chu", "Ghi chú", "short_text")),
        heading="muc_la_ma",
    )
    request = UpdatePresetCompositionRequest(org_constants={}, composition=composition)
    with postgres_sessions() as db, pytest.raises(TemplatePublishError, match="Published"):
        lifecycle.update_preset_composition(
            db, owner.id, tmp_path / "storage", template_id, request
        )

    with postgres_sessions() as db:
        saved = db.get(DocumentTemplate, template_id)
        assert saved is not None and saved.source_artifact_id is not None
        saved_artifact = db.get(FileArtifact, saved.source_artifact_id)
        assert saved_artifact is not None
        assert saved_artifact.storage_key == original_key
