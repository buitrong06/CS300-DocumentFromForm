import { beforeEach, describe, expect, it, vi } from "vitest";

import { listWorkspaceTasks } from "../../tasks/api";
import type { TaskCardItem } from "../../tasks/types";
import { loadRecentWorkspaceTasks, toDemoRecentRows } from "../view/recentTasks";

vi.mock("../../tasks/api", () => ({ listWorkspaceTasks: vi.fn() }));

const task = (id: number, created_at: string): TaskCardItem => ({
  id,
  workspace_id: 7,
  workspace_name: "Ban Tổ chức",
  template_id: 1,
  template_name: "Tờ trình",
  title: `Việc ${id}`,
  kind: "task",
  status: "active",
  due_at: null,
  created_at,
});

beforeEach(() => vi.resetAllMocks());

describe("loadRecentWorkspaceTasks", () => {
  it("returns the newest Tasks first, up to the limit", async () => {
    vi.mocked(listWorkspaceTasks).mockResolvedValue({
      items: [3, 6, 1, 5, 2, 4].map((day) => task(day, `2026-12-0${day}T08:00:00Z`)),
      next_cursor: null,
    });

    const recent = await loadRecentWorkspaceTasks(7);

    expect(recent.map((item) => item.id)).toEqual([6, 5, 4, 3, 2]);
    expect(listWorkspaceTasks).toHaveBeenCalledWith(7, { limit: 5 });
  });
});

describe("toDemoRecentRows", () => {
  it.each([[undefined], [null], [{ items: [] }], ["text"]])("treats %j as an empty list", (items) => {
    expect(toDemoRecentRows(items)).toEqual([]);
  });

  it("skips malformed rows and shows the viewer's Assignment status", () => {
    const valid = { task: task(1, "2026-12-01T08:00:00Z"), assignment: { status: "submitted" } };

    const rows = toDemoRecentRows([null, 5, { task: valid.task }, valid]);

    expect(rows).toEqual([expect.objectContaining({ id: 1, statusLabel: "Đã nộp" })]);
  });
});
