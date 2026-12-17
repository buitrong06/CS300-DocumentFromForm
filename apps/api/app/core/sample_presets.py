"""Sample FormattingPresets (docs/analysis-and-design/sample_presets/*.yaml) for the library.

Each file extends the built-in ND30 preset and lists only what differs. Loading is idempotent and
optional; it is not part of the baseline seed.
"""

from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path
from typing import Any

import yaml
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import REPO_ROOT
from app.core.db import SessionLocal
from app.core.models import FormattingPreset
from app.modules.presets.service import PresetRequestError, merge_blocks, validate_blocks
from app.modules.templates.lifecycle import apply_preset_field_defaults, build_supported_preset_docx
from app.modules.templates.schemas import CandidateStatus, FillRequest
from app.modules.templates.services.docx_analyzer import DocxAnalyzer
from app.modules.templates.services.docx_filler import DocxFiller

SAMPLE_DIR = REPO_ROOT / "docs" / "analysis-and-design" / "sample_presets"
BASE_SLUG = "nd30-2020"
SAMPLE_CONSTANTS = {
    "governing_org": "ĐẠI HỌC QUỐC GIA TP. HỒ CHÍ MINH",
    "issuing_org": "TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN",
    "place": "Thành phố Hồ Chí Minh",
    "signer_title": "HIỆU TRƯỞNG",
}


def _mapping(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def load_sample_files(directory: Path = SAMPLE_DIR) -> list[dict[str, Any]]:
    samples: list[dict[str, Any]] = []
    for path in sorted(directory.glob("*.yaml")):
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or not _mapping(data.get("meta")).get("id"):
            raise ValueError(f"{path.name}: expected a mapping with meta.id")
        samples.append(data)
    return samples


def _merge_roles(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    """Attribute-level merge per role: a sample only lists the attributes it changes."""
    merged = copy.deepcopy(base)
    for role, values in override.items():
        if isinstance(values, dict):
            merged[role] = {**_mapping(merged.get(role)), **values}
        else:
            merged[role] = copy.deepcopy(values)
    return merged


def _drop_null_attributes(roles: dict[str, Any]) -> dict[str, Any]:
    """Drop null attributes so ``rule_below: null`` clears an inherited rule.

    Empty strings stay. ``fixed_text: ""`` is an explicit blank, not a deletion.
    """
    cleaned: dict[str, Any] = {}
    for role, values in roles.items():
        if isinstance(values, dict):
            cleaned[role] = {key: item for key, item in values.items() if item is not None}
        else:
            cleaned[role] = copy.deepcopy(values)
    return cleaned


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    """Merge nested mappings attribute by attribute. Other values replace the base."""
    merged = copy.deepcopy(base)
    for key, value in override.items():
        current = merged.get(key)
        if isinstance(current, dict) and isinstance(value, dict):
            merged[key] = _deep_merge(current, value)
        else:
            merged[key] = copy.deepcopy(value)
    return merged


def resolve_sample(sample: dict[str, Any], base: FormattingPreset) -> dict[str, Any]:
    """Overlay one sample file on the base preset and return the preset blocks."""
    core = _mapping(sample.get("core"))
    advanced = _mapping(sample.get("advanced"))
    base_core = _mapping(base.core)
    base_advanced = _mapping(base.advanced)
    merged_core = {
        "page": {
            **_mapping(base_core.get("page")),
            **{k: v for k, v in _mapping(core.get("page")).items() if k != "margin"},
            "margin": {
                **_mapping(_mapping(base_core.get("page")).get("margin")),
                **_mapping(_mapping(core.get("page")).get("margin")),
            },
        },
        "font": {**_mapping(base_core.get("font")), **_mapping(core.get("font"))},
        "styles": _merge_roles(_mapping(base_core.get("styles")), _mapping(core.get("styles"))),
    }
    merged_advanced: dict[str, Any] = {}
    for key, value in advanced.items():
        existing = _mapping(base_advanced.get(key))
        merged = _merge_roles(existing, _mapping(value))
        if key == "decorations":
            merged = _drop_null_attributes(merged)
        merged_advanced[key] = merged
    meta = _mapping(sample.get("meta"))
    provenance = _mapping(meta.get("provenance"))
    evidence: dict[str, Any] = {
        "source": {
            "kind": provenance.get("kind", "convention"),
            "ref": {"section": str(provenance.get("note", ""))},
            "locator": "sample_presets",
            "quote": "",
            "confidence": 1.0,
            "extracted_by": "human",
            "review": "accepted",
        }
    }
    sample_evidence = _mapping(sample.get("evidence"))
    if sample_evidence:
        evidence.update(sample_evidence)
    blocks = merge_blocks(base, merged_core, merged_advanced, evidence)
    document_types = blocks.document_types
    sample_types = sample.get("document_types")
    if isinstance(sample_types, dict) and sample_types:
        document_types = _deep_merge(_mapping(document_types), sample_types)
    issues = validate_blocks(blocks.core, blocks.advanced)
    if issues:
        raise PresetRequestError(issues)
    return {
        "core": blocks.core,
        "advanced": blocks.advanced,
        "document_types": document_types,
        "unruled": blocks.unruled,
        "evidence": blocks.evidence,
    }


def seed_sample_presets(session: Session) -> list[FormattingPreset]:
    """Add the sample presets as built-in library entries; existing slugs are left alone."""
    base = session.scalar(
        select(FormattingPreset).where(
            FormattingPreset.slug == BASE_SLUG, FormattingPreset.is_builtin.is_(True)
        )
    )
    if base is None:
        raise RuntimeError("Seed the baseline data first: the built-in nd30-2020 preset is missing")
    created: list[FormattingPreset] = []
    for sample in load_sample_files():
        meta = _mapping(sample.get("meta"))
        slug = str(meta["id"])
        exists = session.scalar(
            select(FormattingPreset.id).where(
                FormattingPreset.slug == slug, FormattingPreset.version == 1
            )
        )
        if exists is not None:
            continue
        blocks = resolve_sample(sample, base)
        preset = FormattingPreset(
            slug=slug,
            version=1,
            name=str(meta.get("name", slug)),
            is_builtin=True,
            parent_preset_id=base.id,
            status="published",
            created_by=base.created_by,
            **blocks,
        )
        session.add(preset)
        created.append(preset)
    session.flush()
    return created


DEMO_FIELDS = {
    "so_ky_hieu": "05/QĐ-ĐHKHTN",
    "dia_danh": "Thành phố Hồ Chí Minh",
    "ngay_ban_hanh": "2026-03-05",
    "trich_yeu": "bổ nhiệm Trưởng phòng Đào tạo",
    "tham_quyen_ban_hanh": "HIỆU TRƯỞNG TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN",
    "theo_de_nghi": "Trưởng phòng Tổ chức - Hành chính",
    "ho_ten": "Nguyễn Văn A",
}
DEMO_LINES = {
    "can_cu": ["Luật Giáo dục đại học;", "Điều lệ trường đại học."],
    "noi_dung": [
        "Điều 1. Bổ nhiệm ông Trần Văn B giữ chức vụ Trưởng phòng Đào tạo kể từ ngày ký.",
        "Điều 2. Các ông bà trưởng đơn vị liên quan chịu trách nhiệm thi hành quyết định này.",
    ],
    "noi_nhan": ["- Như Điều 2;", "- Lưu: VT, TCHC."],
}


def _rich(lines: list[str]) -> str:
    return json.dumps(
        {
            "type": "doc",
            "content": [
                {"type": "paragraph", "content": [{"type": "text", "text": line}]} for line in lines
            ],
        }
    )


def render_demo_docx(blocks: dict[str, Any], document_type_key: str = "quyet_dinh") -> bytes:
    """A filled sample Quyết định in the preset's format, for trying the DOCX import."""
    source = build_supported_preset_docx(
        document_type_key,
        SAMPLE_CONSTANTS,
        core=blocks["core"],
        advanced=blocks["advanced"],
        document_types=blocks["document_types"],
    )
    generation = apply_preset_field_defaults(
        DocxAnalyzer().analyze(source, "demo.docx"),
        document_type_key,
        org_constants=SAMPLE_CONSTANTS,
        advanced=blocks["advanced"],
        document_types=blocks["document_types"],
    )
    for candidate in generation.candidates:
        candidate.status = CandidateStatus.ACCEPTED
    values = {**DEMO_FIELDS, **{key: _rich(lines) for key, lines in DEMO_LINES.items()}}
    accepted = {candidate.id for candidate in generation.candidates}
    values = {key: value for key, value in values.items() if key in accepted}
    return DocxFiller().fill(source, generation, FillRequest(values=values))


def main() -> None:
    parser = argparse.ArgumentParser(description="Add the sample presets to the preset library")
    parser.add_argument("--docx-dir", type=Path, help="also write one filled Quyết định per preset")
    arguments = parser.parse_args()
    with SessionLocal() as session, session.begin():
        created = seed_sample_presets(session)
        print(
            "Added sample presets:", [preset.slug for preset in created] or "none (already present)"
        )
        if arguments.docx_dir:
            base = session.scalar(
                select(FormattingPreset).where(FormattingPreset.slug == BASE_SLUG)
            )
            assert base is not None
            arguments.docx_dir.mkdir(parents=True, exist_ok=True)
            for sample in load_sample_files():
                slug = str(_mapping(sample["meta"])["id"])
                target = arguments.docx_dir / f"quyet-dinh-{slug}.docx"
                target.write_bytes(render_demo_docx(resolve_sample(sample, base)))
                print("Wrote", target)


if __name__ == "__main__":
    main()
