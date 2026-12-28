import type { ProofreadLLMStatus, TrackedSuggestionItem } from "../types";

const INCOMPLETE_CHECK_NOTICES: Partial<Record<ProofreadLLMStatus, string>> = {
  failed: "AI chưa soát được bản nháp này, mới chỉ soát theo quy tắc có sẵn. Hãy thử lại sau.",
  partial: "AI chưa soát hết các trường. Hãy tự rà soát lại hoặc thử lại sau.",
};

export function CorrectionSuggestionsPanel({
  items,
  llmStatus,
  isStale,
  onFocusField,
  onAcceptAllSafe,
  onRejectAll,
  onDismiss,
}: {
  items: TrackedSuggestionItem[];
  llmStatus: ProofreadLLMStatus;
  isStale: boolean;
  onFocusField: (fieldKey: string) => void;
  onAcceptAllSafe: () => void;
  onRejectAll: () => void;
  onDismiss: () => void;
}) {
  const pending = items.filter((item) => item.status === "pending");
  const safePending = pending.filter((item) => !item.is_sensitive_entity);
  const sensitivePending = pending.filter((item) => item.is_sensitive_entity);
  const acceptedCount = items.filter((item) => item.status === "accepted").length;
  const rejectedCount = items.filter((item) => item.status === "rejected").length;
  const incompleteNotice = INCOMPLETE_CHECK_NOTICES[llmStatus];
  const staleCount = items.filter((item) => item.status === "stale").length;

  return (
    <div className="doc-suggestions-panel" aria-label="Gợi ý sửa lỗi nhỏ">
      <div className="doc-suggestions-panel-head">
        <div>
          <strong>Gợi ý sửa lỗi nhỏ (Tracked Changes)</strong>
          <p className="doc-suggestions-note">
            Chỉ đề xuất sửa lỗi nhỏ: chính tả, dấu câu, quy cách trình bày và thuật ngữ — không
            viết lại câu. Chỉ gợi ý bạn nhấn Nhận mới được áp dụng.
          </p>
        </div>
        <div className="doc-suggestions-panel-actions">
          {safePending.length > 0 && (
            <button
              type="button"
              className="doc-suggestion-accept"
              onClick={onAcceptAllSafe}
              title="Chỉ áp dụng các gợi ý không chạm số liệu, ngày tháng hoặc tên riêng."
            >
              ✓ Nhận tất cả gợi ý an toàn ({safePending.length})
            </button>
          )}
          {pending.length > 0 && (
            <button
              type="button"
              className="doc-suggestion-reject"
              onClick={onRejectAll}
            >
              ✗ Bỏ tất cả
            </button>
          )}
          <button
            type="button"
            className="doc-secondary"
            onClick={onDismiss}
          >
            Đóng
          </button>
        </div>
      </div>

      {isStale && (
        <p className="doc-suggestions-stale" role="status">
          Bản nháp vừa thay đổi trong lúc soát lỗi. Hãy chạy lại “Gợi ý sửa lỗi” để đồng bộ.
        </p>
      )}

      {incompleteNotice && (
        <p className="doc-suggestions-stale" role="status">
          {incompleteNotice}
        </p>
      )}

      {items.length === 0 ? (
        !incompleteNotice && (
          <p className="doc-suggestions-empty" role="status">
            Không phát hiện lỗi nhỏ cần đề xuất sửa.
          </p>
        )
      ) : (
        <>
          <div className="doc-suggestions-summary" role="status">
            <span>Còn chờ: {pending.length}</span>
            {sensitivePending.length > 0 && (
              <span className="doc-suggestions-sensitive-count">
                ({sensitivePending.length} mục cần xác nhận riêng)
              </span>
            )}
            {acceptedCount > 0 && <span>· Đã nhận: {acceptedCount}</span>}
            {rejectedCount > 0 && <span>· Đã bỏ: {rejectedCount}</span>}
            {staleCount > 0 && <span>· Đã cũ do chỉnh sửa: {staleCount}</span>}
          </div>

          {pending.length > 0 && (
            <ul className="doc-suggestions-jump-list">
              {pending.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`doc-suggestion-jump${item.is_sensitive_entity ? " is-sensitive" : ""}`}
                    onClick={() => onFocusField(item.field_key)}
                  >
                    <span>
                      <strong>{item.field_label}</strong>: “{item.original_text}” → “
                      {item.suggested_text || "(xóa)"}”
                    </span>
                    <span className="doc-suggestion-jump-link">Đến trường →</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
