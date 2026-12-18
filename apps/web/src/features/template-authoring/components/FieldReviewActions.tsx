import type { CandidateStatus, FieldCandidate } from "../formGeneration";

export function FieldReviewActions({
  field,
  disabled,
  onReview,
}: {
  field: FieldCandidate;
  disabled: boolean;
  onReview: (status: CandidateStatus) => void;
}) {
  const approvalHint = !field.label.trim()
    ? "Nhập nhãn trường trước khi duyệt."
    : field.type === "choice" && !field.options.length
      ? "Thêm ít nhất một lựa chọn trước khi duyệt."
      : null;

  return (
    <div className="doc-review-actions" role="group" aria-label="Duyệt Field đang chọn">
      <button
        type="button"
        className={field.status === "accepted" ? "doc-secondary" : "doc-primary"}
        disabled={disabled || approvalHint !== null}
        aria-pressed={field.status === "accepted"}
        aria-describedby={approvalHint ? "doc-approval-hint" : undefined}
        onClick={() => field.status !== "accepted" && onReview("accepted")}
      >
        Duyệt Field
      </button>
      <button
        type="button"
        className="doc-secondary"
        disabled={disabled}
        aria-pressed={field.status === "rejected"}
        onClick={() => field.status !== "rejected" && onReview("rejected")}
      >
        Giữ cố định
      </button>
      {field.status !== "proposed" && (
        <button
          type="button"
          className="doc-review-reset"
          disabled={disabled}
          onClick={() => onReview("proposed")}
        >
          Đưa về chờ duyệt
        </button>
      )}
      {approvalHint && <p id="doc-approval-hint" className="doc-status-note">{approvalHint}</p>}
    </div>
  );
}
