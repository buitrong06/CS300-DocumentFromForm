import { useState } from "react";

import type {
  CorrectionCategory,
  SensitiveEntityReason,
  TrackedSuggestionItem,
} from "../types";

const CATEGORY_LABELS: Record<CorrectionCategory, string> = {
  spelling: "Chính tả",
  punctuation: "Dấu câu",
  convention: "Quy cách",
  terminology: "Thuật ngữ",
};

const SENSITIVE_REASON_LABELS: Record<SensitiveEntityReason, string> = {
  date: "ngày tháng",
  number: "số liệu",
  proper_name: "tên riêng",
};

function formatDiffText(value: string): string {
  if (/^ +$/.test(value)) {
    return "·".repeat(value.length);
  }
  return value;
}

function sensitiveDetailLabel(reasons: SensitiveEntityReason[]): string {
  if (reasons.length === 0) return "số liệu / ngày tháng / tên riêng";
  return reasons.map((item) => SENSITIVE_REASON_LABELS[item]).join(", ");
}

export function CorrectionSuggestionCard({
  suggestion,
  onAccept,
  onReject,
}: {
  suggestion: TrackedSuggestionItem;
  onAccept: (id: string) => void;
  onReject: (id: string) => void;
}) {
  const [confirmingSensitive, setConfirmingSensitive] = useState(false);
  const sensitiveDetail = sensitiveDetailLabel(suggestion.sensitive_entity_reasons);
  const isWhitespaceOnly = /^ +$/.test(suggestion.original_text);

  function handleAcceptClick(): void {
    if (suggestion.is_sensitive_entity && !confirmingSensitive) {
      setConfirmingSensitive(true);
      return;
    }
    setConfirmingSensitive(false);
    onAccept(suggestion.id);
  }

  return (
    <div
      className={`doc-suggestion-card${suggestion.is_sensitive_entity ? " is-sensitive" : ""}`}
      data-suggestion-id={suggestion.id}
    >
      <div className="doc-suggestion-head">
        <span className="doc-suggestion-category">{CATEGORY_LABELS[suggestion.category]}</span>
        {suggestion.is_sensitive_entity && (
          <span className="doc-suggestion-sensitive-badge">
            Cần xác nhận kỹ: {sensitiveDetail}
          </span>
        )}
      </div>

      <p className="doc-diff-preview" aria-label="Đề xuất sửa đổi">
        {suggestion.context_before && (
          <span className="doc-diff-context">{suggestion.context_before}</span>
        )}
        <del
          className="doc-diff-del"
          title={
            isWhitespaceOnly
              ? `${suggestion.original_text.length} khoảng trắng`
              : undefined
          }
        >
          {formatDiffText(suggestion.original_text)}
        </del>
        {suggestion.suggested_text === "" ? (
          <span className="doc-diff-removed">(xóa)</span>
        ) : (
          <ins
            className="doc-diff-ins"
            title={
              /^ +$/.test(suggestion.suggested_text)
                ? `${suggestion.suggested_text.length} khoảng trắng`
                : undefined
            }
          >
            {formatDiffText(suggestion.suggested_text)}
          </ins>
        )}
        {suggestion.context_after && (
          <span className="doc-diff-context">{suggestion.context_after}</span>
        )}
      </p>

      <small className="doc-suggestion-reason">{suggestion.reason}</small>

      {confirmingSensitive ? (
        <div className="doc-suggestion-confirm" role="alert">
          <span>
            Gợi ý này thay đổi <strong>{sensitiveDetail}</strong>. Bạn chắc chắn muốn áp dụng?
          </span>
          <div className="doc-suggestion-actions">
            <button
              type="button"
              className="doc-suggestion-accept is-confirm"
              onClick={handleAcceptClick}
            >
              Xác nhận áp dụng
            </button>
            <button
              type="button"
              className="doc-suggestion-reject"
              onClick={() => setConfirmingSensitive(false)}
            >
              Hủy
            </button>
          </div>
        </div>
      ) : (
        <div className="doc-suggestion-actions">
          <button
            type="button"
            className="doc-suggestion-accept"
            onClick={handleAcceptClick}
          >
            ✓ Nhận
          </button>
          <button
            type="button"
            className="doc-suggestion-reject"
            onClick={() => onReject(suggestion.id)}
          >
            ✗ Bỏ
          </button>
        </div>
      )}
    </div>
  );
}
