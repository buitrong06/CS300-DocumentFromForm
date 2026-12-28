// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AssignmentView, Page, TaskDetail } from "../../../shared/api/contracts";
import {
  fetchAssignmentSubmissions,
  fetchTaskAssignmentsForSubmissions,
  fetchTaskContextForSubmissions,
  type SubmissionHistoryItem,
} from "../api";
import { SubmissionsTab } from "../SubmissionsTab";

vi.mock("../api", () => ({
  fetchAssignmentSubmissions: vi.fn(),
  fetchTaskAssignmentsForSubmissions: vi.fn(),
  fetchTaskContextForSubmissions: vi.fn(),
}));

const assignment = (id: number, name: string): AssignmentView => ({
  id,
  task_id: 50,
  assignee_id: id,
  assignee_display_name: name,
  status: "submitted",
  overdue: false,
  updated_at: "2026-12-06T08:00:00Z",
  draft_id: null,
  latest_submission_id: null,
});
const lan = assignment(1, "Lan");
const minh = assignment(2, "Minh");

function history(codes: string[], next_cursor: string | null = null): Page<SubmissionHistoryItem> {
  return {
    items: codes.map((public_code, index) => ({
      id: index + 1,
      public_code,
      assignment_id: 1,
      source_draft_version: 1,
      created_at: "2026-12-06T08:00:00Z",
      is_latest: false,
      review: null,
    })),
    next_cursor,
  };
}

function taskContext(
  capabilities: Partial<TaskDetail["capabilities"]>,
  my_assignment: AssignmentView | null = null,
) {
  vi.mocked(fetchTaskContextForSubmissions).mockResolvedValue({
    my_assignment,
    capabilities: { can_view_submissions: true, can_view_progress: true, ...capabilities },
  } as TaskDetail);
}

async function openTab(assignments?: AssignmentView[]) {
  render(
    <MemoryRouter>
      <SubmissionsTab taskId={50} assignments={assignments} />
    </MemoryRouter>,
  );
  await act(async () => {});
}

const codes = () => screen.queryAllByText(/^SUB-/).map((item) => item.textContent);
const choose = (id: number) =>
  fireEvent.change(screen.getByLabelText("Người nhận:"), { target: { value: String(id) } });

beforeEach(() => {
  vi.mocked(fetchTaskAssignmentsForSubmissions).mockResolvedValue({ assignments: [lan, minh] });
  vi.mocked(fetchAssignmentSubmissions).mockImplementation(async (id) => history([`SUB-${id}`]));
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("who may see the Submission history", () => {
  it("requests no history for a viewer without permission", async () => {
    taskContext({ can_view_submissions: false }, lan);
    await openTab();

    expect(screen.getByRole("alert").textContent).toBe(
      "Bạn không có quyền xem bài nộp của công việc này.",
    );
    expect(fetchTaskAssignmentsForSubmissions).not.toHaveBeenCalled();
    expect(fetchAssignmentSubmissions).not.toHaveBeenCalled();
  });

  it("shows an Assignee only their own history", async () => {
    taskContext({ can_view_progress: false }, minh);
    await openTab();

    expect(codes()).toEqual(["SUB-2"]);
    expect(screen.queryByLabelText("Người nhận:")).toBeNull();
    expect(fetchTaskAssignmentsForSubmissions).not.toHaveBeenCalled();
  });
});

describe("browsing the Submission history", () => {
  it("loads the history of the chosen recipient", async () => {
    taskContext({});
    await openTab();
    expect(codes()).toEqual(["SUB-1"]);

    choose(2);
    await act(async () => {});

    expect(codes()).toEqual(["SUB-2"]);
  });

  it("ignores a slow response for a recipient who is no longer chosen", async () => {
    let finishLan: (page: Page<SubmissionHistoryItem>) => void = () => {};
    vi.mocked(fetchAssignmentSubmissions).mockImplementation((id) =>
      id === 1
        ? new Promise((resolve) => (finishLan = resolve))
        : Promise.resolve(history(["SUB-2"])),
    );
    await openTab([lan, minh]);
    choose(2);
    await act(async () => {});

    await act(async () => finishLan(history(["SUB-1"])));

    expect(codes()).toEqual(["SUB-2"]);
  });

  it("appends the next page using the server's cursor", async () => {
    vi.mocked(fetchAssignmentSubmissions).mockResolvedValueOnce(history(["SUB-B"], "trang-2"));
    vi.mocked(fetchAssignmentSubmissions).mockResolvedValueOnce({
      ...history([]),
      items: [{ ...history(["SUB-A"]).items[0], id: 9 }],
    });
    await openTab([lan]);

    fireEvent.click(screen.getByRole("button", { name: "Tải thêm" }));
    await act(async () => {});

    expect(codes()).toEqual(["SUB-B", "SUB-A"]);
    expect(vi.mocked(fetchAssignmentSubmissions).mock.lastCall).toEqual([1, { cursor: "trang-2" }]);
    expect(screen.queryByRole("button", { name: "Tải thêm" })).toBeNull();
  });

  it("keeps the loaded history when the next page fails", async () => {
    vi.mocked(fetchAssignmentSubmissions).mockResolvedValueOnce(history(["SUB-B"], "trang-2"));
    vi.mocked(fetchAssignmentSubmissions).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await openTab([lan]);

    fireEvent.click(screen.getByRole("button", { name: "Tải thêm" }));
    await act(async () => {});

    expect(screen.getByRole("alert").textContent).toBe("Không thể tải thêm lịch sử bài nộp.");
    expect(codes()).toEqual(["SUB-B"]);
  });

  it("says so when nothing has been submitted", async () => {
    vi.mocked(fetchAssignmentSubmissions).mockResolvedValue(history([]));
    await openTab([lan]);

    expect(screen.getByText("Chưa có bài nộp nào cho phân công này.")).toBeTruthy();
  });
});
