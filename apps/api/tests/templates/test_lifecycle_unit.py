from __future__ import annotations

from contextlib import nullcontext
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any, cast

import pytest

from app.modules.templates import lifecycle
from app.modules.templates.schemas import (
    CandidateStatus,
    ChoiceOption,
    DetectionMethod,
    FieldCandidate,
    FieldType,
    FormGeneration,
    SourceLocation,
)


def _candidate(
    cid: str,
    field_type: FieldType = FieldType.SHORT_TEXT,
    *,
    status: CandidateStatus = CandidateStatus.ACCEPTED,
    methods: list[DetectionMethod] | None = None,
    options: list[ChoiceOption] | None = None,
) -> FieldCandidate:
    return FieldCandidate(
        id=cid,
        label=cid,
        type=field_type,
        status=status,
        occurrences=[
            SourceLocation(block_id="p0", start=0, end=1, path="body/p[0]", excerpt=cid)
        ],
        methods=methods or [DetectionMethod.MARKER],
        options=options or [],
        confidence=1.0,
    )


def _generation(
    candidates: list[FieldCandidate], *, status: str = "ready"
) -> FormGeneration:
    return FormGeneration(
        id="gen-1",
        filename="t.docx",
        sha256="a" * 64,
        status=status,
        revision=1,
        candidates=candidates,
    )


def test_sample_fill_values_covers_all_field_types() -> None:
    values = lifecycle._sample_fill_values(
        [
            _candidate("chk", methods=[DetectionMethod.CHECKBOX]),
            _candidate("dt", FieldType.DATE),
            _candidate("num", FieldType.NUMBER),
            _candidate("money", FieldType.MONEY),
            _candidate("sel", FieldType.CHOICE, options=[ChoiceOption(value="a", label="A")]),
            _candidate("long", FieldType.LONG_TEXT),
            _candidate("txt", FieldType.SHORT_TEXT),
        ]
    )

    assert values["chk"] == "checked"
    assert values["dt"] == "2026-01-15"
    assert values["num"] == "1000"
    assert values["money"] == "1000"
    assert values["sel"] == "a"
    assert '"type":"doc"' in values["long"]
    assert values["txt"] == "x"


def test_validate_reviewed_fields_rejects_incomplete_empty_or_duplicate_ids(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    template = SimpleNamespace()
    artifact = SimpleNamespace()

    monkeypatch.setattr(lifecycle, "generation_from_template", lambda *_: None)
    with pytest.raises(lifecycle.TemplatePublishError, match="no reviewed"):
        lifecycle._validate_reviewed_fields(cast(Any, template), cast(Any, artifact))

    monkeypatch.setattr(
        lifecycle,
        "generation_from_template",
        lambda *_: _generation([_candidate("a", status=CandidateStatus.PROPOSED)]),
    )
    with pytest.raises(lifecycle.TemplatePublishError, match="Review every"):
        lifecycle._validate_reviewed_fields(cast(Any, template), cast(Any, artifact))

    monkeypatch.setattr(
        lifecycle,
        "generation_from_template",
        lambda *_: _generation([_candidate("a", status=CandidateStatus.REJECTED)]),
    )
    with pytest.raises(lifecycle.TemplatePublishError, match="at least one"):
        lifecycle._validate_reviewed_fields(cast(Any, template), cast(Any, artifact))

    monkeypatch.setattr(
        lifecycle,
        "generation_from_template",
        lambda *_: _generation([_candidate("dup"), _candidate("dup")]),
    )
    with pytest.raises(lifecycle.TemplatePublishError, match="unique"):
        lifecycle._validate_reviewed_fields(cast(Any, template), cast(Any, artifact))


def test_draft_semantic_criteria_resolves_aliases_and_filters_phase() -> None:
    unruled = {
        "semantic_criteria": [
            {"id": "c1", "check_at": "draft", "applies_to": ["noi_dung"]},
            {"id": "c2", "check_at": "draft", "applies_to": ["noi_nhan_item"]},
            {"id": "c3", "check_at": "draft", "applies_to": ["trich_yeu"]},
            {"id": "c4", "check_at": "publish", "applies_to": ["noi_dung"]},
        ]
    }
    assert [c["id"] for c in lifecycle._draft_semantic_criteria(unruled, "noi_dung_de_xuat")] == [
        "c1"
    ]
    assert [c["id"] for c in lifecycle._draft_semantic_criteria(unruled, "noi_nhan")] == ["c2"]
    assert [c["id"] for c in lifecycle._draft_semantic_criteria(unruled, "trich_yeu_cong_van")] == [
        "c3"
    ]


def test_template_summary_uses_newest_timestamp() -> None:
    base = datetime(2026, 12, 1, tzinfo=UTC)
    template = SimpleNamespace(
        id=1,
        name="Mẫu",
        version=1,
        status="published",
        source_type="preset",
        created_at=base,
        published_at=base + timedelta(days=2),
    )

    assert lifecycle.template_summary(cast(Any, template)).updated_at == base + timedelta(days=2)
    assert lifecycle.template_summary(
        cast(Any, template), latest_draft_at=base + timedelta(days=5)
    ).updated_at == base + timedelta(days=5)


def test_publish_template_rejects_one_off_personal_document(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = SimpleNamespace(begin=lambda: nullcontext())
    template = SimpleNamespace(is_one_off=True, status="draft")
    monkeypatch.setattr(
        lifecycle, "owned_template", lambda *_a, **_k: (template, SimpleNamespace())
    )

    with pytest.raises(lifecycle.TemplatePublishError, match="One-off personal documents"):
        lifecycle.publish_template(cast(Any, db), owner_id=1, template_id=7)
