from __future__ import annotations

from app.modules.llm.proofread_guard import finalize_field_suggestions
from app.modules.llm.proofread_rules import run_deterministic_proofread
from app.modules.llm.schemas import CorrectionSuggestion, ProofreadFieldTask


def _run(
    value: str,
    *,
    field_key: str = "noi_dung",
    label: str = "Nội dung",
    field_type: str = "long_text",
    format_rules: list[str] | None = None,
) -> list[CorrectionSuggestion]:
    task = ProofreadFieldTask(
        field_key=field_key,
        label=label,
        field_type=field_type,
        value=value,
        format_rules=format_rules or [],
    )
    return finalize_field_suggestions(value, run_deterministic_proofread(task))


def test_punctuation_and_spacing_rules_without_false_positives() -> None:
    text = "Tổ chức  hội nghị ,sinh viên,, tham dự.."
    suggestions = _run(text)
    pairs = [(s.original_text, s.suggested_text, s.category) for s in suggestions]
    assert ("  ", " ", "punctuation") in pairs
    assert (" ,", ",", "punctuation") in pairs
    assert (",s", ", s", "punctuation") in pairs or (",,", ",", "punctuation") in pairs
    assert ("..", ".", "punctuation") in pairs
    for s in suggestions:
        assert text[s.start_offset : s.end_offset] == s.original_text
        assert s.is_sensitive_entity is False

    # Valid text with URL, decimal, and ellipsis produces zero suggestions.
    clean = "Xem chi tiết tại https://hcmus.edu.vn, tỷ lệ 1,5% và nội dung khác..."
    assert _run(clean) == []


def test_nd30_and_doan_document_number_conventions_are_sensitive() -> None:
    nd30 = _run(
        "5/kh-đhkhtn",
        field_key="so_ky_hieu",
        label="Số ký hiệu",
        field_type="short_text",
        format_rules=["so_ky_hieu:KH"],
    )
    assert len(nd30) == 1
    assert nd30[0].original_text == "5/kh-đhkhtn"
    assert nd30[0].suggested_text == "05/KH-ĐHKHTN"
    assert nd30[0].category == "convention"
    assert nd30[0].is_sensitive_entity is True
    assert "number" in nd30[0].sensitive_entity_reasons

    # Accidental "Số: " prefix is stripped.
    with_prefix = _run(
        "Số: 05/KH-ĐHKHTN",
        field_key="so_ky_hieu",
        label="Số ký hiệu",
        field_type="short_text",
        format_rules=["so_ky_hieu:KH"],
    )
    assert len(with_prefix) == 1
    assert with_prefix[0].original_text == "Số: "
    assert with_prefix[0].suggested_text == ""

    doan = _run(
        "3-hd/đtn-btc",
        field_key="so_ky_hieu",
        label="Số ký hiệu",
        field_type="short_text",
        format_rules=["so_ky_hieu_doan:HD"],
    )
    assert len(doan) == 1
    assert doan[0].suggested_text == "03-HD/ĐTN-BTC"
    assert doan[0].is_sensitive_entity is True


def test_prose_vietnamese_date_and_money_conventions_are_sensitive() -> None:
    text = "Thực hiện ngày 5 tháng 2 năm 2026 với kinh phí 5000000đ, hạn chót 9/3/2026."
    suggestions = _run(text)
    by_orig = {s.original_text: s for s in suggestions}

    assert "ngày 5 tháng 2 năm 2026" in by_orig
    assert by_orig["ngày 5 tháng 2 năm 2026"].suggested_text == "ngày 05 tháng 02 năm 2026"
    assert by_orig["ngày 5 tháng 2 năm 2026"].is_sensitive_entity is True
    assert "date" in by_orig["ngày 5 tháng 2 năm 2026"].sensitive_entity_reasons

    assert "5000000đ" in by_orig
    assert by_orig["5000000đ"].suggested_text == "5.000.000 đồng"
    assert by_orig["5000000đ"].is_sensitive_entity is True
    assert "number" in by_orig["5000000đ"].sensitive_entity_reasons

    assert "9/3/2026" in by_orig
    assert by_orig["9/3/2026"].suggested_text == "09/03/2026"
    assert by_orig["9/3/2026"].is_sensitive_entity is True

    # Already compliant ND30 date (month 3 does not require leading zero) and money produce nothing.
    valid = "Thực hiện ngày 05 tháng 3 năm 2026 với kinh phí 5.000.000 đồng."
    assert _run(valid) == []


def test_list_format_rules_can_cu_kinh_gui_and_noi_nhan() -> None:
    can_cu_text = "Căn cứ Kế hoạch số 10\nQuyết định thành lập"
    can_cu_sugs = _run(
        can_cu_text,
        field_key="can_cu",
        label="Căn cứ",
        format_rules=["can_cu"],
    )
    pairs = [(s.original_text, s.suggested_text) for s in can_cu_sugs]
    assert ("Căn cứ ", "") in pairs
    assert ("0", "0;") in pairs
    assert ("p", "p.") in pairs

    kinh_gui_sugs = _run(
        "Kính gửi: Ban Giám hiệu;",
        field_key="kinh_gui",
        label="Kính gửi",
        field_type="short_text",
        format_rules=["kinh_gui"],
    )
    kg_pairs = [(s.original_text, s.suggested_text) for s in kinh_gui_sugs]
    assert ("Kính gửi: ", "") in kg_pairs
    assert (";", "") in kg_pairs

    noi_nhan_sugs = _run(
        "• Như trên\n- Lưu: VT",
        field_key="noi_nhan",
        label="Nơi nhận",
        format_rules=["noi_nhan"],
    )
    nn_pairs = [(s.original_text, s.suggested_text) for s in noi_nhan_sugs]
    assert ("• ", "- ") in nn_pairs
    assert ("n", "n;") in nn_pairs
    assert ("T", "T.") in nn_pairs


def test_curated_vietnamese_typos_and_proper_name_flagging() -> None:
    text = "Kính gữi đề xuất phê duyêt tại việt nam."
    suggestions = _run(text)
    by_orig = {s.original_text: s for s in suggestions}

    assert by_orig["Kính gữi"].suggested_text == "Kính gửi"
    assert by_orig["Kính gữi"].is_sensitive_entity is False

    assert by_orig["phê duyêt"].suggested_text == "phê duyệt"
    assert by_orig["phê duyêt"].is_sensitive_entity is False

    assert by_orig["việt nam"].suggested_text == "Việt Nam"
    assert by_orig["việt nam"].is_sensitive_entity is True
    assert "proper_name" in by_orig["việt nam"].sensitive_entity_reasons


def test_uppercase_and_ends_format_rules() -> None:
    upper = _run(
        "tờ trình kinh phí",
        field_key="tieu_de",
        label="Tiêu đề",
        field_type="short_text",
        format_rules=["uppercase"],
    )
    assert len(upper) == 1
    assert upper[0].suggested_text == "TỜ TRÌNH KINH PHÍ"
    assert upper[0].is_sensitive_entity is False

    ends = _run(
        "Đề xuất cấp kinh phí",
        field_key="trich_yeu",
        label="Trích yếu",
        field_type="short_text",
        format_rules=["ends:."],
    )
    assert len(ends) == 1
    assert ends[0].original_text == "í"
    assert ends[0].suggested_text == "í."


def test_a_year_before_a_word_starting_with_dong_is_not_money() -> None:
    for text in (
        "Trong năm 2026 đồng thời triển khai hai dự án",
        "Kế hoạch 2026 đồng hành cùng sinh viên",
        "Năm 2026 đồng chí Bí thư phụ trách",
    ):
        assert _run(text) == []
    assert [s.suggested_text for s in _run("Kinh phí 1500000 đồng cho chương trình")] == [
        "1.500.000 đồng"
    ]
