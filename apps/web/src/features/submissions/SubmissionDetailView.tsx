import type {
  JsonValue,
  RenderFormat,
  ReviewDecision,
  SubmissionDetail,
} from "../../shared/api/contracts";

function formatSnapshotValue(value: JsonValue): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

export interface SubmissionDetailViewProps {
  detail: SubmissionDetail;
  feedback: string;
  onFeedbackChange?: (value: string) => void;
  onReviewDecision?: (decision: ReviewDecision) => void;
  onExport?: (format: RenderFormat) => void;
  onOpenPreview?: () => void;
  previewObjectUrl?: string | null;
  busy?: boolean;
  errorMessage?: string | null;
}

export function SubmissionDetailView({
  detail,
  feedback,
  onFeedbackChange,
  onReviewDecision,
  onExport,
  onOpenPreview,
  previewObjectUrl,
  busy = false,
  errorMessage = null,
}: SubmissionDetailViewProps) {
  const { submission, review, is_latest, capabilities } = detail;
  const entries = Object.entries(submission.field_values_snapshot);
  const findings = submission.verification_summary.findings;

  return (
    <article
      aria-label={`Chi tiết bài nộp ${submission.public_code}`}
      data-latest={String(is_latest)}
    >
      <header>
        <h2>{submission.public_code}</h2>
        <p>
          Phiên bản nháp gốc: v{submission.source_draft_version} ·{" "}
          {is_latest ? "Bản nộp mới nhất" : "Bản nộp lịch sử"}
        </p>
      </header>

      {errorMessage ? <div role="alert">{errorMessage}</div> : null}

      <section aria-label="Giá trị các trường đã chụp">
        <h3>Dữ liệu bản chụp bất biến</h3>
        {entries.length === 0 ? (
          <p>Không có trường dữ liệu nào trong phạm vi nộp.</p>
        ) : (
          <dl>
            {entries.map(([key, val]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{formatSnapshotValue(val)}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {findings.length > 0 ? (
        <section aria-label="Kết quả kiểm tra lúc nộp">
          <h3>Ghi chú kiểm tra</h3>
          <ul>
            {findings.map((finding) => (
              <li key={finding.code}>{finding.message}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {review ? (
        <section aria-label="Kết quả duyệt">
          <h3>Kết quả duyệt: {review.decision}</h3>
          {review.feedback ? <p>{review.feedback}</p> : null}
        </section>
      ) : null}

      {onOpenPreview ? (
        <section aria-label="Xem trước tài liệu">
          <button type="button" onClick={onOpenPreview} disabled={busy}>
            Xem trước PDF
          </button>
          {previewObjectUrl ? (
            <iframe
              title={`Xem trước PDF ${submission.public_code}`}
              src={previewObjectUrl}
              style={{ width: "100%", minHeight: 480, border: "1px solid #d1d5db", marginTop: 12 }}
            />
          ) : null}
        </section>
      ) : null}

      {capabilities.can_export ? (
        <section aria-label="Xuất tệp bài nộp">
          <button type="button" onClick={() => onExport?.("docx")} disabled={busy}>
            Tải DOCX
          </button>
          <button type="button" onClick={() => onExport?.("pdf")} disabled={busy}>
            Tải PDF
          </button>
        </section>
      ) : null}

      {capabilities.can_review ? (
        <section aria-label="Đánh giá bài nộp">
          <h3>Duyệt bài nộp</h3>
          <label htmlFor="submission-review-feedback">Nhận xét / Yêu cầu chỉnh sửa</label>
          <textarea
            id="submission-review-feedback"
            value={feedback}
            onChange={(event) => onFeedbackChange?.(event.target.value)}
            disabled={busy}
            rows={4}
          />
          <div>
            <button
              type="button"
              onClick={() => onReviewDecision?.("approved")}
              disabled={busy}
            >
              Phê duyệt
            </button>
            <button
              type="button"
              onClick={() => onReviewDecision?.("revision_requested")}
              disabled={busy}
            >
              Yêu cầu chỉnh sửa
            </button>
          </div>
        </section>
      ) : null}
    </article>
  );
}
