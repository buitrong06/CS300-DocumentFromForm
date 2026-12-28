"""Deterministic Vietnamese administrative proofreading rules (UC-A08 / Vision A13).

All rules produce exact character-offset CandidateSuggestion spans and never rephrase
sentences. They run unconditionally regardless of whether an external LLM is enabled.
"""

from __future__ import annotations

import re

from app.modules.llm.proofread_guard import CandidateSuggestion
from app.modules.llm.schemas import CorrectionCategory, ProofreadFieldTask
from app.modules.validation.format_rules import BULLET_MARKERS, SEMICOLON_END

_LETTER_VN = r"A-Za-zÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝàáâãèéêìíòóôõùúýĂăĐđĨĩŨũƠơƯư\u1EA0-\u1EF9"
_WORD_VN = rf"{_LETTER_VN}0-9"

_MULTI_SPACE_RE = re.compile(r"(?<=\S) {2,}(?=\S)")
_SPACE_BEFORE_PUNCT_RE = re.compile(r" +([,;!?]|\.(?!\.)|:(?!//))")
_MISSING_SPACE_AFTER_PUNCT_RE = re.compile(rf"([,;])([{_LETTER_VN}])")
_DUP_COMMA_RE = re.compile(r",{2,}")
_DUP_SEMICOLON_RE = re.compile(r";{2,}")
_DUP_PERIOD_RE = re.compile(r"(?<!\.)\.\.(?!\.)")

_VN_PROSE_DATE_RE = re.compile(
    r"(ngày)\s+(\d{1,2})\s+(tháng)\s+(\d{1,2})\s+(năm)\s+(\d{4})",
    re.IGNORECASE,
)
_SHORT_SLASH_DATE_RE = re.compile(
    rf"(?<![{_WORD_VN}/-])(\d{{1,2}})/(\d{{1,2}})/(\d{{4}})(?![{_WORD_VN}/-])"
)
_MONEY_PROSE_RE = re.compile(
    rf"(?<![{_WORD_VN}.,])"
    r"(\d{4,15}|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\.\d{3})+)"
    r"\s*(đồng|VNĐ|VND|vnđ|vnd|đ)"
    rf"(?![{_WORD_VN}])"
    # "năm 2026 đồng thời/đồng hành/đồng chí": "đồng" starts another word here.
    r"(?!\s+(?:thời|hành|chí|bộ|loạt|nghiệp|tình|ý|lòng|đội|bào|đều|nhất|chủ|phục)\b)"
)

_SO_PREFIX_RE = re.compile(r"^\s*Số\s*:\s*", re.IGNORECASE)
_ND30_CODE_RE = re.compile(r"^(\s*)(\d{1,4})/([^\s/]+)(\s*)$")
_DOAN_CODE_RE = re.compile(r"^(\s*)(\d{1,4})-([^\s/-]+)/([^\s/]+)(\s*)$")
_CAN_CU_PREFIX_RE = re.compile(r"^(Căn\s+cứ\s+)", re.IGNORECASE)
_KINH_GUI_PREFIX_RE = re.compile(r"^(Kính\s+gửi\s*:?\s+)", re.IGNORECASE)

# High-confidence, zero-false-positive Vietnamese administrative typos & proper names.
_CURATED_TYPOS: tuple[tuple[str, str, CorrectionCategory, str, bool], ...] = (
    ("kính gữi", "kính gửi", "spelling", "Sửa lỗi dấu thanh chính tả: “kính gửi”.", True),
    ("căn cữ", "căn cứ", "spelling", "Sửa lỗi dấu thanh chính tả: “căn cứ”.", True),
    ("phê duyêt", "phê duyệt", "spelling", "Sửa lỗi chính tả: “phê duyệt”.", True),
    ("chương trinh", "chương trình", "spelling", "Sửa lỗi chính tả: “chương trình”.", True),
    ("quyêt định", "quyết định", "spelling", "Sửa lỗi chính tả: “quyết định”.", True),
    ("kê hoạch", "kế hoạch", "spelling", "Sửa lỗi chính tả: “kế hoạch”.", True),
    ("đê nghị", "đề nghị", "spelling", "Sửa lỗi chính tả: “đề nghị”.", True),
    ("thực hiên", "thực hiện", "spelling", "Sửa lỗi chính tả: “thực hiện”.", True),
    ("tổ chưc", "tổ chức", "spelling", "Sửa lỗi chính tả: “tổ chức”.", True),
    ("nhiệm vu", "nhiệm vụ", "spelling", "Sửa lỗi chính tả: “nhiệm vụ”.", True),
    ("công van", "công văn", "spelling", "Sửa lỗi chính tả: “công văn”.", True),
    ("triển khải", "triển khai", "spelling", "Sửa lỗi chính tả: “triển khai”.", True),
    ("việt nam", "Việt Nam", "convention", "Viết hoa tên quốc gia: “Việt Nam”.", False),
    (
        "hồ chí minh",
        "Hồ Chí Minh",
        "convention",
        "Viết hoa tên riêng: “Hồ Chí Minh”.",
        False,
    ),
)

_TYPO_PATTERNS: list[tuple[re.Pattern[str], str, CorrectionCategory, str, bool]] = [
    (
        re.compile(
            rf"(?<![{_WORD_VN}]){re.escape(wrong)}(?![{_WORD_VN}])",
            re.IGNORECASE if preserve_case else 0,
        ),
        fixed,
        category,
        reason,
        preserve_case,
    )
    for wrong, fixed, category, reason, preserve_case in _CURATED_TYPOS
]


def _match_case(original: str, replacement: str) -> str:
    if original.isupper():
        return replacement.upper()
    if original and original[0].isupper():
        return replacement[0].upper() + replacement[1:]
    return replacement


def _format_dots(digits: str) -> str:
    parts: list[str] = []
    while len(digits) > 3:
        parts.append(digits[-3:])
        digits = digits[:-3]
    parts.append(digits)
    return ".".join(reversed(parts))


def _line_spans(text: str) -> list[tuple[int, int, str]]:
    spans: list[tuple[int, int, str]] = []
    pos = 0
    for segment in text.split("\n"):
        end = pos + len(segment)
        spans.append((pos, end, segment))
        pos = end + 1
    return spans


def _format_rule_suggestions(task: ProofreadFieldTask) -> list[CandidateSuggestion]:
    suggestions: list[CandidateSuggestion] = []
    text = task.value
    if not text.strip():
        return suggestions

    for rule in task.format_rules:
        kind, _, arg = rule.partition(":")
        if kind == "so_ky_hieu":
            suggestions.extend(_check_so_ky_hieu_nd30(task, text))
        elif kind == "so_ky_hieu_doan":
            suggestions.extend(_check_so_ky_hieu_doan(task, text))
        elif kind == "uppercase":
            trimmed = text.strip()
            if trimmed and trimmed != trimmed.upper():
                start = text.find(trimmed)
                suggestions.append(
                    CandidateSuggestion(
                        field_key=task.field_key,
                        field_label=task.label,
                        category="convention",
                        source="rule",
                        original_text=trimmed,
                        suggested_text=trimmed.upper(),
                        start_offset=start,
                        end_offset=start + len(trimmed),
                        reason=f"Viết hoa toàn bộ theo quy cách trường {task.label}.",
                        is_whole_field_uppercase=True,
                    )
                )
        elif kind == "ends" and arg:
            stripped_right = text.rstrip()
            if stripped_right and not stripped_right.endswith(arg):
                last_char_idx = len(stripped_right) - 1
                suggestions.append(
                    CandidateSuggestion(
                        field_key=task.field_key,
                        field_label=task.label,
                        category="punctuation",
                        source="rule",
                        original_text=stripped_right[last_char_idx],
                        suggested_text=stripped_right[last_char_idx] + arg,
                        start_offset=last_char_idx,
                        end_offset=last_char_idx + 1,
                        reason=f"Bổ sung dấu kết thúc “{arg}” theo quy cách hành chính.",
                    )
                )
        elif kind == "can_cu":
            suggestions.extend(_check_can_cu(task, text, semicolon_end=arg == SEMICOLON_END))
        elif kind == "kinh_gui":
            suggestions.extend(_check_kinh_gui(task, text))
        elif kind == "noi_nhan":
            suggestions.extend(_check_noi_nhan(task, text))
    return suggestions


def _check_so_ky_hieu_nd30(task: ProofreadFieldTask, text: str) -> list[CandidateSuggestion]:
    results: list[CandidateSuggestion] = []
    prefix_match = _SO_PREFIX_RE.match(text)
    if prefix_match:
        results.append(
            CandidateSuggestion(
                field_key=task.field_key,
                field_label=task.label,
                category="convention",
                source="rule",
                original_text=prefix_match.group(0),
                suggested_text="",
                start_offset=0,
                end_offset=prefix_match.end(),
                reason="Bỏ chữ “Số:” thừa vì biểu mẫu đã tự hiển thị.",
            )
        )
        return results

    match = _ND30_CODE_RE.match(text)
    if not match:
        return results
    lead, num, rest, _trail = match.groups()
    fixed_num = f"0{num}" if len(num) == 1 and num != "0" else num
    fixed_rest = rest.upper()
    if fixed_num != num or fixed_rest != rest:
        orig = f"{num}/{rest}"
        sugg = f"{fixed_num}/{fixed_rest}"
        start = len(lead)
        results.append(
            CandidateSuggestion(
                field_key=task.field_key,
                field_label=task.label,
                category="convention",
                source="rule",
                original_text=orig,
                suggested_text=sugg,
                start_offset=start,
                end_offset=start + len(orig),
                reason="Chuẩn hóa số ký hiệu Nghị định 30 (số < 10 thêm 0, ký hiệu viết hoa).",
            )
        )
    return results


def _check_so_ky_hieu_doan(task: ProofreadFieldTask, text: str) -> list[CandidateSuggestion]:
    results: list[CandidateSuggestion] = []
    prefix_match = _SO_PREFIX_RE.match(text)
    if prefix_match:
        results.append(
            CandidateSuggestion(
                field_key=task.field_key,
                field_label=task.label,
                category="convention",
                source="rule",
                original_text=prefix_match.group(0),
                suggested_text="",
                start_offset=0,
                end_offset=prefix_match.end(),
                reason="Bỏ chữ “Số:” thừa vì biểu mẫu đã tự hiển thị.",
            )
        )
        return results

    match = _DOAN_CODE_RE.match(text)
    if not match:
        return results
    lead, num, kind_part, unit_part, _trail = match.groups()
    fixed_num = f"0{num}" if len(num) == 1 and num != "0" else num
    fixed_kind = kind_part.upper()
    fixed_unit = unit_part.upper()
    if fixed_num != num or fixed_kind != kind_part or fixed_unit != unit_part:
        orig = f"{num}-{kind_part}/{unit_part}"
        sugg = f"{fixed_num}-{fixed_kind}/{fixed_unit}"
        start = len(lead)
        results.append(
            CandidateSuggestion(
                field_key=task.field_key,
                field_label=task.label,
                category="convention",
                source="rule",
                original_text=orig,
                suggested_text=sugg,
                start_offset=start,
                end_offset=start + len(orig),
                reason="Chuẩn hóa số ký hiệu văn bản Đoàn (số < 10 thêm 0, ký hiệu viết hoa).",
            )
        )
    return results


def _suggest_line_ending(
    task: ProofreadFieldTask,
    line_start: int,
    segment: str,
    expected_end: str,
    reason: str,
) -> CandidateSuggestion | None:
    stripped = segment.rstrip()
    if not stripped or stripped.endswith(expected_end):
        return None
    last_idx = line_start + len(stripped) - 1
    last_char = stripped[-1]
    if last_char in {".", ";", ","}:
        return CandidateSuggestion(
            field_key=task.field_key,
            field_label=task.label,
            category="punctuation",
            source="rule",
            original_text=last_char,
            suggested_text=expected_end,
            start_offset=last_idx,
            end_offset=last_idx + 1,
            reason=reason,
        )
    return CandidateSuggestion(
        field_key=task.field_key,
        field_label=task.label,
        category="punctuation",
        source="rule",
        original_text=last_char,
        suggested_text=last_char + expected_end,
        start_offset=last_idx,
        end_offset=last_idx + 1,
        reason=reason,
    )


def _check_can_cu(
    task: ProofreadFieldTask,
    text: str,
    *,
    semicolon_end: bool,
) -> list[CandidateSuggestion]:
    results: list[CandidateSuggestion] = []
    non_empty = [(s, e, seg) for s, e, seg in _line_spans(text) if seg.strip()]
    for idx, (line_start, _line_end, seg) in enumerate(non_empty):
        lead_spaces = len(seg) - len(seg.lstrip())
        trimmed_left = seg[lead_spaces:]
        prefix = _CAN_CU_PREFIX_RE.match(trimmed_left)
        if prefix:
            results.append(
                CandidateSuggestion(
                    field_key=task.field_key,
                    field_label=task.label,
                    category="convention",
                    source="rule",
                    original_text=prefix.group(1),
                    suggested_text="",
                    start_offset=line_start + lead_spaces,
                    end_offset=line_start + lead_spaces + prefix.end(1),
                    reason="Bỏ chữ “Căn cứ” thừa vì hệ thống tự thêm đầu mỗi dòng căn cứ.",
                )
            )
        is_last = idx == len(non_empty) - 1
        expected = "." if is_last and not semicolon_end else ";"
        end_fix = _suggest_line_ending(
            task,
            line_start,
            seg,
            expected,
            f"Cuối dòng căn cứ cần kết thúc bằng dấu “{expected}”.",
        )
        if end_fix is not None:
            results.append(end_fix)
    return results


def _check_kinh_gui(task: ProofreadFieldTask, text: str) -> list[CandidateSuggestion]:
    results: list[CandidateSuggestion] = []
    non_empty = [(s, e, seg) for s, e, seg in _line_spans(text) if seg.strip()]
    if not non_empty:
        return results
    first_start, _first_end, first_seg = non_empty[0]
    lead_spaces = len(first_seg) - len(first_seg.lstrip())
    prefix = _KINH_GUI_PREFIX_RE.match(first_seg[lead_spaces:])
    if prefix:
        results.append(
            CandidateSuggestion(
                field_key=task.field_key,
                field_label=task.label,
                category="convention",
                source="rule",
                original_text=prefix.group(1),
                suggested_text="",
                start_offset=first_start + lead_spaces,
                end_offset=first_start + lead_spaces + prefix.end(1),
                reason="Bỏ chữ “Kính gửi:” thừa vì biểu mẫu đã tự hiển thị.",
            )
        )
    if len(non_empty) == 1:
        stripped = first_seg.rstrip()
        if stripped.endswith(";"):
            idx = first_start + len(stripped) - 1
            results.append(
                CandidateSuggestion(
                    field_key=task.field_key,
                    field_label=task.label,
                    category="punctuation",
                    source="rule",
                    original_text=";",
                    suggested_text="",
                    start_offset=idx,
                    end_offset=idx + 1,
                    reason="Một nơi nhận không kết thúc bằng dấu chấm phẩy “;”.",
                )
            )
        return results

    for idx, (line_start, _line_end, seg) in enumerate(non_empty):
        is_last = idx == len(non_empty) - 1
        expected = "." if is_last else ";"
        end_fix = _suggest_line_ending(
            task,
            line_start,
            seg,
            expected,
            f"Danh sách nhiều nơi nhận cần kết thúc bằng dấu “{expected}”.",
        )
        if end_fix is not None:
            results.append(end_fix)
    return results


def _check_noi_nhan(task: ProofreadFieldTask, text: str) -> list[CandidateSuggestion]:
    results: list[CandidateSuggestion] = []
    non_empty = [(s, e, seg) for s, e, seg in _line_spans(text) if seg.strip()]
    for idx, (line_start, _line_end, seg) in enumerate(non_empty):
        is_last = idx == len(non_empty) - 1
        expected = "." if is_last else ";"
        stripped_left = seg.lstrip()
        # Normalize non-standard bullet prefixes only if present in plain text.
        lead_spaces = len(seg) - len(stripped_left)
        for marker in BULLET_MARKERS:
            if stripped_left.startswith(marker):
                results.append(
                    CandidateSuggestion(
                        field_key=task.field_key,
                        field_label=task.label,
                        category="convention",
                        source="rule",
                        original_text=marker,
                        suggested_text="- ",
                        start_offset=line_start + lead_spaces,
                        end_offset=line_start + lead_spaces + len(marker),
                        reason="Chuẩn hóa gạch đầu dòng nơi nhận thành “- ”.",
                    )
                )
                break
        end_fix = _suggest_line_ending(
            task,
            line_start,
            seg,
            expected,
            f"Cuối dòng nơi nhận cần kết thúc bằng dấu “{expected}”.",
        )
        if end_fix is not None:
            results.append(end_fix)
    return results


def _general_punctuation_suggestions(task: ProofreadFieldTask) -> list[CandidateSuggestion]:
    results: list[CandidateSuggestion] = []
    text = task.value

    for match in _MULTI_SPACE_RE.finditer(text):
        results.append(
            CandidateSuggestion(
                field_key=task.field_key,
                field_label=task.label,
                category="punctuation",
                source="rule",
                original_text=match.group(0),
                suggested_text=" ",
                start_offset=match.start(),
                end_offset=match.end(),
                reason="Bỏ khoảng trắng thừa liên tiếp.",
            )
        )

    for match in _SPACE_BEFORE_PUNCT_RE.finditer(text):
        punct = match.group(1)
        results.append(
            CandidateSuggestion(
                field_key=task.field_key,
                field_label=task.label,
                category="punctuation",
                source="rule",
                original_text=match.group(0),
                suggested_text=punct,
                start_offset=match.start(),
                end_offset=match.end(),
                reason=f"Bỏ khoảng trắng thừa trước dấu “{punct}”.",
            )
        )

    for match in _MISSING_SPACE_AFTER_PUNCT_RE.finditer(text):
        punct, letter = match.group(1), match.group(2)
        results.append(
            CandidateSuggestion(
                field_key=task.field_key,
                field_label=task.label,
                category="punctuation",
                source="rule",
                original_text=match.group(0),
                suggested_text=f"{punct} {letter}",
                start_offset=match.start(),
                end_offset=match.end(),
                reason=f"Thêm khoảng trắng sau dấu “{punct}”.",
            )
        )

    for pattern, fixed, label in (
        (_DUP_COMMA_RE, ",", ","),
        (_DUP_SEMICOLON_RE, ";", ";"),
        (_DUP_PERIOD_RE, ".", "."),
    ):
        for match in pattern.finditer(text):
            results.append(
                CandidateSuggestion(
                    field_key=task.field_key,
                    field_label=task.label,
                    category="punctuation",
                    source="rule",
                    original_text=match.group(0),
                    suggested_text=fixed,
                    start_offset=match.start(),
                    end_offset=match.end(),
                    reason=f"Bỏ dấu “{label}” bị lặp.",
                )
            )
    return results


def _prose_convention_suggestions(task: ProofreadFieldTask) -> list[CandidateSuggestion]:
    results: list[CandidateSuggestion] = []
    text = task.value

    # Vietnamese administrative long dates: day < 10 and month 1..2 are zero-padded (ND30 PL I).
    for match in _VN_PROSE_DATE_RE.finditer(text):
        w_day, day_str, w_month, month_str, w_year, year_str = match.groups()
        day = int(day_str)
        month = int(month_str)
        if not (1 <= day <= 31 and 1 <= month <= 12):
            continue
        fixed_day = f"{day:02d}" if day < 10 else str(day)
        fixed_month = f"{month:02d}" if month in (1, 2) else str(month)
        suggested = f"{w_day} {fixed_day} {w_month} {fixed_month} {w_year} {year_str}"
        if suggested != match.group(0):
            results.append(
                CandidateSuggestion(
                    field_key=task.field_key,
                    field_label=task.label,
                    category="convention",
                    source="rule",
                    original_text=match.group(0),
                    suggested_text=suggested,
                    start_offset=match.start(),
                    end_offset=match.end(),
                    reason=(
                        "Chuẩn hóa ngày tháng theo Nghị định 30 "
                        "(ngày < 10 và tháng 1, 2 ghi thêm số 0)."
                    ),
                )
            )

    # Short slash dates dd/mm/yyyy in prose.
    for match in _SHORT_SLASH_DATE_RE.finditer(text):
        day_str, month_str, year_str = match.groups()
        day = int(day_str)
        month = int(month_str)
        if not (1 <= day <= 31 and 1 <= month <= 12):
            continue
        suggested = f"{day:02d}/{month:02d}/{year_str}"
        if suggested != match.group(0):
            results.append(
                CandidateSuggestion(
                    field_key=task.field_key,
                    field_label=task.label,
                    category="convention",
                    source="rule",
                    original_text=match.group(0),
                    suggested_text=suggested,
                    start_offset=match.start(),
                    end_offset=match.end(),
                    reason="Chuẩn hóa định dạng ngày dd/mm/yyyy.",
                )
            )

    # Amounts of money in Vietnamese administrative prose.
    for match in _MONEY_PROSE_RE.finditer(text):
        raw_num, _raw_unit = match.groups()
        digits = raw_num.replace(".", "").replace(",", "")
        if not digits.isdigit():
            continue
        suggested = f"{_format_dots(digits)} đồng"
        if suggested != match.group(0):
            results.append(
                CandidateSuggestion(
                    field_key=task.field_key,
                    field_label=task.label,
                    category="convention",
                    source="rule",
                    original_text=match.group(0),
                    suggested_text=suggested,
                    start_offset=match.start(),
                    end_offset=match.end(),
                    reason=(
                        "Chuẩn hóa cách ghi số tiền hành chính "
                        "(dấu chấm phân tách hàng nghìn + “đồng”)."
                    ),
                )
            )

    return results


def _curated_typo_suggestions(task: ProofreadFieldTask) -> list[CandidateSuggestion]:
    results: list[CandidateSuggestion] = []
    text = task.value
    for pattern, fixed, category, reason, preserve_case in _TYPO_PATTERNS:
        for match in pattern.finditer(text):
            orig = match.group(0)
            sugg = _match_case(orig, fixed) if preserve_case else fixed
            if sugg != orig:
                results.append(
                    CandidateSuggestion(
                        field_key=task.field_key,
                        field_label=task.label,
                        category=category,
                        source="rule",
                        original_text=orig,
                        suggested_text=sugg,
                        start_offset=match.start(),
                        end_offset=match.end(),
                        reason=reason,
                    )
                )
    return results


def run_deterministic_proofread(task: ProofreadFieldTask) -> list[CandidateSuggestion]:
    """Run all deterministic Vietnamese proofreading rules on one editable field."""
    if not task.value.strip():
        return []
    candidates: list[CandidateSuggestion] = []
    candidates.extend(_format_rule_suggestions(task))
    candidates.extend(_general_punctuation_suggestions(task))
    candidates.extend(_prose_convention_suggestions(task))
    candidates.extend(_curated_typo_suggestions(task))
    return candidates
