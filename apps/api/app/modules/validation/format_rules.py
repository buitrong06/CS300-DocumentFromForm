"""Deterministic Vietnamese administrative format checks (Decree 30/2020, PL I and PL III).

Each rule is stored on a Field as `{"rule_type": "format", "value": "<kind>[:<arg>]"}` and
returns a Vietnamese failure message or None. These are pure string checks: they never
rewrite the user's content.
"""

from __future__ import annotations

import re

# Number part of a document code: 01-09 are zero padded, 10+ are plain, blank is allowed.
NUMBER_PART = r"(?:0[1-9]|[1-9]\d+|…|\.{3})"
CODE_PART = r"[^\s/]+"


def is_supported_format_rule(rule: object) -> bool:
    if not isinstance(rule, str) or not rule.strip():
        return False
    kind, _, _ = rule.partition(":")
    return kind in _CHECKERS


def format_failure(label: str, value: str, rule: object) -> str | None:
    if not isinstance(rule, str):
        return None
    kind, _, argument = rule.partition(":")
    checker = _CHECKERS.get(kind)
    return checker(label, value.strip(), argument) if checker else None


def _lines(value: str) -> list[str]:
    return [line.strip() for line in value.splitlines() if line.strip()]


def _so_ky_hieu(label: str, value: str, abbr: str) -> str | None:
    # ND30 symbol: <abbr>-<ISSUER[-UNIT]> (always at least one dash, issuer in capitals);
    # a Công văn has no abbr so it needs <ISSUER>-<UNIT>. The number may be left blank.
    body = rf"{re.escape(abbr)}-{CODE_PART}" if abbr else rf"{CODE_PART}(?:-{CODE_PART})+"
    code = value.partition("/")[2]
    code = code.partition("-")[2] if abbr else code
    if re.fullmatch(rf"(?:{NUMBER_PART})?/{body}", value) and code == code.upper():
        return None
    example = f"12/{abbr}-ĐHKHTN" if abbr else "12/ĐHKHTN-PĐT"
    return (
        f"{label} phải có dạng {example} (số nhỏ hơn 10 ghi thêm số 0 như 05; "
        "phần ký hiệu cơ quan viết hoa; không gõ chữ “Số:”; có thể để trống số bằng “…”)."
    )


def _so_ky_hieu_doan(label: str, value: str, abbr: str) -> str | None:
    """Youth Union (Hướng dẫn 29-HD/TWĐTN-VP) code: `05-KH/ĐTN`, `03-HD/ĐTN-BTC`."""
    kind = re.escape(abbr) if abbr else r"[^\s/-]+"
    if re.fullmatch(rf"{NUMBER_PART}-{kind}/{CODE_PART}(?:-{CODE_PART})*", value):
        return None
    example = f"05-{abbr}/ĐTN" if abbr else "05-CV/ĐTN"
    return (
        f"{label} phải có dạng {example} hoặc 03-{abbr or 'CV'}/ĐTN-BTC (số nhỏ hơn 10 ghi "
        "thêm số 0; không gõ chữ “Số:”; có thể để trống số bằng “…”)."
    )


def _uppercase(label: str, value: str, _argument: str) -> str | None:
    return None if value == value.upper() else f"{label} phải viết hoa toàn bộ."


def _ends_with(label: str, value: str, argument: str) -> str | None:
    return None if value.endswith(argument) else f"{label} phải kết thúc bằng “{argument}”."


BULLET_MARKERS = ("• ", "– ", "— ", "· ", "* ")


def _normalize_bullets(lines: list[str]) -> list[str]:
    """Tiptap bullet lists store “• ”; ND30 recipient lists use “- ”. Treat them alike."""
    normalized: list[str] = []
    for line in lines:
        for marker in BULLET_MARKERS:
            if line.startswith(marker):
                line = "- " + line[len(marker) :].lstrip()
                break
        normalized.append(line)
    return normalized


def _list_punctuation(
    label: str, lines: list[str], *, prefix: str = "", semicolon_end: bool = False
) -> str | None:
    """Items end with ";" and the last item with ".", optionally starting with `prefix`.

    With `semicolon_end` every item (also the last) ends with ";" because another line
    (e.g. “Theo đề nghị của …”) closes the block.
    """
    for index, line in enumerate(lines, start=1):
        if prefix and not line.startswith(prefix):
            return f"{label} dòng {index} phải bắt đầu bằng “{prefix}”."
        last = index == len(lines)
        end = "." if last and not semicolon_end else ";"
        if not line.endswith(end):
            where = "dòng cuối" if last else f"dòng {index}"
            return f"{label} {where} phải kết thúc bằng “{end}”."
    return None


def _can_cu(label: str, value: str, argument: str) -> str | None:
    """`can_cu:semicolon_end` is used when a “Theo đề nghị của” line follows the block."""
    lines = _lines(value)
    for index, line in enumerate(lines, start=1):
        if line.casefold().startswith("căn cứ"):
            return f"{label} dòng {index}: không gõ chữ “Căn cứ”, hệ thống đã tự thêm."
    return _list_punctuation(label, lines, semicolon_end=argument == SEMICOLON_END)


SEMICOLON_END = "semicolon_end"


def _kinh_gui(label: str, value: str, _argument: str) -> str | None:
    lines = _normalize_bullets(_lines(value))
    if len(lines) <= 1:
        if lines and lines[0].casefold().startswith("kính gửi"):
            return f"{label}: không gõ chữ “Kính gửi:”, hệ thống đã tự thêm."
        if lines and lines[0].endswith(";"):
            return f"{label}: một nơi nhận không kết thúc bằng “;”."
        return None
    if lines[0].casefold().startswith("kính gửi"):
        return f"{label}: không gõ chữ “Kính gửi:”, hệ thống đã tự thêm."
    return _list_punctuation(label, lines, prefix="- ")


def _archival_match(line: str, pattern: str) -> bool:
    """Match a concrete archival line, or a pattern whose `{tokens}` are free text."""
    if "{" not in pattern:
        return line == pattern
    pieces = re.split(r"\{[^{}]*\}", pattern)
    expression = ".*?".join(re.escape(piece) for piece in pieces)
    return re.fullmatch(expression, line) is not None


def _noi_nhan(label: str, value: str, argument: str) -> str | None:
    lines = _normalize_bullets(_lines(value))
    if not lines:
        return None
    message = _list_punctuation(label, lines, prefix="- ")
    if message is not None:
        return message
    expected = argument.strip()
    if expected:
        if _archival_match(lines[-1], expected):
            return None
        return f"{label}: dòng cuối phải là “{expected}”."
    if not lines[-1].startswith("- Lưu:"):
        return f"{label}: dòng cuối phải là “- Lưu: VT, …” (nơi lưu văn bản)."
    return None


_CHECKERS = {
    "so_ky_hieu": _so_ky_hieu,
    "so_ky_hieu_doan": _so_ky_hieu_doan,
    "uppercase": _uppercase,
    "ends": _ends_with,
    "can_cu": _can_cu,
    "kinh_gui": _kinh_gui,
    "noi_nhan": _noi_nhan,
}


DESCRIPTIONS = {
    "so_ky_hieu": "Dạng 12/{abbr}-ĐHKHTN; số < 10 ghi thêm số 0; có thể để trống số bằng “…”.",
    "so_ky_hieu_doan": "Dạng 05-{abbr}/ĐTN hoặc 03-{abbr}/ĐTN-BTC (số – loại / đơn vị – bộ phận).",
    "vn_long_date": "In dạng “ngày 05 tháng 3 năm 2026” (ngày < 10 và tháng 1, 2 thêm số 0).",
    "uppercase": "Viết hoa toàn bộ.",
    "ends": "Kết thúc bằng “{arg}”.",
    "can_cu": "Mỗi căn cứ một dòng; cuối dòng “;”, dòng cuối “.”; không gõ chữ “Căn cứ”.",
    "kinh_gui": "Một nơi nhận ghi cùng dòng; nhiều nơi nhận mỗi dòng “- …;”, dòng cuối “.”.",
    "noi_nhan": (
        "Mỗi dòng bắt đầu bằng “- ” và kết thúc bằng “;” (ví dụ “- Như Điều 2;”, "
        "“- Như trên;”); dòng cuối “- Lưu: VT, ….” kết thúc bằng “.”."
    ),
}


def describe_format(rule: str | None) -> str | None:
    """Human-readable Vietnamese summary of a format rule, shown before the user fills it."""
    if not rule:
        return None
    kind, _, argument = rule.partition(":")
    template = DESCRIPTIONS.get(kind)
    if template is None:
        return None
    if kind == "vn_long_date" and argument == "all":
        return "In dạng “ngày 05 tháng 03 năm 2026” (ngày và tháng nhỏ hơn 10 thêm số 0)."
    if kind == "vn_long_date" and argument:
        return (
            "In dạng “ngày 05 tháng 3 năm 2026” "
            f"(ngày < 10; tháng {argument.replace(',', ', ')} thêm số 0)."
        )
    if kind == "noi_nhan" and argument:
        return (
            "Mỗi dòng bắt đầu bằng “- ” và kết thúc bằng “;”; "
            f"dòng cuối theo mẫu “{argument}”."
        )
    return template.format(abbr=argument or "…", arg=argument)
