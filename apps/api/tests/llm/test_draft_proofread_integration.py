from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.models import DocumentDraft, TemplateField
from app.main import app
from app.modules.auth.dependencies import get_current_user_id
from app.modules.drafts import service as drafts_service
from app.modules.drafts.rich_text import extract_editable_text
from app.modules.drafts.schemas import CorrectionSuggestionsRequest, CorrectionSuggestionsView
from app.modules.drafts.service import (
    AccessibleDraft,
    build_proofread_tasks,
    run_draft_correction_suggestions,
)
from app.modules.llm.adapters.null import NullInjectionGuard, NullProofreader
from app.modules.llm.config_loader import LLMConfigRegistry
from app.modules.llm.dependencies import get_proofreading_service
from app.modules.llm.proofread_service import ProofreadingService
from app.modules.llm.schemas import ProofreadFieldTask, ProofreadProviderResult, RenderedPrompt
from app.modules.tasks.scope import TaskFieldScopeSet


def _make_field(
    field_id: int,
    field_key: str,
    label: str,
    field_type: str,
    automatic_rules: list[dict[str, Any]] | None = None,
) -> TemplateField:
    return cast(
        TemplateField,
        SimpleNamespace(
            id=field_id,
            field_key=field_key,
            label=label,
            field_type=field_type,
            automatic_rules=automatic_rules or [],
        ),
    )


class FakeSession:
    def __init__(self, draft: Any, *, bump_version_on_second_read: bool = False) -> None:
        self.draft = draft
        self.in_tx = False
        self.tx_count = 0
        self._bump = bump_version_on_second_read

    @contextmanager
    def begin(self) -> Iterator[None]:
        self.in_tx = True
        self.tx_count += 1
        try:
            yield
        finally:
            self.in_tx = False

    def scalar(self, stmt: object) -> Any:
        del stmt
        if self._bump and self.tx_count == 2:
            return self.draft.version + 1
        return self.draft.version


class AssertingProofreader:
    def __init__(self, assert_cb: Any) -> None:
        self._assert_cb = assert_cb
        self.seen_keys: list[str] = []

    @property
    def provider(self) -> str:
        return "fake_llm"

    @property
    def model(self) -> str:
        return "fake-model"

    def proofread(
        self,
        prompt: RenderedPrompt,
        tasks: list[ProofreadFieldTask],
    ) -> ProofreadProviderResult:
        del prompt
        self._assert_cb()
        self.seen_keys.extend(t.field_key for t in tasks)
        return ProofreadProviderResult(provider=self.provider, model=self.model)


def test_extract_editable_text_omits_synthetic_list_markers() -> None:
    tiptap_json = json.dumps(
        {
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [
                        {"type": "text", "text": "Kính gữi ", "marks": [{"type": "bold"}]},
                        {"type": "text", "text": "Ban Giám hiệu."},
                    ],
                },
                {
                    "type": "bulletList",
                    "content": [
                        {
                            "type": "listItem",
                            "content": [
                                {
                                    "type": "paragraph",
                                    "content": [{"type": "text", "text": "Kinh phí  5000000đ."}],
                                }
                            ],
                        }
                    ],
                },
            ],
        },
        ensure_ascii=False,
    )
    editable = extract_editable_text("long_text", tiptap_json)
    assert editable == "Kính gữi Ban Giám hiệu.\nKinh phí  5000000đ."
    assert "• " not in editable


def test_build_proofread_tasks_filters_types_and_resolves_can_cu_rule() -> None:
    fields = [
        _make_field(
            1,
            "can_cu",
            "Căn cứ",
            "long_text",
            [{"rule_type": "format", "value": "can_cu"}],
        ),
        _make_field(2, "theo_de_nghi", "Theo đề nghị", "short_text"),
        _make_field(3, "ngay_ban_hanh", "Ngày ban hành", "date"),
        _make_field(4, "so_tien", "Số tiền", "amount_of_money"),
    ]
    tasks = build_proofread_tasks(
        fields,
        {
            "can_cu": "Nghị quyết số 01",
            "theo_de_nghi": "Trưởng phòng Đào tạo",
            "ngay_ban_hanh": "2026-03-05",
            "so_tien": "5000000",
        },
    )
    assert [t.field_key for t in tasks] == ["can_cu", "theo_de_nghi"]
    assert tasks[0].format_rules == ["can_cu:semicolon_end"]


def test_run_draft_correction_suggestions_enforces_scope_tx_and_immutability(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fields = [
        _make_field(10, "editable_text", "Nội dung", "long_text"),
        _make_field(20, "readonly_text", "Bối cảnh chỉ đọc", "short_text"),
    ]
    original_values = {
        "editable_text": "Tổ chức  hội nghị ngày 5 tháng 2 năm 2026.",
        "readonly_text": "Kính gữi  không được phép lộ ra.",
    }
    draft = SimpleNamespace(
        id=11,
        version=4,
        field_values=dict(original_values),
        last_check_result={"existing": "uc-a07-cache"},
    )
    scope = TaskFieldScopeSet(
        is_scoped=True,
        editable_field_ids=frozenset({10}),
        editable_field_keys=frozenset({"editable_text"}),
        readonly_field_ids=frozenset({20}),
        readonly_field_keys=frozenset({"readonly_text"}),
        field_access=(),
    )
    accessible = AccessibleDraft(
        draft=cast(DocumentDraft, draft),
        template=cast(Any, SimpleNamespace(id=50)),
        task=None,
        assignment=None,
        scope=scope,
    )
    fake_db = FakeSession(draft)
    proofreader = AssertingProofreader(assert_cb=lambda: _assert_not_in_tx(fake_db))
    service = ProofreadingService(
        registry=LLMConfigRegistry(),
        proofreader=proofreader,
        injection_guard=NullInjectionGuard(),
    )

    monkeypatch.setattr(drafts_service, "resolve_accessible_draft", lambda *a, **k: accessible)
    monkeypatch.setattr(drafts_service, "fields_for_template", lambda *a, **k: fields)

    result = run_draft_correction_suggestions(
        cast(Session, fake_db),
        owner_id=1,
        draft_id=11,
        payload=CorrectionSuggestionsRequest(),
        proofreading_service=service,
    )
    assert result is not None
    assert result.draft_version == 4
    assert result.is_stale is False
    assert proofreader.seen_keys == ["editable_text"]
    assert all(s.field_key == "editable_text" for s in result.suggestions)
    assert len(result.suggestions) == 2

    # UC-A08 A2: Draft values, version, and UC-A07 cache are untouched.
    assert draft.field_values == original_values
    assert draft.version == 4
    assert draft.last_check_result == {"existing": "uc-a07-cache"}

    # Concurrent edit during proofreading marks response stale.
    stale_db = FakeSession(draft, bump_version_on_second_read=True)
    stale_res = run_draft_correction_suggestions(
        cast(Session, stale_db),
        owner_id=1,
        draft_id=11,
        payload=CorrectionSuggestionsRequest(),
        proofreading_service=ProofreadingService(
            registry=LLMConfigRegistry(),
            proofreader=NullProofreader(),
            injection_guard=NullInjectionGuard(),
        ),
    )
    assert stale_res is not None
    assert stale_res.is_stale is True


def _assert_not_in_tx(fake_db: FakeSession) -> None:
    assert fake_db.in_tx is False


def test_correction_suggestions_router_handles_200_and_404(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    expected = CorrectionSuggestionsView(
        draft_version=2,
        provider="disabled",
        model="none",
        guard_provider="disabled",
        prompt_version="1.0.0",
        checked_at=datetime.now(UTC),
        suggestions=[],
        diagnostics=[],
        is_stale=False,
    )
    fake_svc = ProofreadingService(
        registry=LLMConfigRegistry(),
        proofreader=NullProofreader(),
        injection_guard=NullInjectionGuard(),
    )
    monkeypatch.setattr(
        "app.modules.drafts.router.run_draft_correction_suggestions",
        lambda db, owner_id, draft_id, payload, svc: expected if draft_id == 42 else None,
    )
    app.dependency_overrides[get_proofreading_service] = lambda: fake_svc
    app.dependency_overrides[get_current_user_id] = lambda: 1
    app.dependency_overrides[get_db] = lambda: cast(Session, SimpleNamespace())
    try:
        client = TestClient(app)
        ok = client.post("/api/drafts/42/correction-suggestions", json={})
        assert ok.status_code == 200
        assert ok.json()["draft_version"] == 2

        missing = client.post("/api/drafts/999/correction-suggestions", json={})
        assert missing.status_code == 404
    finally:
        app.dependency_overrides.pop(get_proofreading_service, None)
        app.dependency_overrides.pop(get_current_user_id, None)
        app.dependency_overrides.pop(get_db, None)
