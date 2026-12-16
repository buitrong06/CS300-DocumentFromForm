"""The sample presets extend ND30, stay valid, build every document type and survive import."""

from io import BytesIO
from typing import Any

import pytest
from docx import Document
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import FormattingPreset, User
from app.core.sample_presets import (
    load_sample_files,
    render_demo_docx,
    resolve_sample,
    seed_sample_presets,
)
from app.core.seed import load_preset_example_yaml
from app.modules.presets.importer import analyze_preset_docx
from app.modules.presets.service import validate_blocks
from app.modules.templates.lifecycle import build_supported_preset_docx
from app.modules.templates.preset_skeletons import preset_type_keys

PRESET = load_preset_example_yaml()
SAMPLES = {sample["meta"]["id"]: sample for sample in load_sample_files()}


def base_preset(owner_id: int) -> FormattingPreset:
    return FormattingPreset(
        id=1,
        slug="nd30-2020",
        version=1,
        name="ND30",
        is_builtin=True,
        status="published",
        core=PRESET["core"],
        advanced=PRESET["advanced"],
        document_types=PRESET["document_types"],
        unruled=PRESET["unruled"],
        created_by=owner_id,
    )


def test_samples_each_extend_nd30() -> None:
    assert sorted(SAMPLES) == [
        "doan-tncs-hcm",
        "kiem-thu-kho-ngang",
        "nd30-co-nho",
        "nd30-le-rong",
        "noi-bo-khoa",
    ]
    assert all(sample["meta"]["extends"] == "nd30-2020" for sample in SAMPLES.values())
    assert all(
        sample["meta"]["provenance"]["kind"] in {"regulation", "convention"}
        for sample in SAMPLES.values()
    )


@pytest.mark.parametrize("slug", sorted(SAMPLES))
def test_every_sample_is_valid_and_builds_every_nd30_document_type(slug: str) -> None:
    blocks = resolve_sample(SAMPLES[slug], base_preset(1))

    assert validate_blocks(blocks["core"], blocks["advanced"]) == []
    keys = preset_type_keys(blocks["document_types"])
    assert len(keys) == 20
    for key in keys:
        build_supported_preset_docx(
            key,
            {"issuing_org": "TRƯỜNG X"},
            core=blocks["core"],
            advanced=blocks["advanced"],
            document_types=blocks["document_types"],
        )


def test_samples_override_only_what_they_declare() -> None:
    small = resolve_sample(SAMPLES["nd30-co-nho"], base_preset(1))
    wide = resolve_sample(SAMPLES["nd30-le-rong"], base_preset(1))
    internal = resolve_sample(SAMPLES["noi-bo-khoa"], base_preset(1))
    landscape = resolve_sample(SAMPLES["kiem-thu-kho-ngang"], base_preset(1))

    assert small["core"]["styles"]["body"]["size"] == 13
    assert small["core"]["styles"]["body"]["align"] == "justify", "other attributes are inherited"
    assert small["advanced"]["styles"]["phu_luc_title"]["size"] == 13
    assert wide["core"]["page"]["margin"] == {"top": 25, "bottom": 25, "left": 35, "right": 20}
    assert wide["core"]["styles"]["body"]["line_spacing"] == 1.5
    assert internal["core"]["font"]["family"] == "Arial"
    assert internal["advanced"]["layout"]["header"]["type"] == "borderless_table"
    assert internal["advanced"]["layout"]["header"]["columns"] == [0.38, 0.62]
    assert landscape["core"]["page"]["orientation"] == "landscape"
    assert small["evidence"]["source"]["kind"] == "regulation"
    assert internal["evidence"]["source"]["kind"] == "convention"
    assert small["document_types"] == PRESET["document_types"]
    assert wide["document_types"] == PRESET["document_types"]
    assert internal["document_types"] == PRESET["document_types"]
    assert landscape["document_types"] == PRESET["document_types"]


def _docx_text(payload: bytes) -> str:
    document = Document(BytesIO(payload))
    parts = [paragraph.text for paragraph in document.paragraphs]
    for table in document.tables:
        for row in table.rows:
            for cell in row.cells:
                parts.append(cell.text)
    return "\n".join(parts)


def test_doan_preset_draws_the_doan_header_and_imports_page_metrics() -> None:
    blocks = resolve_sample(SAMPLES["doan-tncs-hcm"], base_preset(1))
    styles = blocks["core"]["styles"]
    decorations = blocks["advanced"]["decorations"]

    assert blocks["core"]["page"]["margin"]["right"] == 20
    assert blocks["advanced"]["document_number"]["style"] == "doan"
    assert styles["quoc_hieu"]["fixed_text"] == "ĐOÀN TNCS HỒ CHÍ MINH"
    assert styles["tieu_ngu"]["fixed_text"] == ""
    assert blocks["document_types"]["cong_van"]["abbr"] == "CV"
    variants = blocks["document_types"]["van_ban_co_ten_loai"]["variants"]
    assert variants["quy_dinh"]["abbr"] == "QĐ"
    assert variants["chi_thi"]["abbr"] == "CT"
    assert blocks["document_types"]["quyet_dinh"]["abbr"] == "QĐ"
    assert decorations["co_quan_ban_hanh"]["symbol_below"]["text"] == "***"
    assert "rule_below" not in decorations["co_quan_ban_hanh"]
    assert "rule_below" not in decorations["trich_yeu"]
    assert blocks["advanced"]["text_rules"]["quyen_han"]["allowed_prefixes"] == ["TM."]
    assert blocks["evidence"]["source"]["kind"] == "regulation"
    quoted = [
        entry
        for entry in blocks["evidence"].values()
        if isinstance(entry, dict)
        and str(entry.get("quote") or "").strip()
        and isinstance(entry.get("ref"), dict)
        and str(entry["ref"].get("section") or "").strip()
    ]
    assert quoted
    assert blocks["evidence"]["core.page.margin.right"]["ref"]["section"] == "II.3"

    docx = render_demo_docx(blocks, "quyet_dinh")
    text = _docx_text(docx)
    assert "ĐOÀN TNCS HỒ CHÍ MINH" in text
    assert "***" in text
    assert "Độc lập - Tự do - Hạnh phúc" not in text

    # Demo number 05/QĐ-ĐHKHTN is ND30-shaped, so import is not expected to recover style "doan".
    result = analyze_preset_docx(docx, "doan-tncs-hcm.docx")
    assert result.core["page"]["margin"]["right"] == 20
    assert result.core["font"]["family"] == blocks["core"]["font"]["family"]
    assert result.core["styles"]["body"]["size"] == blocks["core"]["styles"]["body"]["size"]


@pytest.mark.parametrize(
    ("slug", "expected"),
    [
        ("nd30-co-nho", {"size": 13, "line_spacing": 1.15}),
        ("nd30-le-rong", {"size": 14, "line_spacing": 1.5, "first_line_indent": 10}),
        ("noi-bo-khoa", {"size": 12, "line_spacing": 1.3}),
    ],
)
def test_a_filled_sample_document_imports_back_to_the_same_values(
    slug: str, expected: dict[str, Any]
) -> None:
    blocks = resolve_sample(SAMPLES[slug], base_preset(1))
    result = analyze_preset_docx(render_demo_docx(blocks), f"{slug}.docx")

    body = result.core["styles"]["body"]
    assert {key: body[key] for key in expected} == expected
    assert result.core["page"]["margin"] == blocks["core"]["page"]["margin"]
    assert result.core["font"]["family"] == blocks["core"]["font"]["family"]
    assert (
        result.advanced["layout"]["header"]["columns"]
        == blocks["advanced"]["layout"]["header"]["columns"]
    )


def test_the_demo_document_reads_like_a_real_decision() -> None:
    blocks = resolve_sample(SAMPLES["nd30-le-rong"], base_preset(1))
    texts = [p.text for p in Document(BytesIO(render_demo_docx(blocks))).paragraphs]

    assert "Căn cứ Luật Giáo dục đại học;" in texts
    assert any(text.startswith("Điều 2.") for text in texts)


def test_seeding_adds_the_samples_once_and_lists_them_for_everyone(
    client: TestClient, postgres_sessions: sessionmaker[Session], owner: User
) -> None:
    with postgres_sessions.begin() as db:
        db.add(
            FormattingPreset(
                slug="nd30-2020",
                version=1,
                name="ND30",
                is_builtin=True,
                status="published",
                core=PRESET["core"],
                advanced=PRESET["advanced"],
                document_types=PRESET["document_types"],
                unruled=PRESET["unruled"],
                created_by=owner.id,
            )
        )
    with postgres_sessions.begin() as db:
        assert len(seed_sample_presets(db)) == 5
    with postgres_sessions.begin() as db:
        assert seed_sample_presets(db) == []

    names = [item["name"] for item in client.get("/api/presets").json()]
    assert "ND30 - cỡ chữ nhỏ (12/13 pt)" in names and len(names) == 6
    assert "Đoàn TNCS Hồ Chí Minh (Hướng dẫn 29-HD/TWĐTN-VP)" in names
    sample = next(
        item for item in client.get("/api/presets").json() if item["slug"] == "noi-bo-khoa"
    )
    detail = client.get(f"/api/presets/{sample['id']}").json()
    assert detail["font"]["family"] == "Arial" and len(detail["document_types"]) == 20


def test_seeding_without_the_base_preset_explains_what_is_missing(
    postgres_sessions: sessionmaker[Session],
) -> None:
    with postgres_sessions.begin() as db, pytest.raises(RuntimeError, match="nd30-2020"):
        seed_sample_presets(db)
