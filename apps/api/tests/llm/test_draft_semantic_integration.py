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

from app.contracts.validation import (
    FindingKind,
    FindingStatus,
    GateDecision,
    ValidationFinding,
    ValidationResult,
)
from app.core.config import Settings
from app.core.db import get_db
from app.core.models import DocumentDraft, TemplateField
from app.main import app
from app.modules.auth.dependencies import get_current_user_id
from app.modules.drafts import service as drafts_service
from app.modules.drafts.schemas import SemanticCheckRequest, SemanticCheckView
from app.modules.drafts.service import (
    AccessibleDraft,
    build_semantic_tasks,
    run_draft_semantic_check,
)
from app.modules.llm.config_loader import LLMConfigRegistry
from app.modules.llm.dependencies import get_semantic_service
from app.modules.llm.schemas import (
    SEMANTIC_CHECK_RESULT_VERSION,
    GuardBatchResult,
    ProviderVerifyResult,
    RawSemanticAssessment,
    RenderedPrompt,
    SemanticCriterionTask,
)
from app.modules.llm.service import SemanticVerificationService
from app.modules.submissions.service import _merge_cached_semantic_findings
from app.modules.tasks.scope import TaskFieldScopeSet


class FakeGuard:
    @property
    def provider(self) -> str:
        return "disabled"

    @property
    def model(self) -> str:
        return "none"

    def classify(self, fields: dict[str, str], config: object) -> GuardBatchResult:
        del fields, config
        return GuardBatchResult(provider=self.provider, model=self.model)


class RecordingVerifier:
    def __init__(self, *, assert_cb: Any | None = None) -> None:
        self.calls: list[list[SemanticCriterionTask]] = []
        self._assert_cb = assert_cb

    @property
    def provider(self) -> str:
        return "fake_llm"

    @property
    def model(self) -> str:
        return "fake-gemini"

    def verify(
        self,
        prompt: RenderedPrompt,
        tasks: list[SemanticCriterionTask],
    ) -> ProviderVerifyResult:
        del prompt
        if self._assert_cb is not None:
            self._assert_cb()
        self.calls.append(list(tasks))
        assessments = [
            RawSemanticAssessment(
                field_key=task.field_key,
                criterion_id=task.criterion_id,
                verdict="warning",
                message="Thiếu thời gian cụ thể.",
                evidence_quote=task.value[: min(12, len(task.value))],
                confidence=0.9,
            )
            for task in tasks
        ]
        return ProviderVerifyResult(
            assessments=assessments,
            provider=self.provider,
            model=self.model,
        )


class FakeSession:
    def __init__(self, draft: Any, *, bump_version_on_second_read: bool = False) -> None:
        self.draft = draft
        self.in_tx = False
        self.tx_count = 0
        self.flushed = False
        self._bump_on_second = bump_version_on_second_read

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
        if self._bump_on_second and self.tx_count == 2:
            self.draft.version += 1
        return self.draft

    def flush(self) -> None:
        self.flushed = True


def _make_field(
    field_id: int,
    field_key: str,
    label: str,
    field_type: str,
    criteria: list[dict[str, Any]],
) -> TemplateField:
    return cast(
        TemplateField,
        SimpleNamespace(
            id=field_id,
            field_key=field_key,
            label=label,
            field_type=field_type,
            semantic_criteria=criteria,
        ),
    )


def _tiptap_doc(text: str) -> str:
    return json.dumps(
        {
            "type": "doc",
            "content": [{"type": "paragraph", "content": [{"type": "text", "text": text}]}],
        },
        ensure_ascii=False,
    )


def test_settings_to_llm_settings_and_gemini_model_guard() -> None:
    cfg = Settings(
        _env_file=None,
        llm_enabled=True,
        llm_provider="gemini",
        llm_model="gemini-3.5-flash-lite",
        llm_injection_guard_provider="gemini_decision",
        llm_base_url="http://ollama:11434",
        gemini_api_key="test-key",
    )
    llm_cfg = cfg.to_llm_settings()
    assert llm_cfg.llm_enabled is True
    assert llm_cfg.llm_provider == "gemini"
    assert llm_cfg.llm_model == "gemini-3.5-flash-lite"
    assert llm_cfg.llm_injection_guard_provider == "gemini_decision"
    assert llm_cfg.ollama_base_url == "http://ollama:11434"
    assert not hasattr(llm_cfg, "use_guard")

    with pytest.raises(ValueError, match="LLM_MODEL must start with 'gemini-'"):
        Settings(
            _env_file=None,
            llm_enabled=True,
            llm_provider="gemini",
            llm_model="qwen2.5:7b",
        )


def test_build_semantic_tasks_converts_rich_text_filters_and_deduplicates() -> None:
    fields = [
        _make_field(
            1,
            "noi_dung",
            "Nội dung",
            "long_text",
            [
                {"id": "dup", "description": "Tiêu chí 1", "check_at": "draft"},
                {"id": "dup", "description": "Tiêu chí 2"},
                {"id": "skip", "description": "Không chạy draft", "check_at": "export"},
            ],
        ),
        _make_field(
            2,
            "trong",
            "Trường rỗng",
            "short_text",
            [{"id": "c1", "description": "Không gửi field rỗng"}],
        ),
        _make_field(
            3,
            "ngoai_scope",
            "Ngoài scope",
            "short_text",
            [{"id": "c2", "description": "Chỉ kiểm tra nếu trong field_keys"}],
        ),
    ]
    tasks = build_semantic_tasks(
        fields,
        {
            "noi_dung": _tiptap_doc("Nội dung đề xuất hội nghị sinh viên."),
            "trong": "   ",
            "ngoai_scope": "Giá trị",
        },
        field_keys={"noi_dung", "trong"},
    )
    assert [(t.field_key, t.criterion_id) for t in tasks] == [
        ("noi_dung", "dup"),
        ("noi_dung", "dup_1"),
    ]
    assert tasks[0].value == "Nội dung đề xuất hội nghị sinh viên."


def test_run_draft_semantic_check_respects_scope_tx_cache_and_staleness(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fields = [
        _make_field(
            10,
            "editable_field",
            "Nội dung",
            "short_text",
            [{"id": "c1", "description": "Phải rõ đối tượng."}],
        ),
        _make_field(
            20,
            "readonly_field",
            "Chỉ đọc",
            "short_text",
            [{"id": "c2", "description": "Không được gửi."}],
        ),
    ]
    draft = SimpleNamespace(
        id=7,
        version=3,
        field_values={
            "editable_field": "Tổ chức hội thảo sinh viên khoa CNTT.",
            "readonly_field": "Dữ liệu ngoài phạm vi subtask.",
        },
        last_check_result=None,
    )
    scope = TaskFieldScopeSet(
        is_scoped=True,
        editable_field_ids=frozenset({10}),
        editable_field_keys=frozenset({"editable_field"}),
        readonly_field_ids=frozenset({20}),
        readonly_field_keys=frozenset({"readonly_field"}),
        field_access=(),
    )
    accessible = AccessibleDraft(
        draft=cast(DocumentDraft, draft),
        template=cast(Any, SimpleNamespace(id=99)),
        task=None,
        assignment=None,
        scope=scope,
    )
    fake_db = FakeSession(draft)
    verifier = RecordingVerifier(assert_cb=lambda: _assert_not_in_tx(fake_db))
    svc = SemanticVerificationService(
        registry=LLMConfigRegistry(),
        verifier=verifier,
        injection_guard=FakeGuard(),
    )

    monkeypatch.setattr(drafts_service, "resolve_accessible_draft", lambda *a, **k: accessible)
    monkeypatch.setattr(drafts_service, "fields_for_template", lambda *a, **k: fields)

    # First run calls verifier outside DB transaction and caches on draft.
    first = run_draft_semantic_check(
        cast(Session, fake_db), 1, 7, SemanticCheckRequest(), svc
    )
    assert first is not None
    assert first.cached is False
    assert first.is_stale is False
    assert len(verifier.calls) == 1
    assert [t.field_key for t in verifier.calls[0]] == ["editable_field"]
    assert draft.last_check_result is not None

    # Second run hits cache without calling verifier again.
    second = run_draft_semantic_check(
        cast(Session, fake_db), 1, 7, SemanticCheckRequest(), svc
    )
    assert second is not None
    assert second.cached is True
    assert len(verifier.calls) == 1

    # A pre-upgrade result can have the same Draft version but outdated findings.
    draft.last_check_result.pop("result_version")
    legacy = drafts_service.parse_semantic_check(cast(DocumentDraft, draft))
    assert legacy is not None and legacy.is_stale
    refreshed = run_draft_semantic_check(
        cast(Session, fake_db), 1, 7, SemanticCheckRequest(), svc
    )
    assert refreshed is not None and not refreshed.cached
    assert len(verifier.calls) == 2

    # force=True bypasses cache.
    forced = run_draft_semantic_check(
        cast(Session, fake_db), 1, 7, SemanticCheckRequest(force=True), svc
    )
    assert forced is not None
    assert forced.cached is False
    assert len(verifier.calls) == 3

    # Concurrent draft version bump marks result stale and avoids overwriting cache.
    previous_cached = draft.last_check_result
    stale_db = FakeSession(draft, bump_version_on_second_read=True)
    stale_result = run_draft_semantic_check(
        cast(Session, stale_db), 1, 7, SemanticCheckRequest(force=True), svc
    )
    assert stale_result is not None
    assert stale_result.is_stale is True
    assert draft.last_check_result == previous_cached


def _assert_not_in_tx(fake_db: FakeSession) -> None:
    assert fake_db.in_tx is False


def test_merge_cached_semantic_findings_keeps_gate_deterministic() -> None:
    base = ValidationResult(
        draft_id=1,
        draft_version=2,
        checked_field_keys=["noi_dung"],
        findings=[
            ValidationFinding(
                field_key="noi_dung",
                kind=FindingKind.SEMANTIC_CRITERION,
                status=FindingStatus.UNCERTAIN,
                code="semantic.noi_dung.c1",
                message="Chưa chạy kiểm tra ngữ nghĩa AI cho tiêu chí này.",
                criterion="Phải rõ thời gian.",
            )
        ],
        gate=GateDecision(
            final_export_allowed=True,
            submit_allowed=True,
            blocking_codes=[],
            warning_codes=["semantic.noi_dung.c1"],
        ),
    )
    draft = cast(
        DocumentDraft,
        SimpleNamespace(
            version=2,
            last_check_result={
                "draft_version": 2,
                "result_version": SEMANTIC_CHECK_RESULT_VERSION,
                "findings": [
                    {
                        "field_key": "noi_dung",
                        "kind": "semantic_criterion",
                        "status": "warning",
                        "code": "semantic.noi_dung.c1",
                        "message": "Thiếu thời gian cụ thể.",
                        "evidence_quote": "Tổ chức",
                    },
                    {
                        "field_key": "noi_dung",
                        "kind": "semantic_criterion",
                        "status": "failed",
                        "code": "semantic.noi_dung.bad",
                        "message": "Không được phép failed.",
                    },
                ],
            },
        ),
    )
    merged = _merge_cached_semantic_findings(
        base,
        draft,
        editable_field_keys={"noi_dung"},
    )
    assert merged.gate.submit_allowed is True
    assert merged.gate.final_export_allowed is True
    assert merged.gate.blocking_codes == []
    assert [f.code for f in merged.findings] == ["semantic.noi_dung.c1"]
    assert merged.findings[0].status is FindingStatus.WARNING
    assert merged.findings[0].evidence_quote == "Tổ chức"

    stale_draft = cast(
        DocumentDraft,
        SimpleNamespace(version=3, last_check_result=draft.last_check_result),
    )
    unchanged = _merge_cached_semantic_findings(
        base,
        stale_draft,
        editable_field_keys={"noi_dung"},
    )
    assert unchanged == base

    assert draft.last_check_result is not None
    draft.last_check_result.pop("result_version")
    assert _merge_cached_semantic_findings(base, draft, editable_field_keys={"noi_dung"}) == base


def test_semantic_check_router_uses_dependency_override(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    expected = SemanticCheckView(
        draft_version=1,
        cache_key="abc",
        provider="fake_llm",
        model="fake-gemini",
        guard_provider="disabled",
        prompt_version="1.0",
        checked_at=datetime.now(UTC),
        findings=[],
        diagnostics=[],
    )
    fake_svc = SemanticVerificationService(
        registry=LLMConfigRegistry(),
        verifier=RecordingVerifier(),
        injection_guard=FakeGuard(),
    )
    monkeypatch.setattr(
        "app.modules.drafts.router.run_draft_semantic_check",
        lambda db, owner_id, draft_id, payload, svc: expected if draft_id == 42 else None,
    )
    app.dependency_overrides[get_semantic_service] = lambda: fake_svc
    app.dependency_overrides[get_current_user_id] = lambda: 1
    app.dependency_overrides[get_db] = lambda: cast(Session, SimpleNamespace())
    try:
        client = TestClient(app)
        ok = client.post("/api/drafts/42/semantic-check", json={"force": True})
        assert ok.status_code == 200
        assert ok.json()["provider"] == "fake_llm"

        missing = client.post("/api/drafts/999/semantic-check", json={})
        assert missing.status_code == 404
    finally:
        app.dependency_overrides.pop(get_semantic_service, None)
        app.dependency_overrides.pop(get_current_user_id, None)
        app.dependency_overrides.pop(get_db, None)


def test_run_draft_semantic_check_detects_stale_draft_on_postgres(
    workflow_sessions: Any,
    workflow_scenario: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    draft_id = workflow_scenario.assigner_personal_draft.id
    with workflow_sessions.begin() as db:
        field = db.get(TemplateField, workflow_scenario.field_hidden.id)
        assert field is not None
        field.semantic_criteria = [{"id": "c1", "description": "Rõ nội dung."}]
        draft = db.get(DocumentDraft, draft_id)
        assert draft is not None
        draft.field_values = {
            **draft.field_values,
            workflow_scenario.field_hidden.field_key: "Đề xuất triển khai đúng tiến độ.",
        }
        draft.last_check_result = None

    def bump_draft_version() -> None:
        # Advance draft.version on a separate session while LLM runs.
        with workflow_sessions.begin() as other_db:
            other_draft = other_db.get(DocumentDraft, draft_id)
            assert other_draft is not None
            other_draft.version += 1

    monkeypatch.setattr(
        drafts_service,
        "fields_for_template",
        lambda db, _tid: [
            field
            for field in (db.get(TemplateField, workflow_scenario.field_hidden.id),)
            if field is not None
        ],
    )
    service = SemanticVerificationService(
        registry=LLMConfigRegistry(),
        verifier=RecordingVerifier(assert_cb=bump_draft_version),
        injection_guard=FakeGuard(),
    )

    with workflow_sessions() as db:
        result = run_draft_semantic_check(
            db,
            owner_id=workflow_scenario.assigner.id,
            draft_id=draft_id,
            payload=SemanticCheckRequest(force=True),
            semantic_service=service,
        )

    assert result is not None
    assert result.is_stale is True
    with workflow_sessions() as db:
        saved = db.get(DocumentDraft, draft_id)
        assert saved is not None
        assert saved.last_check_result is None
