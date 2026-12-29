// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SubmissionDetail } from "../../../shared/api/contracts";
import { ApiError } from "../../../shared/api/http";
import { AppToastContext } from "../../../shared/ui/toastContext";
import { downloadSubmissionExport, fetchSubmissionDetail, postSubmissionReview, type ReviewCreateResponse } from "../api";
import { SubmissionDetailPage } from "../SubmissionDetailPage";

vi.mock("../api", () => ({
  downloadSubmissionExport: vi.fn(),
  fetchSubmissionDetail: vi.fn(),
  postSubmissionReview: vi.fn(),
  requestSubmissionPreview: vi.fn(),
}));
vi.mock("../../../shared/api/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/api/http")>()),
  apiDownload: vi.fn(),
}));

function detail({ canReview = true, taskId = 8, canExport = true } = {}): SubmissionDetail {
  return {
    submission: {
      id: 2,
      public_code: "SUB-2",
      task_id: taskId,
      assignment_id: 4,
      submitted_by: 3,
      template_id: 1,
      source_draft_version: 3,
      field_values_snapshot: { kinh_phi: "15000000" },
      field_labels_snapshot: { kinh_phi: "Kinh phí" },
      verification_summary: {
        draft_id: 6,
        draft_version: 3,
        checked_field_keys: [],
        findings: [],
        gate: {
          final_export_allowed: true,
          submit_allowed: true,
          blocking_codes: [],
          warning_codes: [],
        },
      },
      created_at: "2026-12-03T08:00:00Z",
    },
    review: null,
    is_latest: canReview,
    capabilities: { can_review: canReview, can_export: canExport },
  };
}

const showToast = vi.fn();

function renderToast(title: string, message?: string) {
  const toast = document.createElement("div");
  toast.setAttribute("role", "alert");
  toast.dataset.testid = "toast";
  toast.textContent = [title, message].filter(Boolean).join(" ");
  document.body.append(toast);
}

function openPage(path = "/tasks/8/submissions/2") {
  return render(
    <AppToastContext.Provider value={{ showToast }}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/tasks/:taskId/submissions/:submissionId" element={<SubmissionDetailPage />} />
        </Routes>
      </MemoryRouter>
    </AppToastContext.Provider>,
  );
}

const feedback = () => screen.findByLabelText<HTMLTextAreaElement>(/Nhận xét/);
const requestRevision = () => screen.getByRole<HTMLButtonElement>("button", { name: "Yêu cầu chỉnh sửa" });
const writeFeedback = async (value: string) => fireEvent.change(await feedback(), { target: { value } });

beforeEach(() => {
  vi.mocked(fetchSubmissionDetail).mockResolvedValue(detail());
  vi.mocked(postSubmissionReview).mockResolvedValue({} as ReviewCreateResponse);
  showToast.mockImplementation(renderToast);
});

afterEach(() => {
  cleanup();
  document.querySelectorAll('[data-testid="toast"]').forEach((node) => node.remove());
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("SubmissionDetailPage additional behavior", () => {
  it("reloads list while preserving drafted feedback on 409 conflict during review submission", async () => {
    vi.mocked(postSubmissionReview).mockRejectedValue(
      new ApiError("Xung đột phiên bản", 409, { code: "SUBMISSION_NOT_LATEST" }),
    );
    openPage();
    await writeFeedback("Drafted review comment");

    fireEvent.click(requestRevision());

    await waitFor(() => expect(fetchSubmissionDetail).toHaveBeenCalledTimes(2));
    expect((await feedback()).value).toBe("Drafted review comment");
    expect(showToast).toHaveBeenCalledWith(
      "Không thể gửi kết quả duyệt.",
      "Xung đột phiên bản",
      "error",
    );
  });

  it("handles successful export request with specified format and returns binary file", async () => {
    URL.createObjectURL = () => "blob:export";
    URL.revokeObjectURL = () => {};
    vi.mocked(downloadSubmissionExport).mockResolvedValue({
      blob: new Blob(["binary-data"], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
      filename: "submission-2.docx",
      headers: new Headers(),
    });
    openPage();

    const exportButton = await screen.findByRole("button", { name: "Tải DOCX" });
    fireEvent.click(exportButton);

    await waitFor(() => {
      expect(downloadSubmissionExport).toHaveBeenCalledWith(2, "docx");
    });
  });

  it("fails task id guard when submission task id does not match parsed task id", async () => {
    vi.mocked(fetchSubmissionDetail).mockResolvedValue(detail({ taskId: 999 }));
    openPage("/tasks/8/submissions/2");

    const alertNode = await screen.findByRole("alert");
    expect(alertNode.textContent).toContain("Không tìm thấy bài nộp thuộc công việc này.");
  });
});