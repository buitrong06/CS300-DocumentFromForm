// @vitest-environment jsdom

import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Page } from "../../../shared/api/contracts";
import { createTestView } from "../../workspaces/__tests__/dom";
import { MyTasksPage } from "../MyTasksPage";
import { WorkspaceTasksList } from "../WorkspaceTasksList";
import * as tasksApi from "../api";
import type { MyAssignmentItem, TaskCardItem } from "../types";

vi.mock("../api", () => ({
  listMyAssignments: vi.fn(),
  listWorkspaceTasks: vi.fn(),
}));

const view = createTestView();

// Each test installs its own feed; a stale implementation must not leak over.
beforeEach(() => {
  vi.mocked(tasksApi.listMyAssignments).mockReset();
  vi.mocked(tasksApi.listWorkspaceTasks).mockReset();
});

const workspace = {
  id: 7,
  name: "Ban Tổ chức",
  role: "admin" as const,
  capabilities: { can_manage_members: true, can_assign: true },
};

function taskCard(id: number): TaskCardItem {
  return {
    id,
    workspace_id: 7,
    workspace_name: "Ban Tổ chức",
    template_id: 11,
    template_name: "Tờ trình kinh phí",
    title: `Công việc ${id}`,
    kind: "task",
    status: "active",
    due_at: null,
    created_at: "2026-12-01T02:00:00Z",
  };
}

/** A cursor feed over `total` items with pages of `size`. */
function feed(total: number, size = 10) {
  return async (cursor: string | null): Promise<Page<number>> => {
    const offset = cursor === null ? 0 : Number(cursor);
    const count = Math.max(0, Math.min(size, total - offset));
    return {
      items: Array.from({ length: count }, (_, index) => offset + index + 1),
      next_cursor: offset + count < total ? String(offset + count) : null,
    };
  };
}

/**
 * Same feed shape as the task list, mapped onto assignment rows.
 * `listMyAssignments` takes one query object (not `(cursor, signal)`).
 */
function assignments(total: number, size = 10) {
  return async (query?: { cursor?: string | null }): Promise<Page<MyAssignmentItem>> => {
    const next = await feed(total, size)(query?.cursor ?? null);
    return {
      items: next.items.map((id) => ({
        task: taskCard(id),
        assignment: {
          id: id * 10,
          task_id: id,
          assignee_id: 2,
          assignee_display_name: "Phó ban Chi",
          status: "assigned",
          overdue: false,
          updated_at: "2026-12-05T02:00:00Z",
          draft_id: null,
          latest_submission_id: null,
        },
      })),
      next_cursor: next.next_cursor,
    };
  };
}

async function settle() {
  // The prefetch chain is serialized and React schedules commits across tasks:
  // flush both microtasks and timers until everything has landed.
  for (let tick = 0; tick < 5; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe("two-column tasks lists", () => {
  it("mounts one page: two columns of five rows", async () => {
    vi.mocked(tasksApi.listWorkspaceTasks).mockImplementation(async (_id, query) => {
      const next = await feed(30)(query?.cursor ?? null);
      return { items: next.items.map(taskCard), next_cursor: next.next_cursor };
    });

    await view.render(<MemoryRouter><WorkspaceTasksList workspace={workspace} /></MemoryRouter>);
    await settle();
    await settle();

    const columns = [...view.container.querySelectorAll("ul.app-column")];
    expect(columns).toHaveLength(2);
    expect(columns.map((column) => column.querySelectorAll("li").length)).toEqual([5, 5]);

    // Column-wise: the left column reads 1–5, the right 6–10.
    expect(columns[0]?.querySelector("li h3")?.textContent).toBe("Công việc 1");
    expect(columns[1]?.querySelector("li h3")?.textContent).toBe("Công việc 6");
  });

  it("never renders a scrolling container or a load-more button", async () => {
    vi.mocked(tasksApi.listWorkspaceTasks).mockImplementation(async (_id, query) => {
      const next = await feed(30)(query?.cursor ?? null);
      return { items: next.items.map(taskCard), next_cursor: next.next_cursor };
    });

    await view.render(<MemoryRouter><WorkspaceTasksList workspace={workspace} /></MemoryRouter>);
    await settle();
    await settle();

    const list = view.element(".app-two-column-list");
    expect(list.getAttribute("style")).toBeNull();
    expect(view.container.querySelector(".app-scroll")).toBeNull();
    expect(view.container.textContent).not.toContain("Tải thêm");
    expect(view.container.querySelectorAll("li").length).toBe(10);
  });

  it("prefetches ahead so the next page needs no further request", async () => {
    const load = vi.fn(async (_id: number, query?: { cursor?: string | null }) => {
      const next = await feed(30)(query?.cursor ?? null);
      return { items: next.items.map(taskCard), next_cursor: next.next_cursor };
    });
    vi.mocked(tasksApi.listWorkspaceTasks).mockImplementation(load as never);

    await view.render(<MemoryRouter><WorkspaceTasksList workspace={workspace} /></MemoryRouter>);
    await settle();
    await settle();

    // Visible page 1 plus two pages ahead: three requests, all without a click.
    expect(load.mock.calls.length).toBe(3);
    const before = load.mock.calls.length;
    (view.button("Trang sau") as HTMLButtonElement).click();
    await settle();
    // Page 2 was already buffered by the prefetch.
    expect(load.mock.calls.length).toBe(before);
    expect(view.container.querySelector("ul.app-column li h3")?.textContent).toBe("Công việc 11");
  });

  it("keeps a short page column-wise: all rows in the left column", async () => {
    vi.mocked(tasksApi.listWorkspaceTasks).mockImplementation(async (_id, query) => {
      const next = await feed(3)(query?.cursor ?? null);
      return { items: next.items.map(taskCard), next_cursor: next.next_cursor };
    });

    await view.render(<MemoryRouter><WorkspaceTasksList workspace={workspace} /></MemoryRouter>);
    await settle();

    // Column-wise: 1-3 fill the left column top-to-bottom; the right one stays empty.
    const columns = [...view.container.querySelectorAll("ul.app-column")];
    expect(columns).toHaveLength(2);
    expect(columns.map((column) => column.querySelectorAll("li").length)).toEqual([3, 0]);
  });

  it("puts the pager above the list, matching My Tasks", async () => {
    vi.mocked(tasksApi.listWorkspaceTasks).mockImplementation(async (_id, query) => {
      const next = await feed(30)(query?.cursor ?? null);
      return { items: next.items.map(taskCard), next_cursor: next.next_cursor };
    });

    await view.render(<MemoryRouter><WorkspaceTasksList workspace={workspace} /></MemoryRouter>);
    await settle();

    const pager = view.element(".app-pager");
    const list = view.element(".app-two-column-list");
    // DOCUMENT_POSITION_FOLLOWING: the list comes after the pager.
    expect(pager.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("asks the API for a whole page of items", async () => {
    const load = vi.fn(async (_id: number, query?: { cursor?: string | null }) => {
      const next = await feed(0)(query?.cursor ?? null);
      return { items: next.items.map(taskCard), next_cursor: next.next_cursor };
    });
    vi.mocked(tasksApi.listWorkspaceTasks).mockImplementation(load as never);

    await view.render(<MemoryRouter><WorkspaceTasksList workspace={workspace} /></MemoryRouter>);
    await settle();

    expect(load.mock.calls[0]?.[1]).toMatchObject({ limit: 10 });
  });

  it("shows the empty state only after the feed settles", async () => {
    vi.mocked(tasksApi.listWorkspaceTasks).mockResolvedValue({ items: [], next_cursor: null });

    await view.render(<MemoryRouter><WorkspaceTasksList workspace={workspace} /></MemoryRouter>);
    await settle();

    // An empty feed shows the empty state, and never a pager or a load-more button.
    expect(view.container.textContent).toContain("Chưa có công việc nào trong Workspace này.");
    expect(view.container.querySelector(".app-column")).toBeNull();
    expect(view.container.querySelector(".app-pager")).toBeNull();
    expect(view.container.textContent).not.toContain("Tải thêm");
  });
});

describe("My Tasks two-column window", () => {
  it("pages the assignment feed ten at a time without a load-more button", async () => {
    vi.mocked(tasksApi.listMyAssignments).mockImplementation(assignments(40));

    await view.render(<MemoryRouter><MyTasksPage /></MemoryRouter>);
    await settle();
    await settle();
    await settle();

    expect(view.container.querySelectorAll("ul.app-column")).toHaveLength(2);
    expect(view.container.querySelectorAll("li.app-task-card").length).toBe(10);
    expect(view.container.textContent).not.toContain("Tải thêm");
    // The feed is longer than the prefetch window, so the total is still unknown.
    expect(view.element(".app-pager-label").textContent).toBe("1/…");

    // Walking to the end settles the real page count.
    for (let page = 0; page < 3; page += 1) {
      view.button("Trang sau").click();
      await settle();
    }
    expect(view.element(".app-pager-label").textContent).toBe("4/4");
  });

  it("keeps 6-item pages in a row-major list instead of splitting 5 left and 1 right", async () => {
    vi.mocked(tasksApi.listMyAssignments).mockImplementation(assignments(6));

    await view.render(<MemoryRouter><MyTasksPage /></MemoryRouter>);
    await settle();
    await settle();

    const columns = [...view.container.querySelectorAll("ul.app-column")];
    expect(columns).toHaveLength(2);
    expect(columns.map((column) => column.querySelectorAll("li.app-task-card").length)).toEqual([6, 0]);
  });
});
