// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceView } from "../../../shared/api/contracts";
import { listWorkspaces } from "../../workspaces/api";
import { listMyAssignments, listWorkspaceTasks } from "../api";
import { MyTasksPage } from "../MyTasksPage";
import type { MyAssignmentItem, TaskCardItem } from "../types";

vi.mock("../api", () => ({ listMyAssignments: vi.fn(), listWorkspaceTasks: vi.fn() }));
vi.mock("../../workspaces/api", () => ({ listWorkspaces: vi.fn() }));
vi.mock("../../auth/useAuth", () => {
  const user = { id: 5, display_name: "Trưởng ban" };
  return { useAuth: () => ({ user }) };
});

const task = (id: number, title: string, overrides: Partial<TaskCardItem> = {}): TaskCardItem => ({
  id,
  workspace_id: 7,
  workspace_name: "Ban Tổ chức",
  template_id: 11,
  template_name: "Tờ trình",
  title,
  kind: "task",
  status: "active",
  due_at: null,
  created_at: `2026-12-0${id}T02:00:00Z`,
  assigner_display_name: "Trưởng ban",
  ...overrides,
});
const mine = (card: TaskCardItem, overdue = false): MyAssignmentItem => ({
  task: card,
  assignment: {
    id: card.id * 10,
    task_id: card.id,
    assignee_id: 5,
    assignee_display_name: "Trưởng ban",
    status: "assigned",
    overdue,
    updated_at: "2026-12-05T02:00:00Z",
    draft_id: null,
    latest_submission_id: null,
  },
});

function Address() {
  return <output data-testid="address">{useLocation().search}</output>;
}

async function openPage(search = "") {
  render(
    <MemoryRouter initialEntries={[`/app/tasks${search}`]}>
      <MyTasksPage />
      <Address />
    </MemoryRouter>,
  );
  await settle();
}

async function settle() {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const titles = () => [...document.querySelectorAll("tbody .app-row-title")].map((link) => link.textContent);
const lastQuery = () => vi.mocked(listMyAssignments).mock.lastCall?.[0];
const sortBy = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  vi.mocked(listMyAssignments).mockResolvedValue({
    items: [
      mine(task(1, "An toàn", { due_at: "2026-12-20T00:00:00Z", workspace_name: "Ban Hậu cần" })),
      mine(task(2, "Kinh phí", { due_at: null, template_name: "Công văn" })),
      mine(task(3, "Đón tiếp", { due_at: "2026-12-15T00:00:00Z" }), true),
    ],
    next_cursor: null,
  });
  vi.mocked(listWorkspaces).mockResolvedValue({
    items: [{ id: 7 }, { id: 8 }] as WorkspaceView[],
    next_cursor: null,
  });
  vi.mocked(listWorkspaceTasks).mockResolvedValue({ items: [], next_cursor: null });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("My Tasks: assigned to me", () => {
  it.each([
    ["?status=submitted", "submitted", "submitted"],
    ["?status=khong-co", "", undefined],
  ])("opens %s with the status filter '%s'", async (search, shown, requested) => {
    await openPage(search);

    expect(screen.getByLabelText<HTMLSelectElement>("Lọc theo trạng thái").value).toBe(shown);
    expect(lastQuery()?.status).toBe(requested);
  });

  it("opens ?overdue=1 with the overdue filter on, and asks the API for overdue work", async () => {
    await openPage("?overdue=1");

    expect(screen.getByLabelText<HTMLInputElement>("Chỉ quá hạn").checked).toBe(true);
    expect(lastQuery()?.overdue).toBe(true);
    expect(titles()).toEqual(["Đón tiếp"]);

    fireEvent.click(screen.getByLabelText("Chỉ quá hạn"));
    await settle();
    expect(lastQuery()?.overdue).toBeUndefined();
    expect(titles()).toHaveLength(3);
  });

  it.each([
    ["title", " KINH phí ", ["Kinh phí"]],
    ["Workspace", "hậu cần", ["An toàn"]],
    ["Template", "công VĂN", ["Kinh phí"]],
    ["nothing", "không khớp", []],
  ])("searches by %s without regard to letter case", async (_name, query, expected) => {
    await openPage();

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: query } });

    expect(titles()).toEqual(expected);
    expect(screen.queryByText("Không có công việc nào phù hợp.") !== null).toBe(expected.length === 0);
  });

  it("sorts by name in Vietnamese order and by due date with undated work last", async () => {
    await openPage();
    expect(titles()).toEqual(["Đón tiếp", "Kinh phí", "An toàn"]);

    sortBy(/theo tên/);
    expect(titles()).toEqual(["An toàn", "Đón tiếp", "Kinh phí"]);

    sortBy(/theo hạn/);
    sortBy(/theo hạn/);
    expect(screen.getByRole("button", { name: "Sắp xếp theo hạn ↑" })).toBeTruthy();
    expect(titles()).toEqual(["Đón tiếp", "An toàn", "Kinh phí"]);
  });
});

describe("My Tasks: delegated by me", () => {
  it("switches view through the address, so the tab can be linked to", async () => {
    vi.mocked(listWorkspaceTasks).mockResolvedValue({
      items: [task(4, "Việc tôi giao")],
      next_cursor: null,
    });
    await openPage();

    fireEvent.click(screen.getByRole("tab", { name: "Tôi đã giao / Điều phối" }));
    await settle();

    expect(screen.getByTestId("address").textContent).toBe("?view=delegated");
    // Both Workspaces return the same Task: it is listed once.
    expect(titles()).toEqual(["Việc tôi giao"]);

    fireEvent.click(screen.getByRole("tab", { name: "Được giao cho tôi" }));
    await settle();
    expect(screen.getByTestId("address").textContent).toBe("");
    expect(titles()).toHaveLength(3);
  });

  it("includes Tasks of Workspaces beyond the first page", async () => {
    vi.mocked(listWorkspaces).mockImplementation(async (cursor) =>
      cursor === null
        ? { items: [{ id: 7 }] as WorkspaceView[], next_cursor: "page-2" }
        : { items: [{ id: 8 }] as WorkspaceView[], next_cursor: null },
    );
    vi.mocked(listWorkspaceTasks).mockImplementation(async (workspaceId) => ({
      items: workspaceId === 8 ? [task(4, "Việc ở không gian mới nhất")] : [],
      next_cursor: null,
    }));

    await openPage("?view=delegated");

    expect(titles()).toEqual(["Việc ở không gian mới nhất"]);
  });

  it("still lists the other Workspaces when one cannot be loaded", async () => {
    vi.mocked(listWorkspaceTasks).mockImplementation(async (workspaceId) => {
      if (workspaceId === 7) throw new Error("Máy chủ bận.");
      return {
        items: [
          task(4, "Việc tôi giao"),
          task(5, "Việc người khác giao", { assigner_display_name: "Phó ban" }),
        ],
        next_cursor: null,
      };
    });
    await openPage("?view=delegated");
    expect(titles()).toEqual(["Việc tôi giao"]);
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(screen.getByLabelText("Chỉ việc do tôi giao"));
    expect(titles()).toEqual(["Việc người khác giao", "Việc tôi giao"]);
  });
});
