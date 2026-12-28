from __future__ import annotations

import pytest

from app.modules.llm.proofread_guard import (
    CandidateSuggestion,
    finalize_field_suggestions,
    ground_field_suggestions,
    ground_llm_suggestion,
)
from app.modules.llm.schemas import RawCorrectionSuggestion


def test_ground_llm_suggestion_drops_ungrounded_ambiguous_and_rephrase() -> None:
    source = "Chương trinh hội thảo khoa học sinh viên năm nay. Chương trinh rất ý nghĩa."

    # Ambiguous occurrence (appears twice) -> dropped.
    ambiguous = RawCorrectionSuggestion(
        field_key="noi_dung",
        category="spelling",
        original_text="Chương trinh",
        suggested_text="Chương trình",
        reason="Sửa lỗi chính tả.",
        confidence=0.95,
    )
    assert (
        ground_llm_suggestion(
            ambiguous,
            field_label="Nội dung",
            source_text=source,
            confidence_threshold=0.70,
        )
        is None
    )

    # Not found verbatim -> dropped.
    missing = RawCorrectionSuggestion(
        field_key="noi_dung",
        category="spelling",
        original_text="Không tồn tại",
        suggested_text="Không tồn tại.",
        reason="Test.",
        confidence=0.95,
    )
    assert (
        ground_llm_suggestion(
            missing,
            field_label="Nội dung",
            source_text=source,
            confidence_threshold=0.70,
        )
        is None
    )

    # Sentence rephrasing -> rejected by anti-rephrase similarity & span guard.
    rephrase = RawCorrectionSuggestion(
        field_key="noi_dung",
        category="terminology",
        original_text="hội thảo khoa học sinh viên năm nay",
        suggested_text="sự kiện học thuật dành cho toàn thể sinh viên",
        reason="Diễn đạt hay hơn.",
        confidence=0.95,
    )
    assert (
        ground_llm_suggestion(
            rephrase,
            field_label="Nội dung",
            source_text=source,
            confidence_threshold=0.70,
        )
        is None
    )

    # Newline mutation -> rejected.
    newline_edit = RawCorrectionSuggestion(
        field_key="noi_dung",
        category="punctuation",
        original_text="năm nay.",
        suggested_text="năm nay.\n",
        reason="Xuống dòng.",
        confidence=0.95,
    )
    assert (
        ground_llm_suggestion(
            newline_edit,
            field_label="Nội dung",
            source_text=source,
            confidence_threshold=0.70,
        )
        is None
    )

    # Punctuation category altering a word -> rejected.
    bad_punct = RawCorrectionSuggestion(
        field_key="noi_dung",
        category="punctuation",
        original_text="rất ý nghĩa.",
        suggested_text="rất hay.",
        reason="Đổi từ.",
        confidence=0.95,
    )
    assert (
        ground_llm_suggestion(
            bad_punct,
            field_label="Nội dung",
            source_text=source,
            confidence_threshold=0.70,
        )
        is None
    )


def test_ground_llm_suggestion_trims_outer_words_and_accepts_minor_typo() -> None:
    source = "Đề xuất tổ chức hội thao sinh viên vào cuối tuần."
    raw = RawCorrectionSuggestion(
        field_key="noi_dung",
        category="spelling",
        original_text="tổ chức hội thao sinh viên",
        suggested_text="tổ chức hội thảo sinh viên",
        reason="Sửa dấu thanh 'thao' thành 'thảo'.",
        confidence=0.9,
    )
    candidate = ground_llm_suggestion(
        raw,
        field_label="Nội dung",
        source_text=source,
        confidence_threshold=0.70,
    )
    assert candidate is not None
    assert candidate.original_text == "thao"
    assert candidate.suggested_text == "thảo"
    assert source[candidate.start_offset : candidate.end_offset] == "thao"

    # Regression: lowercase "hội " must not trigger proper_name sensitivity.
    final = finalize_field_suggestions(source, [candidate])
    assert len(final) == 1
    assert final[0].is_sensitive_entity is False
    assert final[0].sensitive_entity_reasons == []


def test_finalize_deterministically_flags_sensitive_entities_even_if_llm_omits() -> None:
    source = "Ông Nguyễn Văn an dự họp ngày 5 tháng 2 năm 2026 với kinh phí 2000000 đồng."
    candidates = [
        CandidateSuggestion(
            field_key="noi_dung",
            field_label="Nội dung",
            category="spelling",
            source="llm",
            original_text="an",
            suggested_text="An",
            start_offset=source.index("an "),
            end_offset=source.index("an ") + 2,
            reason="Viết hoa tên riêng.",
            llm_sensitive_flag=False,
        ),
        CandidateSuggestion(
            field_key="noi_dung",
            field_label="Nội dung",
            category="convention",
            source="llm",
            original_text="5",
            suggested_text="05",
            start_offset=source.index("5 tháng"),
            end_offset=source.index("5 tháng") + 1,
            reason="Thêm số 0 cho ngày < 10.",
            llm_sensitive_flag=False,
        ),
        CandidateSuggestion(
            field_key="noi_dung",
            field_label="Nội dung",
            category="convention",
            source="llm",
            original_text="2000000 đồng",
            suggested_text="2.000.000 đồng",
            start_offset=source.index("2000000 đồng"),
            end_offset=source.index("2000000 đồng") + len("2000000 đồng"),
            reason="Định dạng số tiền.",
            llm_sensitive_flag=False,
        ),
    ]

    final = finalize_field_suggestions(source, candidates)
    assert len(final) == 3

    name_sug, date_sug, money_sug = final
    assert name_sug.is_sensitive_entity is True
    assert "proper_name" in name_sug.sensitive_entity_reasons

    assert date_sug.is_sensitive_entity is True
    assert "date" in date_sug.sensitive_entity_reasons
    assert "number" in date_sug.sensitive_entity_reasons

    assert money_sug.is_sensitive_entity is True
    assert "number" in money_sug.sensitive_entity_reasons


def test_finalize_prefers_rule_over_overlapping_llm_suggestion() -> None:
    source = "Kính gữi Ban Giám hiệu."
    candidates = [
        CandidateSuggestion(
            field_key="f",
            field_label="F",
            category="spelling",
            source="llm",
            original_text="Kính gữi Ban",
            suggested_text="Kính gửi Ban",
            start_offset=0,
            end_offset=len("Kính gữi Ban"),
            reason="LLM fix",
        ),
        CandidateSuggestion(
            field_key="f",
            field_label="F",
            category="spelling",
            source="rule",
            original_text="Kính gữi",
            suggested_text="Kính gửi",
            start_offset=0,
            end_offset=len("Kính gữi"),
            reason="Rule fix",
        ),
    ]
    final = finalize_field_suggestions(source, candidates)
    assert len(final) == 1
    assert final[0].source == "rule"
    assert final[0].original_text == "Kính gữi"


def _raw(original: str, suggested: str, **changes: object) -> RawCorrectionSuggestion:
    data: dict[str, object] = {
        "field_key": "noi_dung",
        "category": "spelling",
        "original_text": original,
        "suggested_text": suggested,
        "reason": "Sửa lỗi chính tả.",
        "confidence": 1.0,
        **changes,
    }
    return RawCorrectionSuggestion.model_validate(data)


def _shown(source: str, *raws: RawCorrectionSuggestion) -> list[tuple[int, str, str, bool]]:
    candidates = ground_field_suggestions(
        list(raws), field_label="Nội dung", source_text=source, confidence_threshold=0.7
    )
    return [
        (s.start_offset, s.original_text, s.suggested_text, s.is_sensitive_entity)
        for s in finalize_field_suggestions(source, candidates)
    ]


def test_a_repeated_typo_is_suggested_at_every_place() -> None:
    source = "Ban tổ chức giử gìn vệ sinh, sinh viên giử gìn tài sản"
    first, second = source.index("giử"), source.rindex("giử")
    raw = _raw("giử gìn", "giữ gìn")

    assert _shown(source, raw, raw) == [
        (first, "giử", "giữ", False),
        (second, "giử", "giữ", False),
    ]
    # The model reported one of two places: show both, but let the Filler confirm each one.
    assert _shown(source, raw) == [(first, "giử", "giữ", True), (second, "giử", "giữ", True)]


def test_a_typo_is_not_matched_inside_another_word() -> None:
    source = "Số tiền mười triệu đồng, viết tắt là mười triệu đồn"
    assert [item[0] for item in _shown(source, _raw("đồn", "đồng"))] == [source.rindex("đồn")]


@pytest.mark.parametrize(
    ("source", "original", "suggested"),
    [
        ("Không được hoàn trả kinh phí", "Không được", "Được"),
        ("Sinh viên không được nghỉ", "không được", "được"),
        ("Khi chưa hoàn thành đề tài", "chưa hoàn thành", "hoàn thành"),
        ("Sinh viên được nghỉ học", "được nghỉ", "không được nghỉ"),
        ("Đơn vị chưa nộp báo cáo", "chưa", "chua"),
    ],
)
def test_a_suggestion_may_not_add_or_drop_a_negation(
    source: str, original: str, suggested: str
) -> None:
    for category in ("spelling", "terminology", "convention"):
        assert _shown(source, _raw(original, suggested, category=category)) == []


@pytest.mark.parametrize("typo", ["ko", "khong", "Khong"])
def test_a_misspelled_negation_can_still_be_fixed(typo: str) -> None:
    fixed = "Không" if typo[0].isupper() else "không"
    source = f"{typo} nghỉ học"
    assert [item[2] for item in _shown(source, _raw(typo, fixed))] == [fixed]


def test_a_capitalized_word_at_the_start_of_a_sentence_needs_confirmation() -> None:
    assert _shown("Phuc đề nghị cấp phòng", _raw("Phuc", "Phúc"))[0][3] is True
    assert _shown("Đã họp. Kien phụ trách", _raw("Kien", "Kiên"))[0][3] is True
    assert _shown("Đề nghi cấp phòng", _raw("Đề nghi", "Đề nghị"))[0][3] is False
