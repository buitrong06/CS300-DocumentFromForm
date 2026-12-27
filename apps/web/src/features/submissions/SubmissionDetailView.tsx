import type {
  JsonValue,
  RenderFormat,
  ReviewDecision,
  SubmissionDetail,
} from "../../shared/api/contracts";
import { displayValue } from "../apply-inbox/valueText";
import { decisionChip } from "./mockLabels";
import "../tasks/taskScreens.css";

function formatSnapshotValue(value: JsonValue): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = displayValue(typeof value === "string" ? value : JSON.stringify(value)).trim();
  return text === "" ? "—" : text;
}

export interface SubmissionDetailViewProps {
  detail: SubmissionDetail;
  fieldLabels?: Record<string, string>;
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
  fieldLabels = {},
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
      className="tsk-page"
      aria-label={`Chi tiết bài nộp ${submission.public_code}`}
      data-latest={String(is_latest)}
    >
      <header className="app-card app-stack">
        <div className="tsk-header-top">
          <div className="tsk-title-group">
            <h2>{submission.public_code}</h2>
            <span className={is_latest ? "app-chip app-chip-violet" : "app-chip app-chip-gray"}>
              {is_latest ? "Bản nộp mới nhất" : "Bản nộp lịch sử"}
            </span>
            <span className="app-chip app-chip-gray">
              Phiên bản nháp v{submission.source_draft_version}
            </span>
          </div>

          <div className="app-toolbar">
            {onOpenPreview ? (
              <button
                type="button"
                className="app-btn app-btn-secondary app-btn-sm"
                onClick={onOpenPreview}
                disabled={busy}
              >
                Xem trước PDF
              </button>
            ) : null}
            {capabilities.can_export ? (
              <>
                <button
                  type="button"
                  className="app-btn app-btn-secondary app-btn-sm"
                  onClick={() => onExport?.("docx")}
                  disabled={busy}
                >
                  Tải DOCX
                </button>
                <button
                  type="button"
                  className="app-btn app-btn-secondary app-btn-sm"
                  onClick={() => onExport?.("pdf")}
                  disabled={busy}
                >
                  Tải PDF
                </button>
              </>
            ) : null}
          </div>
        </div>

        {errorMessage ? (
          <div className="tsk-alert-notice" role="alert">
            {errorMessage}
          </div>
        ) : null}

        {previewObjectUrl ? (
          <iframe
            title={`Xem trước PDF ${submission.public_code}`}
            src={previewObjectUrl}
            className="tsk-preview-frame"
          />
        ) : null}
      </header>

      <section className="app-card app-stack" aria-label="Giá trị các trường đã chụp">
        <h3 className="app-section-title" style={{ margin: 0 }}>
          Dữ liệu bản chụp bất biến
        </h3>
        {entries.length === 0 ? (
          <p className="app-muted">Không có trường dữ liệu nào trong phạm vi nộp.</p>
        ) : (
          <dl className="tsk-snapshot-grid">
            {entries.map(([key, val]) => (
              <div key={key} className="tsk-snapshot-row">
                <dt>{Object.hasOwn(fieldLabels, key) ? fieldLabels[key] : key}</dt>
                <dd>{formatSnapshotValue(val)}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {findings.length > 0 ? (
        <section className="app-card app-stack" aria-label="Kết quả kiểm tra lúc nộp">
          <h3 className="app-section-title" style={{ margin: 0 }}>
            Ghi chú kiểm tra
          </h3>
          <ul className="app-row-list">
            {findings.map((finding) => (
              <li key={finding.code} className="app-row-item">
                <span>{finding.message}</span>
                <span
                  className={
                    finding.status === "failed"
                      ? "app-chip app-chip-red"
                      : finding.status === "passed"
                        ? "app-chip app-chip-green"
                        : "app-chip app-chip-yellow"
                  }
                >
                  {finding.status === "failed"
                    ? "Không đạt"
                    : finding.status === "passed"
                      ? "Đạt"
                      : "Cảnh báo"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {review ? (
        <section className="app-card app-stack" aria-label="Kết quả duyệt">
          <div className="tsk-header-top">
            <h3 className="app-section-title" style={{ margin: 0 }}>
              Kết quả duyệt
            </h3>
            <span className={decisionChip(review.decision).className} data-decision={review.decision}>
              {decisionChip(review.decision).label}
            </span>
          </div>
          {review.feedback ? <p className="tsk-instructions">{review.feedback}</p> : null}
        </section>
      ) : null}

      {capabilities.can_review ? (
        <section className="app-card app-stack" aria-label="Đánh giá bài nộp">
          <h3 className="app-section-title" style={{ margin: 0 }}>
            Duyệt bài nộp
          </h3>
          <div className="app-field-group">
            <label className="app-field-label" htmlFor="submission-review-feedback">
              Nhận xét / Yêu cầu chỉnh sửa
            </label>
            <textarea
              id="submission-review-feedback"
              className="app-input"
              value={feedback}
              onChange={(event) => onFeedbackChange?.(event.target.value)}
              disabled={busy}
              rows={4}
              placeholder="Nhập nhận xét hoặc lý do cần chỉnh sửa…"
            />
          </div>
          <div className="app-toolbar">
            <button
              type="button"
              className="app-btn app-btn-primary"
              onClick={() => onReviewDecision?.("approved")}
              disabled={busy}
            >
              Phê duyệt
            </button>
            <button
              type="button"
              className="app-btn app-btn-danger"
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
