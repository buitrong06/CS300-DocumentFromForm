// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SubmissionDetail } from "../../../shared/api/contracts";
import { apiDownload, ApiError } from "../../../shared/api/http";
import { AppToastContext } from "../../../shared/ui/toastContext";
import {
  fetchSubmissionDetail,
  postSubmissionReview,
  requestSubmissionPreview,
  type ReviewCreateResponse,
} from "../api";
import { SubmissionDetailPage } from "../SubmissionDetailPage";

vi.mock("../api", () => ({
  downloadSubmissionExport: vi.fn(),
  fetchSubmissionDetail: vi.fn(),
  fetchSubmissionFieldLabels: vi.fn(async () => ({})),
  postSubmissionReview: vi.fn(),
  requestSubmissionPreview: vi.fn(),
}));
vi.mock("../../../shared/api/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/api/http")>()),
  apiDownload: vi.fn(),
}));

function detail({ canReview = true, taskId = 8 } = {}): SubmissionDetail {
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
    capabilities: { can_review: canReview, can_export: false },
  };
}

/**
 * Review feedback is reported through the app toast (title + server reason as body).
 * Render a toast node like AppToastProvider does — title + body text, error role —
 * so the feedback is visible in the DOM.
 */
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
const approve = () => screen.getByRole<HTMLButtonElement>("button", { name: "Phê duyệt" });
const requestRevision = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Yêu cầu chỉnh sửa" });
const writeFeedback = async (value: string) =>
  fireEvent.change(await feedback(), { target: { value } });

beforeEach(() => {
  vi.mocked(fetchSubmissionDetail).mockResolvedValue(detail());
  vi.mocked(postSubmissionReview).mockResolvedValue({} as ReviewCreateResponse);
  // afterEach's resetAllMocks drops the implementation, so re-install it per test.
  showToast.mockImplementation(renderToast);
});

afterEach(() => {
  cleanup();
  document.querySelectorAll('[data-testid="toast"]').forEach((node) => node.remove());
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("UC-B05 reviewing a Submission", () => {
  it.each([
    ["Phê duyệt", "approved"],
    ["Yêu cầu chỉnh sửa", "revision_requested"],
  ])("%s sends %s with the feedback, then reloads", async (label, decision) => {
    openPage();
    await writeFeedback("Cần sửa mục 2");

    fireEvent.click(screen.getByRole("button", { name: label }));

    await waitFor(() => expect(fetchSubmissionDetail).toHaveBeenCalledTimes(2));
    expect(vi.mocked(postSubmissionReview).mock.calls).toEqual([
      [2, { decision, feedback: "Cần sửa mục 2" }],
    ]);
  });

  it("locks both decisions while one is being sent", async () => {
    vi.mocked(postSubmissionReview).mockReturnValue(new Promise(() => {}));
    openPage();
    await feedback();

    fireEvent.click(approve());

    expect(approve().disabled).toBe(true);
    expect(requestRevision().disabled).toBe(true);
    expect((await feedback()).disabled).toBe(true);
  });

  it("keeps the feedback and does not reload when the connection drops", async () => {
    vi.mocked(postSubmissionReview).mockRejectedValue(new TypeError("Failed to fetch"));
    openPage();
    await writeFeedback("Cần sửa mục 2");

    fireEvent.click(requestRevision());

    // The network error is announced through an error toast (title + "Vui lòng thử lại.").
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Không thể gửi kết quả duyệt. Vui lòng thử lại.",
    );
    expect(showToast).toHaveBeenLastCalledWith(
      "Không thể gửi kết quả duyệt.",
      "Không thể gửi kết quả duyệt. Vui lòng thử lại.",
      "error",
    );
    expect((await feedback()).value).toBe("Cần sửa mục 2");
    expect(requestRevision().disabled).toBe(false);
    expect(fetchSubmissionDetail).toHaveBeenCalledTimes(1);
  });

  it("explains that a newer Submission exists and stops offering a review", async () => {
    vi.mocked(fetchSubmissionDetail).mockResolvedValueOnce(detail());
    vi.mocked(fetchSubmissionDetail).mockResolvedValue(detail({ canReview: false }));
    vi.mocked(postSubmissionReview).mockRejectedValue(
      new ApiError("Đã có bài nộp mới hơn.", 409, { code: "SUBMISSION_NOT_LATEST" }),
    );
    openPage();
    await writeFeedback("Cần sửa mục 2");
    fireEvent.click(requestRevision());
    await screen.findByText("Bản nộp lịch sử");

    expect(showToast).toHaveBeenLastCalledWith(
      "Không thể gửi kết quả duyệt.",
      "Đã có bài nộp mới hơn.",
      "error",
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "Không thể gửi kết quả duyệt. Đã có bài nộp mới hơn.",
    );
    expect(screen.queryByRole("button", { name: "Phê duyệt" })).toBeNull();
  });
});

describe("opening a Submission", () => {
  it("refuses a Submission that belongs to another Task", async () => {
    vi.mocked(fetchSubmissionDetail).mockResolvedValue(detail({ taskId: 99 }));
    openPage();

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Không tìm thấy bài nộp thuộc công việc này.",
    );
    expect(screen.queryByText("15000000")).toBeNull();
    expect(screen.queryByRole("button", { name: "Phê duyệt" })).toBeNull();
  });

  it.each(["/tasks/8/submissions/abc", "/tasks/8/submissions/0", "/tasks/-1/submissions/2"])(
    "rejects the invalid address %s without calling the API",
    (path) => {
      openPage(path);

      expect(screen.getByRole("alert").textContent).toBe("Đường dẫn bài nộp không hợp lệ.");
      expect(fetchSubmissionDetail).not.toHaveBeenCalled();
    },
  );

  it("shows the server's reason when it cannot be loaded", async () => {
    vi.mocked(fetchSubmissionDetail).mockRejectedValue(new ApiError("Không tìm thấy bài nộp.", 404));
    openPage();

    expect((await screen.findByRole("alert")).textContent).toBe("Không tìm thấy bài nộp.");
  });

  it("releases the PDF when the page is left", async () => {
    // jsdom has no blob URLs.
    const revoke = vi.fn();
    URL.createObjectURL = () => "blob:pdf";
    URL.revokeObjectURL = revoke;
    vi.mocked(requestSubmissionPreview).mockResolvedValue({
      id: 5,
      submission_id: 2,
      format: "pdf",
      purpose: "preview",
      content_url: "/api/render-snapshots/5/content",
    });
    vi.mocked(apiDownload).mockResolvedValue({ blob: new Blob(), filename: null, headers: new Headers() });
    const page = openPage();
    fireEvent.click(await screen.findByRole("button", { name: "Xem trước PDF" }));
    expect((await screen.findByTitle<HTMLIFrameElement>("Xem trước PDF SUB-2")).getAttribute("src")).toBe(
      "blob:pdf",
    );
    expect(revoke).not.toHaveBeenCalled();

    page.unmount();

    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:pdf");
  });
});
