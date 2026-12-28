import { useState } from "react";
import { Link } from "react-router-dom";

import type { EntityId } from "../../shared/api/contracts";
import { MockBadge, MockError, MockLoading, MockNote } from "../../shared/demo/MockBadge";
import { useMockData, type MockEnvelope } from "../../shared/demo/mockData";
import { useAppToast } from "../../shared/ui";
import { decisionChip } from "./mockLabels";
import { reviewSubmission, type ReviewableRow, type ReviewDecision } from "./reviewState";

export interface MockSubmissionRow extends ReviewableRow {
  public_code: string;
  submitter_name: string;
  submitted_at: string;
}

export interface MockSubmissionList extends MockEnvelope {
  task_id: number;
  items: MockSubmissionRow[];
}

/** Demo body for `SubmissionsTab` (Owner: TV3 in the real slice). */
export function SubmissionsTabMock({ taskId }: { taskId: EntityId }) {
  const { data, loading, error } = useMockData<MockSubmissionList>(
    `/api/tasks/${taskId}/submissions`,
  );
  const [reviewed, setReviewed] = useState<MockSubmissionRow[] | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const { showToast } = useAppToast();

  const rows = reviewed ?? data?.items ?? [];

  function decide(id: number, decision: ReviewDecision): void {
    try {
      setReviewed(reviewSubmission(rows, id, decision));
      showToast(
        decision === "approved" ? "Đã duyệt bài nộp." : "Đã yêu cầu chỉnh sửa bài nộp.",
        undefined,
        "success",
      );
    } catch (caught: unknown) {
      showToast(
        caught instanceof Error && caught.message === "ALREADY_REVIEWED"
          ? "Bài nộp này đã được xử lý, không thể duyệt lại."
          : "Không tìm thấy bài nộp.",
        undefined,
        "error",
      );
    }
  }

  const selected = rows.find((row) => row.id === selectedId) ?? null;

  return (
    <section aria-label="Lịch sử bài nộp">
      <div className="app-toolbar">
        <h2>Bài nộp của công việc #{taskId}</h2>
        <MockBadge label={data?.mock_label} />
      </div>
      <MockNote>
        Bấm một dòng để xem nhanh; nút duyệt chỉ đổi trạng thái trên màn hình, không gửi lên máy chủ.
      </MockNote>

      {loading && <MockLoading />}
      {error && <MockError message={error} />}

      {!loading && !error && (
        <table className="app-table">
          <thead>
            <tr>
              <th scope="col">Mã bài nộp</th>
              <th scope="col">Người nộp</th>
              <th scope="col">Thời điểm</th>
              <th scope="col">Kết quả</th>
              <th scope="col">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const chip = decisionChip(row.decision);
              return (
                <tr key={row.id} aria-selected={selectedId === row.id}>
                  <td>
                    <button
                      type="button"
                      className="app-btn app-btn-ghost"
                      onClick={() => setSelectedId(row.id)}
                    >
                      {row.public_code}
                    </button>
                  </td>
                  <td>{row.submitter_name}</td>
                  <td>{new Date(row.submitted_at).toLocaleString("vi-VN")}</td>
                  <td>
                    <span className={chip.className}>{chip.label}</span>
                  </td>
                  <td>
                    <div className="app-toolbar">
                      <Link
                        className="app-btn app-btn-secondary app-btn-sm"
                        to={`/app/tasks/${taskId}/submissions/${row.id}`}
                      >
                        Mở
                      </Link>
                      {row.decision === null && (
                        <>
                          <button
                            type="button"
                            className="app-btn app-btn-primary app-btn-sm"
                            onClick={() => decide(row.id, "approved")}
                          >
                            Duyệt
                          </button>
                          <button
                            type="button"
                            className="app-btn app-btn-secondary app-btn-sm"
                            onClick={() => decide(row.id, "revision_requested")}
                          >
                            Yêu cầu sửa
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {selected && (
        <div className="app-card">
          <div className="app-toolbar">
            <strong>{selected.public_code}</strong>
            <span className={decisionChip(selected.decision).className}>
              {decisionChip(selected.decision).label}
            </span>
          </div>
          <p className="app-muted">
            {selected.submitter_name} nộp lúc{" "}
            {new Date(selected.submitted_at).toLocaleString("vi-VN")}
          </p>
          <Link
            className="app-btn app-btn-secondary app-btn-sm"
            to={`/app/tasks/${taskId}/submissions/${selected.id}`}
          >
            Xem chi tiết bài nộp
          </Link>
        </div>
      )}
    </section>
  );
}
