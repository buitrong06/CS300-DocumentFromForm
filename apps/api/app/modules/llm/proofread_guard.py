from __future__ import annotations

import hashlib
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from difflib import SequenceMatcher

from app.modules.llm.local_guard import fold_vietnamese_ascii
from app.modules.llm.schemas import (
    CorrectionCategory,
    CorrectionSource,
    CorrectionSuggestion,
    RawCorrectionSuggestion,
    SensitiveEntityReason,
)

MAX_LLM_SPAN_CHARS = 120
MAX_LLM_SPAN_WORDS = 8
MAX_LLM_WORD_DELTA = 2
CONTEXT_RADIUS = 32

_WORD_CHARS = r"A-Za-z0-9ÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝàáâãèéêìíòóôõùúýĂăĐđĨĩŨũƠơƯư\u1EA0-\u1EF9"
_UPPER_VN = "A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝĂĐĨŨƠƯ" + "".join(
    chr(code) for code in range(0x1EA0, 0x1EFA, 2)
)
_LOWER_VN = "a-zàáâãèéêìíòóôõùúýăđĩũơư" + "".join(
    chr(code) for code in range(0x1EA1, 0x1EFA, 2)
)

_DIGIT_RE = re.compile(r"\d")
_CURRENCY_UNIT_RE = re.compile(
    rf"(?<![{_WORD_CHARS}])(?:đồng|vnđ|vnd|triệu|tỷ|nghìn|ngàn)(?![{_WORD_CHARS}])|[%₫$€]",
    re.IGNORECASE,
)
_DATE_SPAN_RE = re.compile(
    r"(?:"
    r"ngày\s+\d{1,2}(?:\s+tháng\s+\d{1,2}(?:\s+năm\s+\d{2,4})?)?"
    r"|tháng\s+\d{1,2}(?:\s+năm\s+\d{2,4})?"
    r"|năm\s+\d{2,4}"
    r"|quý\s+(?:[1-4]|I{1,3}|IV)\b"
    r"|\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b"
    r"|\b\d{4}-\d{2}-\d{2}\b"
    r")",
    re.IGNORECASE,
)
_ACRONYM_RE = re.compile(rf"(?<![{_WORD_CHARS}])[{_UPPER_VN}]{{2,}}(?![{_WORD_CHARS}])")
_CAPITALIZED_WORD_RE = re.compile(rf"(?<![{_WORD_CHARS}])([{_UPPER_VN}][{_LOWER_VN}]+)")
# Case-sensitive: lowercase nouns ("hội thao", "phòng học") are not proper-name prefixes.
_PROPER_ENTITY_PREFIX_RE = re.compile(
    r"(?:Ông|Bà|Đ/c|Đồng\s+chí|Thầy|Cô|GS\.?|PGS\.?|TS\.?|ThS\.?|"
    r"Trường|Khoa|Phòng|Ban|Sở|Bộ|Ủy\s+ban|UBND|HĐND|Đoàn|Hội|"
    r"Công\s+ty|Tỉnh|Thành\s+phố|TP\.?|Quận|Huyện|Phường|Xã)\s+$"
)
_SENTENCE_START_RE = re.compile(r"(?:^|[\n.!?:\-•])\s*$")
_NON_ALNUM_RE = re.compile(rf"[^{_WORD_CHARS}]+")
_WORD_RE = re.compile(rf"[{_WORD_CHARS}]+")
_NEGATIONS = frozenset({"không", "chưa", "chẳng", "chả", "đừng", "chớ", "cấm"})
_NEGATION_TYPOS = {"ko": "không", "khong": "không", "chua": "chưa"}
_CURRENCY_ACRONYMS = frozenset({"VNĐ", "VND", "USD", "EUR"})


@dataclass(frozen=True)
class CandidateSuggestion:
    """Grounded candidate before deduplication, overlap filtering, and sensitive-entity tagging."""

    field_key: str
    field_label: str
    category: CorrectionCategory
    source: CorrectionSource
    original_text: str
    suggested_text: str
    start_offset: int
    end_offset: int
    reason: str
    llm_sensitive_flag: bool = False
    is_whole_field_uppercase: bool = False


def _extract_context(source_text: str, start: int, end: int) -> tuple[str, str]:
    line_start = source_text.rfind("\n", 0, start)
    ctx_start = max(0 if line_start < 0 else line_start + 1, start - CONTEXT_RADIUS)
    line_end = source_text.find("\n", end)
    ctx_end = min(len(source_text) if line_end < 0 else line_end, end + CONTEXT_RADIUS)
    before = source_text[ctx_start:start]
    after = source_text[end:ctx_end]
    if ctx_start > (0 if line_start < 0 else line_start + 1):
        before = "…" + before
    if ctx_end < (len(source_text) if line_end < 0 else line_end):
        after = after + "…"
    return before, after


def _stable_suggestion_id(
    field_key: str,
    start_offset: int,
    end_offset: int,
    original_text: str,
    suggested_text: str,
) -> str:
    raw = f"{field_key}:{start_offset}:{end_offset}:{original_text}=>{suggested_text}"
    return "sug_" + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def _overlaps(a_start: int, a_end: int, b_start: int, b_end: int) -> bool:
    return a_start < b_end and b_start < a_end


def _has_proper_name_signal(
    text: str,
    prefix_context: str,
    *,
    is_whole_field_uppercase: bool,
    include_sentence_start: bool = False,
) -> bool:
    if is_whole_field_uppercase:
        return False
    for acronym_match in _ACRONYM_RE.finditer(text):
        if acronym_match.group(0).upper() not in _CURRENCY_ACRONYMS:
            return True
    if _PROPER_ENTITY_PREFIX_RE.search(prefix_context):
        if any(ch.isalpha() for ch in text):
            return True
    for cap_match in _CAPITALIZED_WORD_RE.finditer(text):
        local_before = prefix_context + text[: cap_match.start()]
        if include_sentence_start or not _SENTENCE_START_RE.search(local_before):
            return True
    return False


def detect_sensitive_entity_reasons(
    *,
    source_text: str,
    start_offset: int,
    end_offset: int,
    original_text: str,
    suggested_text: str,
    is_whole_field_uppercase: bool = False,
    include_sentence_start: bool = False,
) -> list[SensitiveEntityReason]:
    """Deterministically detect whether a suggestion touches a date, number, or proper name.

    At the start of a sentence a capital letter does not tell a name from an ordinary word.
    `include_sentence_start` treats it as a possible name, for sources that cannot tell either.
    """
    reasons: list[SensitiveEntityReason] = []

    # 1) Date detection: matches inside original/suggested OR overlapping date span in source.
    win_start = max(0, start_offset - 24)
    win_end = min(len(source_text), end_offset + 24)
    window = source_text[win_start:win_end]
    touches_date = bool(
        _DATE_SPAN_RE.search(original_text) or _DATE_SPAN_RE.search(suggested_text)
    )
    if not touches_date:
        for match in _DATE_SPAN_RE.finditer(window):
            abs_start = win_start + match.start()
            abs_end = win_start + match.end()
            if _overlaps(abs_start, abs_end, start_offset, end_offset):
                touches_date = True
                break
    if touches_date:
        reasons.append("date")

    # 2) Number detection: digits, currency/percentage units, or boundary touching digits.
    touches_number = bool(
        _DIGIT_RE.search(original_text)
        or _DIGIT_RE.search(suggested_text)
        or _CURRENCY_UNIT_RE.search(original_text)
        or _CURRENCY_UNIT_RE.search(suggested_text)
    )
    if not touches_number:
        char_before = source_text[start_offset - 1] if start_offset > 0 else ""
        char_after = source_text[end_offset] if end_offset < len(source_text) else ""
        if char_before.isdigit() and char_after.isdigit():
            touches_number = True
    if touches_number:
        reasons.append("number")

    # 3) Proper name detection: non-sentence-initial capitalized words, acronyms, entity titles.
    prefix_start = max(0, start_offset - 36)
    prefix_context = source_text[prefix_start:start_offset]
    if _has_proper_name_signal(
        original_text,
        prefix_context,
        is_whole_field_uppercase=is_whole_field_uppercase,
        include_sentence_start=include_sentence_start,
    ) or _has_proper_name_signal(
        suggested_text,
        prefix_context,
        is_whole_field_uppercase=is_whole_field_uppercase,
        include_sentence_start=include_sentence_start,
    ):
        reasons.append("proper_name")

    return reasons


def _trim_shared_outer_words(
    original_text: str,
    suggested_text: str,
    start_offset: int,
    end_offset: int,
) -> tuple[str, str, int, int]:
    """Tighten an LLM span by removing identical outer words separated by spaces."""
    orig = original_text
    sugg = suggested_text
    start = start_offset
    end = end_offset

    # Trim identical leading whole words (followed by single space).
    while " " in orig and " " in sugg:
        o_head, _, o_rest = orig.partition(" ")
        s_head, _, s_rest = sugg.partition(" ")
        if o_head == s_head and o_rest and s_rest:
            advance = len(o_head) + 1
            orig = o_rest
            sugg = s_rest
            start += advance
        else:
            break

    # Trim identical trailing whole words (preceded by single space).
    while " " in orig and " " in sugg:
        o_rest, _, o_tail = orig.rpartition(" ")
        s_rest, _, s_tail = sugg.rpartition(" ")
        if o_tail == s_tail and o_rest and s_rest:
            retreat = len(o_tail) + 1
            orig = o_rest
            sugg = s_rest
            end -= retreat
        else:
            break

    return orig, sugg, start, end


def _changes_negation(original: str, suggested: str) -> bool:
    """Whether a fix adds or drops a negation, which would reverse the meaning."""

    def words(text: str) -> list[str]:
        return [word.casefold() for word in _WORD_RE.findall(text)]

    before = Counter(word for word in words(original) if word in _NEGATIONS)
    after = Counter(word for word in words(suggested) if word in _NEGATIONS)
    if before - after:
        return True
    # A misspelled negation ("ko", "khong") may be corrected, because it was already there.
    misspelled = Counter(_NEGATION_TYPOS[w] for w in words(original) if w in _NEGATION_TYPOS)
    return bool((after - before) - misspelled)


def _find_occurrences(source_text: str, original: str) -> list[int]:
    """Offsets of `original`, not counting places where it is only a part of a longer word."""
    if not original:
        return []
    head = rf"(?<![{_WORD_CHARS}])" if _WORD_RE.match(original[0]) else ""
    tail = rf"(?![{_WORD_CHARS}])" if _WORD_RE.match(original[-1]) else ""
    return [m.start() for m in re.finditer(head + re.escape(original) + tail, source_text)]


def ground_field_suggestions(
    raws: list[RawCorrectionSuggestion],
    *,
    field_label: str,
    source_text: str,
    confidence_threshold: float,
) -> list[CandidateSuggestion]:
    """Ground all LLM proposals of one Field, including a mistake that appears several times."""
    grouped: dict[tuple[str, str], list[RawCorrectionSuggestion]] = {}
    for raw in raws:
        if raw.confidence >= confidence_threshold:
            key = (
                unicodedata.normalize("NFC", raw.original_text),
                unicodedata.normalize("NFC", raw.suggested_text),
            )
            grouped.setdefault(key, []).append(raw)

    candidates: list[CandidateSuggestion] = []
    for (original, _), group in grouped.items():
        offsets = _find_occurrences(source_text, original)
        raw = group[0]
        if len(group) < len(offsets) or any(item.is_sensitive_entity for item in group):
            # The LLM did not say which place it meant, so the Filler confirms each one.
            raw = raw.model_copy(update={"is_sensitive_entity": True})
        for offset in offsets:
            candidate = ground_llm_suggestion(
                raw,
                field_label=field_label,
                source_text=source_text,
                confidence_threshold=confidence_threshold,
                start_offset=offset,
            )
            if candidate is not None:
                candidates.append(candidate)
    return candidates


def ground_llm_suggestion(
    raw: RawCorrectionSuggestion,
    *,
    field_label: str,
    source_text: str,
    confidence_threshold: float,
    start_offset: int | None = None,
) -> CandidateSuggestion | None:
    """Validate an LLM proposal against verbatim anchor and anti-rephrase guardrails.

    Without `start_offset` the text must appear exactly once in the source.
    """
    if raw.confidence < confidence_threshold:
        return None
    original = unicodedata.normalize("NFC", raw.original_text)
    suggested = unicodedata.normalize("NFC", raw.suggested_text)
    if not original or original == suggested:
        return None
    if any(ch in original or ch in suggested for ch in ("\n", "\r")):
        return None
    if len(original) > MAX_LLM_SPAN_CHARS or len(suggested) > MAX_LLM_SPAN_CHARS:
        return None

    orig_words = original.split()
    sugg_words = suggested.split()
    if len(orig_words) > MAX_LLM_SPAN_WORDS or len(sugg_words) > MAX_LLM_SPAN_WORDS:
        return None
    if abs(len(orig_words) - len(sugg_words)) > MAX_LLM_WORD_DELTA:
        return None
    if _changes_negation(original, suggested):
        return None

    if start_offset is None:
        # Exact verbatim anchor lookup; drop if missing or ambiguous (>1 match).
        start_offset = source_text.find(original)
        if start_offset < 0 or source_text.find(original, start_offset + 1) >= 0:
            return None
    end_offset = start_offset + len(original)
    original, suggested, start_offset, end_offset = _trim_shared_outer_words(
        original,
        suggested,
        start_offset,
        end_offset,
    )
    if not original or original == suggested:
        return None

    # Re-verify character-by-character match after trimming.
    if source_text[start_offset:end_offset] != original:
        return None

    # Anti-rephrase checks by category.
    if raw.category == "punctuation":
        orig_words_only = _NON_ALNUM_RE.sub("", original).casefold()
        sugg_words_only = _NON_ALNUM_RE.sub("", suggested).casefold()
        if orig_words_only != sugg_words_only:
            return None
    elif raw.category in {"spelling", "terminology"}:
        direct_ratio = SequenceMatcher(None, original.casefold(), suggested.casefold()).ratio()
        folded_ratio = SequenceMatcher(
            None,
            fold_vietnamese_ascii(original).casefold(),
            fold_vietnamese_ascii(suggested).casefold(),
        ).ratio()
        similarity = max(direct_ratio, folded_ratio)
        word_count = max(len(original.split()), len(suggested.split()))
        min_similarity = 0.70 if word_count >= 3 else 0.55
        if similarity < min_similarity:
            return None
    else:  # convention
        direct_ratio = SequenceMatcher(None, original.casefold(), suggested.casefold()).ratio()
        folded_ratio = SequenceMatcher(
            None,
            fold_vietnamese_ascii(original).casefold(),
            fold_vietnamese_ascii(suggested).casefold(),
        ).ratio()
        if max(direct_ratio, folded_ratio) < 0.35:
            return None

    return CandidateSuggestion(
        field_key=raw.field_key,
        field_label=field_label,
        category=raw.category,
        source="llm",
        original_text=original,
        suggested_text=suggested,
        start_offset=start_offset,
        end_offset=end_offset,
        reason=raw.reason.strip(),
        llm_sensitive_flag=raw.is_sensitive_entity,
    )


def finalize_field_suggestions(
    source_text: str,
    candidates: list[CandidateSuggestion],
) -> list[CorrectionSuggestion]:
    """Verify exact anchors, resolve overlaps (rule > llm), and tag sensitive entities."""
    valid: list[CandidateSuggestion] = []
    for candidate in candidates:
        if candidate.start_offset < 0 or candidate.end_offset <= candidate.start_offset:
            continue
        if candidate.end_offset > len(source_text):
            continue
        if candidate.original_text == candidate.suggested_text:
            continue
        if source_text[candidate.start_offset : candidate.end_offset] != candidate.original_text:
            continue
        valid.append(candidate)

    # Sort deterministically: rules before LLM, then earlier offset, then tighter span.
    valid.sort(
        key=lambda item: (
            0 if item.source == "rule" else 1,
            item.start_offset,
            item.end_offset - item.start_offset,
        )
    )

    accepted: list[CandidateSuggestion] = []
    seen_exact: set[tuple[int, int, str]] = set()
    for candidate in valid:
        exact_key = (candidate.start_offset, candidate.end_offset, candidate.suggested_text)
        if exact_key in seen_exact:
            continue
        if any(
            _overlaps(
                candidate.start_offset,
                candidate.end_offset,
                kept.start_offset,
                kept.end_offset,
            )
            for kept in accepted
        ):
            continue
        seen_exact.add(exact_key)
        accepted.append(candidate)

    # Present in natural reading order within the field.
    accepted.sort(key=lambda item: (item.start_offset, item.end_offset))

    results: list[CorrectionSuggestion] = []
    for candidate in accepted:
        reasons = detect_sensitive_entity_reasons(
            source_text=source_text,
            start_offset=candidate.start_offset,
            end_offset=candidate.end_offset,
            original_text=candidate.original_text,
            suggested_text=candidate.suggested_text,
            is_whole_field_uppercase=candidate.is_whole_field_uppercase,
            include_sentence_start=candidate.source == "llm",
        )
        is_sensitive = candidate.llm_sensitive_flag or bool(reasons)
        ctx_before, ctx_after = _extract_context(
            source_text,
            candidate.start_offset,
            candidate.end_offset,
        )
        results.append(
            CorrectionSuggestion(
                id=_stable_suggestion_id(
                    candidate.field_key,
                    candidate.start_offset,
                    candidate.end_offset,
                    candidate.original_text,
                    candidate.suggested_text,
                ),
                field_key=candidate.field_key,
                field_label=candidate.field_label,
                category=candidate.category,
                source=candidate.source,
                original_text=candidate.original_text,
                suggested_text=candidate.suggested_text,
                start_offset=candidate.start_offset,
                end_offset=candidate.end_offset,
                context_before=ctx_before,
                context_after=ctx_after,
                reason=candidate.reason,
                is_sensitive_entity=is_sensitive,
                sensitive_entity_reasons=reasons,
            )
        )
    return results
