// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskSummary } from "../../../shared/api/contracts";
import { listSubtasks } from "../api";
import { SubtasksTab } from "../SubtasksTab";

vi.mock("../api", () => ({
  listSubtasks: vi.fn(),
}));

vi.mock("../CreateSubtaskForm", () => ({
  CreateSubtaskForm: ({
    parentAssignmentId,
    onCancel,
    onCreated,
  }: {
    parentAssignmentId: number;
    onCancel: () => void;
    onCreated: () => void;
  }) => (
    <div data-testid="create-subtask-form" data-parent={parentAssignmentId}>
      <button type="button" onClick={onCancel}>
        Mock cancel
      </button>
      <button type="button" onClick={onCreated}>
        Mock created
      </button>
    </div>
  ),
}));

const subtaskActive: TaskSummary = {
  id: 101,
  workspace_id: 7,
  workspace_name: "Đội Kinh phí",
  template_id: 2,
  template_name: "Tờ trình",
  title: "Tính mục kinh phí",
  kind: "subtask",
  status: "active",
  due_at: "2026-12-30T10:00:00Z",
  created_at: "2026-12-20T08:00:00Z",
};

const subtaskCancelled: TaskSummary = {
  ...subtaskActive,
  id: 102,
  title: "Rà soát nhân sự",
  status: "cancelled",
  due_at: null,
};

function TargetTaskProbe() {
  const { pathname, state } = useLocation();
  return <output data-testid="nav-probe">{JSON.stringify({ pathname, state })}</output>;
}

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("SubtasksTab interactions", () => {
  it("loads subtasks, displays statuses/due dates, and forwards back-navigation state", async () => {
    vi.mocked(listSubtasks).mockResolvedValue({
      items: [subtaskActive, subtaskCancelled],
      next_cursor: null,
    });

    render(
      <MemoryRouter initialEntries={["/app/tasks/12?tab=subtasks"]}>
        <Routes>
          <Route
            path="/app/tasks/:taskId"
            element={
              <SubtasksTab
                taskId={12}
                parentAssignmentId={44}
                canCreate
                parentTaskTitle="Lập tờ trình MHX"
                navSection="workspaces"
              />
            }
          />
          <Route path="/app/tasks/101" element={<TargetTaskProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Tính mục kinh phí")).toBeTruthy();
    expect(screen.getByText("Rà soát nhân sự")).toBeTruthy();
    expect(screen.getByText(/Trạng thái: Đang hoạt động/)).toBeTruthy();
    expect(screen.getByText(/Trạng thái: Đã hủy/)).toBeTruthy();
    expect(screen.getByText(/Hạn:/)).toBeTruthy();

    fireEvent.click(screen.getAllByRole("link", { name: "Mở việc con" })[0]);
    const probe = JSON.parse(screen.getByTestId("nav-probe").textContent ?? "{}") as {
      pathname: string;
      state: { backTo: string; backLabel: string; navSection: string };
    };
    expect(probe.pathname).toBe("/app/tasks/101");
    expect(probe.state).toEqual({
      backTo: "/app/tasks/12?tab=subtasks",
      backLabel: "Việc cha: Lập tờ trình MHX",
      navSection: "workspaces",
    });
  });

  it("uses fallback backLabel when parentTaskTitle is omitted and shows empty state", async () => {
    vi.mocked(listSubtasks).mockResolvedValueOnce({ items: [subtaskActive], next_cursor: null });
    const { unmount } = render(
      <MemoryRouter initialEntries={["/app/tasks/12"]}>
        <Routes>
          <Route
            path="/app/tasks/:taskId"
            element={<SubtasksTab taskId={12} parentAssignmentId={44} canCreate={false} />}
          />
          <Route path="/app/tasks/101" element={<TargetTaskProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole("link", { name: "Mở việc con" }));
    expect(screen.getByTestId("nav-probe").textContent).toContain("Công việc cha #12");
    unmount();

    vi.mocked(listSubtasks).mockResolvedValueOnce({ items: [], next_cursor: null });
    render(
      <MemoryRouter>
        <SubtasksTab taskId={12} parentAssignmentId={44} canCreate={false} />
      </MemoryRouter>,
    );
    expect(await screen.findByText("Chưa có việc con nào được giao từ phân công này.")).toBeTruthy();
  });

  it("reloads with the selected status filter", async () => {
    vi.mocked(listSubtasks).mockResolvedValue({ items: [], next_cursor: null });

    render(
      <MemoryRouter>
        <SubtasksTab taskId={12} parentAssignmentId={44} canCreate />
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(listSubtasks).toHaveBeenCalledWith(44, { status: undefined, cursor: null }),
    );

    fireEvent.change(screen.getByLabelText("Lọc trạng thái việc con"), {
      target: { value: "cancelled" },
    });

    await waitFor(() =>
      expect(listSubtasks).toHaveBeenLastCalledWith(44, { status: "cancelled", cursor: null }),
    );
  });

  it("appends the next page when clicking Load more and hides the button once exhausted", async () => {
    vi.mocked(listSubtasks)
      .mockResolvedValueOnce({ items: [subtaskActive], next_cursor: "cur-2" })
      .mockResolvedValueOnce({ items: [subtaskCancelled], next_cursor: null });

    render(
      <MemoryRouter>
        <SubtasksTab taskId={12} parentAssignmentId={44} canCreate={false} />
      </MemoryRouter>,
    );

    const loadMore = await screen.findByRole("button", { name: "Tải thêm" });
    fireEvent.click(loadMore);

    expect(await screen.findByText("Rà soát nhân sự")).toBeTruthy();
    expect(screen.getByText("Tính mục kinh phí")).toBeTruthy();
    expect(listSubtasks).toHaveBeenLastCalledWith(44, { status: undefined, cursor: "cur-2" });
    expect(screen.queryByRole("button", { name: "Tải thêm" })).toBeNull();
  });

  it("toggles CreateSubtaskForm, closes on cancel, and reloads from page 1 on created", async () => {
    vi.mocked(listSubtasks)
      .mockResolvedValueOnce({ items: [], next_cursor: null })
      .mockResolvedValueOnce({ items: [subtaskActive], next_cursor: null });

    render(
      <MemoryRouter>
        <SubtasksTab taskId={12} parentAssignmentId={44} canCreate />
      </MemoryRouter>,
    );
    await waitFor(() => expect(listSubtasks).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Tạo việc con" }));
    expect(screen.getByTestId("create-subtask-form")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Đóng biểu mẫu" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Mock cancel" }));
    expect(screen.queryByTestId("create-subtask-form")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tạo việc con" }));
    fireEvent.click(screen.getByRole("button", { name: "Mock created" }));
    expect(screen.queryByTestId("create-subtask-form")).toBeNull();
    expect(await screen.findByText("Tính mục kinh phí")).toBeTruthy();
    expect(listSubtasks).toHaveBeenCalledTimes(2);
  });

  it("shows alert on initial load error and Load more error (including non-Error fallback)", async () => {
    vi.mocked(listSubtasks).mockRejectedValueOnce(new Error("Lỗi kết nối máy chủ"));
    const { unmount } = render(
      <MemoryRouter>
        <SubtasksTab taskId={12} parentAssignmentId={44} canCreate={false} />
      </MemoryRouter>,
    );
    expect((await screen.findByRole("alert")).textContent).toBe("Lỗi kết nối máy chủ");
    unmount();

    vi.mocked(listSubtasks)
      .mockResolvedValueOnce({ items: [subtaskActive], next_cursor: "cur-2" })
      .mockRejectedValueOnce("unexpected");
    render(
      <MemoryRouter>
        <SubtasksTab taskId={12} parentAssignmentId={44} canCreate={false} />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Tải thêm" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Không thể tải danh sách việc con.");
  });

  it("does not fetch when parentAssignmentId is null and ignores late resolves after unmount", async () => {
    const { unmount } = render(
      <MemoryRouter>
        <SubtasksTab taskId={12} parentAssignmentId={null} canCreate={false} />
      </MemoryRouter>,
    );
    expect(listSubtasks).not.toHaveBeenCalled();
    unmount();

    let resolveLate!: (value: { items: TaskSummary[]; next_cursor: string | null }) => void;
    vi.mocked(listSubtasks).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveLate = resolve;
      }),
    );
    const second = render(
      <MemoryRouter>
        <SubtasksTab taskId={12} parentAssignmentId={44} canCreate={false} />
      </MemoryRouter>,
    );
    second.unmount();
    resolveLate({ items: [subtaskActive], next_cursor: null });
    await Promise.resolve();
  });
});
