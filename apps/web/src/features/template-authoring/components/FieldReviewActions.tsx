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
    <div className="pa04-review-actions" role="group" aria-label="Duyệt Field đang chọn">
      <button
        type="button"
        className={field.status === "accepted" ? "pa04-secondary" : "pa04-primary"}
        disabled={disabled || approvalHint !== null}
        aria-pressed={field.status === "accepted"}
        aria-describedby={approvalHint ? "pa04-approval-hint" : undefined}
        onClick={() => field.status !== "accepted" && onReview("accepted")}
      >
        Duyệt Field
      </button>
      <button
        type="button"
        className="pa04-secondary"
        disabled={disabled}
        aria-pressed={field.status === "rejected"}
        onClick={() => field.status !== "rejected" && onReview("rejected")}
      >
        Giữ cố định
      </button>
      {field.status !== "proposed" && (
        <button
          type="button"
          className="pa04-review-reset"
          disabled={disabled}
          onClick={() => onReview("proposed")}
        >
          Đưa về chờ duyệt
        </button>
      )}
      {approvalHint && <p id="pa04-approval-hint" className="pa04-help">{approvalHint}</p>}
    </div>
  );
}
