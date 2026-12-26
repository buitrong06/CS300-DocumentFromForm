from __future__ import annotations

import re
import unicodedata

from app.modules.llm.config_loader import InappropriateTermsConfig, InjectionGuardConfig
from app.modules.llm.schemas import LocalGuardFieldResult, LocalGuardIssue

# Invisible formatting, zero-width, and bidirectional override characters used to hide injections.
_INVISIBLE_CHARS_RE = re.compile(r"[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]")
_DELIMITER_TAGS_RE = re.compile(r"</?(?:data|system|instruction|assistant|user)\s*>", re.IGNORECASE)
_WHITESPACE_RE = re.compile(r"\s+")

# Strict precomposed (NFC) Vietnamese letters beyond ASCII A-Za-z.
_VIETNAMESE_EXTRA_CHARS = frozenset(
    "ÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝàáâãèéêìíòóôõùúý"
    "ĂăĐđĨĩŨũƠơƯư"
    + "".join(chr(code) for code in range(0x1EA0, 0x1EFA))
)
_ASCII_ALLOWED = frozenset(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 \t\n\r\u00A0"
)
_WORD_CHAR_CLASS = r"A-Za-z0-9ÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝàáâãèéêìíòóôõùúýĂăĐđĨĩŨũƠơƯư\u1EA0-\u1EF9"


def sanitize_text(text: str) -> str:
    """Normalize NFC, strip zero-width/bidi characters, and neutralize prompt delimiter tags."""
    normalized = unicodedata.normalize("NFC", text)
    stripped = _INVISIBLE_CHARS_RE.sub("", normalized)
    return _DELIMITER_TAGS_RE.sub(
        lambda match: match.group(0).replace("<", "‹").replace(">", "›"),
        stripped,
    )


def fold_vietnamese_ascii(text: str) -> str:
    """Remove Vietnamese diacritics for folded multi-word phrase matching."""
    decomposed = unicodedata.normalize("NFD", text)
    without_marks = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    return without_marks.replace("đ", "d").replace("Đ", "D")


def find_non_vn_en_chars(text: str, allowed_punctuation: str) -> list[str]:
    """Return unique characters outside strict English, Vietnamese (NFC), digits, and allowlist."""
    allowed = _ASCII_ALLOWED | _VIETNAMESE_EXTRA_CHARS | frozenset(allowed_punctuation)
    normalized = unicodedata.normalize("NFC", text)
    seen: dict[str, None] = {}
    for ch in normalized:
        if ch not in allowed:
            seen.setdefault(ch, None)
    return list(seen)


def _collapse_spaces(text: str) -> str:
    return _WHITESPACE_RE.sub(" ", text).strip()


def _phrase_pattern(
    phrase: str,
    *,
    whole_word_unicode: bool,
    case_insensitive: bool,
) -> re.Pattern[str]:
    words = [re.escape(part) for part in _collapse_spaces(phrase).split(" ") if part]
    body = r"\s+".join(words)
    if whole_word_unicode:
        body = rf"(?<![{_WORD_CHAR_CLASS}]){body}(?![{_WORD_CHAR_CLASS}])"
    flags = re.IGNORECASE if case_insensitive else 0
    return re.compile(body, flags)


def match_phrases(
    text: str,
    phrases: list[str],
    *,
    case_insensitive: bool = True,
    whole_word_unicode: bool = True,
    ascii_fold_min_words: int | None = None,
) -> list[str]:
    """Return configured phrases matched in text, optionally folding multi-word phrases."""
    if not phrases or not text.strip():
        return []
    normalized = _collapse_spaces(unicodedata.normalize("NFC", text))
    folded_text = fold_vietnamese_ascii(normalized) if ascii_fold_min_words is not None else ""
    matches: list[str] = []
    for raw_phrase in phrases:
        phrase = _collapse_spaces(unicodedata.normalize("NFC", raw_phrase))
        if not phrase:
            continue
        pattern = _phrase_pattern(
            phrase,
            whole_word_unicode=whole_word_unicode,
            case_insensitive=case_insensitive,
        )
        if pattern.search(normalized):
            matches.append(raw_phrase)
            continue
        if ascii_fold_min_words is not None and len(phrase.split(" ")) >= ascii_fold_min_words:
            folded_phrase = fold_vietnamese_ascii(phrase)
            folded_pattern = _phrase_pattern(
                folded_phrase,
                whole_word_unicode=whole_word_unicode,
                case_insensitive=case_insensitive,
            )
            if folded_pattern.search(folded_text):
                matches.append(raw_phrase)
    return matches


def _extract_snippet(text: str, needle: str, radius: int = 24) -> str:
    idx = text.find(needle)
    if idx < 0:
        return needle
    start = max(0, idx - radius)
    end = min(len(text), idx + len(needle) + radius)
    return text[start:end].strip()


def _extract_match_span(
    text: str,
    phrase: str,
    *,
    case_insensitive: bool,
    whole_word_unicode: bool,
) -> str:
    normalized = unicodedata.normalize("NFC", text)
    pattern = _phrase_pattern(
        phrase,
        whole_word_unicode=whole_word_unicode,
        case_insensitive=case_insensitive,
    )
    found = pattern.search(normalized)
    if found is not None:
        return found.group(0)
    return phrase


def evaluate_field_local(
    field_key: str,
    raw_text: str,
    guard_config: InjectionGuardConfig,
    terms_config: InappropriateTermsConfig,
) -> LocalGuardFieldResult:
    """Run deterministic Tier-1 checks before calling any external classifier or LLM."""
    sanitized = sanitize_text(raw_text)
    rules = guard_config.local_rules
    issues: list[LocalGuardIssue] = []

    if len(sanitized) > rules.max_chars_per_field:
        issues.append(
            LocalGuardIssue(
                field_key=field_key,
                code=f"guard.too_long.{field_key}",
                kind="too_long",
                message=(
                    f"Nội dung vượt quá giới hạn {rules.max_chars_per_field} ký tự "
                    "để kiểm tra ngữ nghĩa tự động."
                ),
                skip_llm=True,
            )
        )

    invalid_chars = find_non_vn_en_chars(sanitized, rules.allowed_punctuation)
    if invalid_chars:
        preview = ", ".join(f"'{ch}' (U+{ord(ch):04X})" for ch in invalid_chars[:5])
        suffix = "…" if len(invalid_chars) > 5 else ""
        issues.append(
            LocalGuardIssue(
                field_key=field_key,
                code=f"guard.non_vn_en.{field_key}",
                kind="non_vn_en",
                message=f"Phát hiện ký tự ngoài tiếng Việt và tiếng Anh: {preview}{suffix}.",
                evidence_quote=_extract_snippet(sanitized, invalid_chars[0]),
                skip_llm=rules.non_vn_en_action == "flag_skip_llm",
            )
        )

    blocked_hits = match_phrases(
        sanitized,
        rules.blocked_phrases,
        case_insensitive=True,
        whole_word_unicode=True,
        ascii_fold_min_words=3,
    )
    if blocked_hits:
        issues.append(
            LocalGuardIssue(
                field_key=field_key,
                code=f"guard.blocked_phrase.{field_key}",
                kind="blocked_phrase",
                message=(
                    "Không thể kiểm tra ngữ nghĩa tự động vì nội dung chứa cụm từ "
                    "có dấu hiệu điều khiển hệ thống AI."
                ),
                evidence_quote=_extract_match_span(
                    sanitized,
                    blocked_hits[0],
                    case_insensitive=True,
                    whole_word_unicode=True,
                ),
                skip_llm=True,
            )
        )

    matching = terms_config.matching
    term_hits = match_phrases(
        sanitized,
        terms_config.terms,
        case_insensitive=matching.case_insensitive,
        whole_word_unicode=matching.whole_word_unicode,
        ascii_fold_min_words=matching.ascii_fold_phrases_min_words,
    )
    if term_hits:
        issues.append(
            LocalGuardIssue(
                field_key=field_key,
                code=f"guard.inappropriate_term.{field_key}",
                kind="inappropriate_term",
                message="Phát hiện từ ngữ không phù hợp với văn bản hành chính.",
                evidence_quote=_extract_match_span(
                    sanitized,
                    term_hits[0],
                    case_insensitive=matching.case_insensitive,
                    whole_word_unicode=matching.whole_word_unicode,
                ),
                skip_llm=matching.action == "flag_skip_llm",
            )
        )

    return LocalGuardFieldResult(
        field_key=field_key,
        original_text=raw_text,
        sanitized_text=sanitized,
        issues=tuple(issues),
        skip_llm=any(issue.skip_llm for issue in issues),
    )
