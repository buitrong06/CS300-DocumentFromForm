import { useState } from "react";
import { useParams } from "react-router-dom";

import { MockBadge, MockError, MockLoading, MockNote } from "../../shared/demo/MockBadge";
import { useMockData, type MockEnvelope } from "../../shared/demo/mockData";
import type { ReviewDecision } from "./reviewState";

interface MockSnapshotField {
  field_key: string;
  label: string;
  value: string;
}

interface MockFinding {
  code: string;
  status: "passed" | "failed" | "warning";
  message: string;
}

export interface MockSubmissionDetail extends MockEnvelope {
  submission: {
    id: number;
    public_code: string;
    task_title: string;
    submitter_name: string;
    submitted_at: string;
    decision: ReviewDecision | null;
  };
  fields: MockSnapshotField[];
  findings: MockFinding[];
}

const FINDING_CHIP: Record<MockFinding["status"], string> = {
  passed: "fapp-chip fapp-chip-green",
  failed: "fapp-chip fapp-chip-red",
  warning: "fapp-chip fapp-chip-yellow",
};

/** Demo body for `SubmissionDetailPage` (Owner: TV3 in the real slice). */
export function SubmissionDetailPageMock() {
  const { taskId, submissionId } = useParams();
  const parsedId = Number(submissionId);
  const { data, loading, error } = useMockData<MockSubmissionDetail>(
    `/api/submissions/${Number.isFinite(parsedId) ? parsedId : 0}`,
  );
  const [localDecision, setLocalDecision] = useState<ReviewDecision | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const decision = localDecision ?? data?.submission.decision ?? null;
  const reviewed = decision !== null;

  function decide(next: ReviewDecision): void {
    if (reviewed) {
      setNote("Bài nộp này đã được xử lý, không thể duyệt lại.");
      return;
    }
    setLocalDecision(next);
    setNote(null);
  }

  return (
    <section aria-label="Chi tiết bài nộp">
      <div className="fapp-toolbar">
        <h2>
          Bài nộp #{submissionId} (Công việc #{taskId})
        </h2>
        <MockBadge label={data?.mock_label} />
      </div>
      <MockNote>
        Ảnh chụp bài nộp giả lập. Duyệt hoặc yêu cầu sửa chỉ đổi trạng thái trên màn hình.
      </MockNote>

      {loading && <MockLoading />}
      {error && <MockError message={error} />}
      {note && <p role="alert">{note}</p>}

      {data && (
        <>
          <div className="fapp-card">
            <div className="fapp-toolbar">
              <strong>{data.submission.public_code}</strong>
              <span className="fapp-chip fapp-chip-gray">{data.submission.task_title}</span>
              {decision && (
                <span
                  className={
                    decision === "approved"
                      ? "fapp-chip fapp-chip-green"
                      : "fapp-chip fapp-chip-yellow"
                  }
                >
                  {decision === "approved" ? "Đã duyệt" : "Cần chỉnh sửa"}
                </span>
              )}
            </div>
            <p className="fapp-section-help">
              {data.submission.submitter_name} nộp lúc{" "}
              {new Date(data.submission.submitted_at).toLocaleString("vi-VN")}
            </p>

            <table className="fapp-table">
              <thead>
                <tr>
                  <th scope="col">Trường</th>
                  <th scope="col">Giá trị trong ảnh chụp</th>
                </tr>
              </thead>
              <tbody>
                {data.fields.map((field) => (
                  <tr key={field.field_key}>
                    <td>{field.label}</td>
                    <td>{field.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="fapp-card">
            <h3 className="fapp-section-title">Kết quả kiểm tra</h3>
            <ul className="fapp-row-list">
              {data.findings.map((finding) => (
                <li className="fapp-row-item" key={finding.code}>
                  <span className={FINDING_CHIP[finding.status]}>{finding.status}</span>
                  <span>{finding.message}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="fapp-toolbar">
            <button
              type="button"
              className="fapp-btn fapp-btn-primary"
              disabled={reviewed}
              onClick={() => decide("approved")}
            >
              Duyệt
            </button>
            <button
              type="button"
              className="fapp-btn fapp-btn-secondary"
              disabled={reviewed}
              onClick={() => decide("revision_requested")}
            >
              Yêu cầu sửa
            </button>
            <button type="button" className="fapp-btn fapp-btn-secondary" disabled>
              Tải DOCX
            </button>
            <button type="button" className="fapp-btn fapp-btn-secondary" disabled>
              Tải PDF
            </button>
          </div>
          <MockNote>Tải tệp sẽ do TV3 bật khi luồng xuất bài nộp hoàn chỉnh.</MockNote>
        </>
      )}
    </section>
  );
}
