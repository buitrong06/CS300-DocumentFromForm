from __future__ import annotations

import re
import unicodedata

from app.contracts.validation import FindingKind, FindingStatus, ValidationFinding
from app.modules.llm.schemas import RawSemanticAssessment, SemanticCriterionTask

_WHITESPACE_RE = re.compile(r"\s+")


def normalize_for_match(text: str) -> str:
    """Normalize NFC and collapse whitespace so benign line breaks never cause false misses."""
    return _WHITESPACE_RE.sub(" ", unicodedata.normalize("NFC", text)).strip()


def quote_exists_in_source(quote: str | None, source_plain_text: str) -> bool:
    """Verify that quote is a non-empty verbatim substring of source_plain_text."""
    if not quote:
        return False
    normalized_quote = normalize_for_match(quote)
    if not normalized_quote:
        return False
    return normalized_quote in normalize_for_match(source_plain_text)


def uncertain_finding(
    task: SemanticCriterionTask,
    message: str,
    *,
    evidence_quote: str | None = None,
) -> ValidationFinding:
    return ValidationFinding(
        field_key=task.field_key,
        kind=FindingKind.SEMANTIC_CRITERION,
        status=FindingStatus.UNCERTAIN,
        code=f"semantic.{task.field_key}.{task.criterion_id}",
        message=message,
        criterion=task.criterion,
        evidence_quote=evidence_quote,
    )


def ground_assessment(
    assessment: RawSemanticAssessment,
    task: SemanticCriterionTask,
    source_plain_text: str,
    *,
    confidence_threshold: float,
) -> ValidationFinding:
    """Enforce deterministic evidence grounding on any LLM adapter assessment.

    Semantic findings never return FAILED and never rewrite user content.
    """
    code = f"semantic.{task.field_key}.{task.criterion_id}"

    if assessment.confidence < confidence_threshold:
        return uncertain_finding(
            task,
            f"Kết quả kiểm tra ngữ nghĩa chưa đủ độ tin cậy ({assessment.confidence:.2f} < "
            f"{confidence_threshold:.2f}); vui lòng tự rà soát.",
        )

    quote = assessment.evidence_quote.strip() if assessment.evidence_quote else None
    if assessment.verdict == "passed":
        if not quote_exists_in_source(quote, source_plain_text):
            return uncertain_finding(
                task,
                "Không xác minh được trích dẫn bằng chứng trong nội dung đã nhập; "
                "kết quả được hạ về chưa chắc chắn.",
            )
        return ValidationFinding(
            field_key=task.field_key,
            kind=FindingKind.SEMANTIC_CRITERION,
            status=FindingStatus.PASSED,
            code=code,
            message=assessment.message,
            criterion=task.criterion,
            evidence_quote=quote,
        )

    if assessment.verdict == "warning":
        if quote is not None:
            if not quote_exists_in_source(quote, source_plain_text):
                return uncertain_finding(
                    task,
                    "Trích dẫn bằng chứng từ AI không khớp nguyên văn với nội dung đã nhập; "
                    "kết quả được hạ về chưa chắc chắn.",
                )
            return ValidationFinding(
                field_key=task.field_key,
                kind=FindingKind.SEMANTIC_CRITERION,
                status=FindingStatus.WARNING,
                code=code,
                message=assessment.message,
                criterion=task.criterion,
                evidence_quote=quote,
            )
        # Missing-content warnings may omit evidence_quote when citing the missing criterion/field.
        return ValidationFinding(
            field_key=task.field_key,
            kind=FindingKind.SEMANTIC_CRITERION,
            status=FindingStatus.WARNING,
            code=code,
            message=assessment.message,
            criterion=task.criterion,
            evidence_quote=None,
        )

    return uncertain_finding(
        task,
        assessment.message,
        evidence_quote=quote if quote_exists_in_source(quote, source_plain_text) else None,
    )
