from __future__ import annotations

from contextlib import nullcontext
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast

import pytest

from app.core.models import DocumentDraft, TemplateField
from app.modules.drafts.schemas import RenameDraftRequest
from app.modules.drafts.service import (
    DraftConflictError,
    DraftValidationError,
    build_semantic_tasks,
    create_personal_draft,
    parse_semantic_check,
    rename_personal_draft,
    soft_delete_personal_draft,
    validate_payload_fields,
)
from app.modules.llm.schemas import SEMANTIC_CHECK_RESULT_VERSION


def _field(
    key: str,
    field_type: str = "short_text",
    *,
    criteria: list[dict[str, Any]] | None = None,
) -> TemplateField:
    return TemplateField(
        template_id=1,
        field_key=key,
        label=key.upper(),
        field_type=field_type,
        is_required=False,
        automatic_rules=[],
        semantic_criteria=criteria or [],
        choice_options=[],
    )


def test_build_semantic_tasks_dedups_ids_and_skips_non_draft_or_broken_values() -> None:
    fields = [
        _field(
            "noi_dung",
            "long_text",
            criteria=[
                {"id": "c1", "description": "Rõ mục tiêu", "check_at": "draft"},
                {"id": "c1", "description": "Rõ phạm vi"},
                {"id": "c2", "description": "Bỏ qua", "check_at": "publish"},
                {"id": "c3", "description": "   "},
            ],
        ),
        _field("hong", "long_text", criteria=[{"id": "c1", "description": "Lỗi JSON"}]),
        _field("trong", "short_text", criteria=[{"id": "c1", "description": "Trống"}]),
    ]
    tasks = build_semantic_tasks(
        fields,
        {"noi_dung": "Mục tiêu cụ thể", "hong": "{broken", "trong": "   "},
    )

    assert [(t.field_key, t.criterion_id) for t in tasks] == [
        ("noi_dung", "c1"),
        ("noi_dung", "c1_1"),
    ]
    assert build_semantic_tasks(fields, {"noi_dung": "ok"}, field_keys={"trong"}) == []


def test_parse_semantic_check_handles_staleness_and_strips_failed_or_out_of_scope() -> None:
    now = datetime.now(UTC).isoformat()
    base_finding = {
        "field_key": "a",
        "kind": "semantic_criterion",
        "code": "semantic.a.c1",
        "message": "ok",
    }
    draft = DocumentDraft(
        template_id=1,
        owner_id=1,
        title="D",
        is_personal=True,
        field_values={},
        version=3,
        last_check_result={
            "result_version": SEMANTIC_CHECK_RESULT_VERSION,
            "draft_version": 3,
            "cache_key": "k",
            "provider": "null",
            "model": "none",
            "guard_provider": "local",
            "prompt_version": "v1",
            "checked_at": now,
            "findings": [
                {**base_finding, "status": "passed"},
                {**base_finding, "status": "failed"},
                {**base_finding, "field_key": "secret", "status": "warning"},
            ],
            "diagnostics": [],
        },
    )

    parsed = parse_semantic_check(draft, allowed_field_keys={"a"})
    assert parsed is not None
    assert parsed.is_stale is False
    assert parsed.cached is True
    assert [(f.field_key, f.status.value) for f in parsed.findings] == [("a", "passed")]

    draft.version = 4
    stale = parse_semantic_check(draft)
    assert stale is not None and stale.is_stale is True

    draft.last_check_result = {"not": "valid"}
    assert parse_semantic_check(draft) is None


def test_validate_payload_fields_rejects_unknown_keys_and_bad_types() -> None:
    fields = [_field("ngay", "date")]
    with pytest.raises(DraftValidationError, match="Unknown Field keys: la"):
        validate_payload_fields(fields, {"la": "x"})
    with pytest.raises(DraftValidationError, match="YYYY-MM-DD"):
        validate_payload_fields(fields, {"ngay": "31/12/2026"})


class _FakeDb:
    def __init__(self, scalar_result: Any = None, execute_result: Any = None) -> None:
        self._scalar = scalar_result
        self._execute = execute_result
        self.added: list[Any] = []
        self.flushed = False

    def begin(self) -> Any:
        return nullcontext()

    def scalar(self, *_args: Any, **_kwargs: Any) -> Any:
        return self._scalar

    def execute(self, *_args: Any, **_kwargs: Any) -> Any:
        return SimpleNamespace(one_or_none=lambda: self._execute)

    def add(self, obj: Any) -> None:
        self.added.append(obj)

    def flush(self) -> None:
        self.flushed = True


def test_create_personal_draft_returns_none_when_template_unavailable() -> None:
    db = _FakeDb(scalar_result=None)
    assert create_personal_draft(cast(Any, db), owner_id=1, template_id=9, title="Test") is None
    assert db.added == []

    ok_db = _FakeDb(scalar_result=SimpleNamespace(id=7))
    created = create_personal_draft(cast(Any, ok_db), owner_id=1, template_id=7, title="Đơn mới")
    assert created is not None
    assert created.is_personal is True
    assert created.version == 1
    assert ok_db.flushed is True


def test_rename_and_soft_delete_personal_draft_isolated() -> None:
    now = datetime.now(UTC)
    draft = SimpleNamespace(
        id=5,
        template_id=7,
        title="Cũ",
        version=2,
        created_at=now,
        updated_at=now,
        deleted_at=None,
    )
    conflict_db = _FakeDb(execute_result=(draft, "Mẫu"))
    with pytest.raises(DraftConflictError):
        rename_personal_draft(
            cast(Any, conflict_db),
            owner_id=1,
            draft_id=5,
            payload=RenameDraftRequest(title="Mới", expected_version=1),
        )

    rename_db = _FakeDb(execute_result=(draft, "Mẫu"))
    summary = rename_personal_draft(
        cast(Any, rename_db),
        owner_id=1,
        draft_id=5,
        payload=RenameDraftRequest(title="Mới", expected_version=2),
    )
    assert summary is not None and summary.title == "Mới" and summary.version == 3

    miss_db = _FakeDb(scalar_result=None)
    assert soft_delete_personal_draft(cast(Any, miss_db), owner_id=2, draft_id=5) is False

    del_db = _FakeDb(scalar_result=draft)
    assert soft_delete_personal_draft(cast(Any, del_db), owner_id=1, draft_id=5) is True
    assert draft.deleted_at is not None
