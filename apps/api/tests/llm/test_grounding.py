from __future__ import annotations

import unicodedata

from app.contracts.validation import FindingStatus
from app.modules.llm.grounding import ground_assessment, quote_exists_in_source
from app.modules.llm.schemas import RawSemanticAssessment, SemanticCriterionTask


def _task(value: str = "Tổ chức ngày hội sinh viên vào ngày 15/11/2026.") -> SemanticCriterionTask:
    return SemanticCriterionTask(
        field_key="noi_dung",
        label="Nội dung",
        criterion_id="c1",
        criterion="Nêu rõ thời gian tổ chức.",
        value=value,
    )


def test_quote_matching_normalizes_nfc_and_whitespace() -> None:
    source = "Tổ chức\n  ngày hội   sinh viên"
    quote_nfd = unicodedata.normalize("NFD", "Tổ chức ngày hội")
    assert quote_exists_in_source(quote_nfd, source) is True
    assert quote_exists_in_source("không có trong văn bản", source) is False


def test_passed_with_valid_quote_stays_passed() -> None:
    task = _task()
    assessment = RawSemanticAssessment(
        field_key="noi_dung",
        criterion_id="c1",
        verdict="passed",
        evidence_quote="ngày 15/11/2026",
        message="Đã nêu rõ thời gian tổ chức.",
        confidence=0.92,
    )
    finding = ground_assessment(assessment, task, task.value, confidence_threshold=0.60)
    assert finding.status is FindingStatus.PASSED
    assert finding.evidence_quote == "ngày 15/11/2026"


def test_passed_with_hallucinated_or_missing_quote_downgrades_to_uncertain() -> None:
    task = _task()
    hallucinated = RawSemanticAssessment(
        field_key="noi_dung",
        criterion_id="c1",
        verdict="passed",
        evidence_quote="ngày 30/12/2099",
        message="Đã nêu thời gian.",
        confidence=0.95,
    )
    missing = hallucinated.model_copy(update={"evidence_quote": None})

    assert (
        ground_assessment(hallucinated, task, task.value, confidence_threshold=0.60).status
        is FindingStatus.UNCERTAIN
    )
    assert (
        ground_assessment(missing, task, task.value, confidence_threshold=0.60).status
        is FindingStatus.UNCERTAIN
    )


def test_warning_without_quote_allowed_for_missing_content_but_bad_quote_downgrades() -> None:
    task = _task("Tổ chức ngày hội sinh viên.")
    missing_info = RawSemanticAssessment(
        field_key="noi_dung",
        criterion_id="c1",
        verdict="warning",
        evidence_quote=None,
        message="Chưa nêu thời gian tổ chức.",
        confidence=0.85,
    )
    bad_quote = missing_info.model_copy(update={"evidence_quote": "câu bịa không tồn tại"})

    result_missing = ground_assessment(missing_info, task, task.value, confidence_threshold=0.60)
    result_bad = ground_assessment(bad_quote, task, task.value, confidence_threshold=0.60)

    assert result_missing.status is FindingStatus.WARNING
    assert result_missing.evidence_quote is None
    assert result_bad.status is FindingStatus.UNCERTAIN


def test_low_confidence_downgrades_to_uncertain() -> None:
    task = _task()
    assessment = RawSemanticAssessment(
        field_key="noi_dung",
        criterion_id="c1",
        verdict="passed",
        evidence_quote="ngày 15/11/2026",
        message="Có vẻ đạt.",
        confidence=0.40,
    )
    finding = ground_assessment(assessment, task, task.value, confidence_threshold=0.60)
    assert finding.status is FindingStatus.UNCERTAIN
