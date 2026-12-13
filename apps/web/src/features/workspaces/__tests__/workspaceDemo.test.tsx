// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setDemoMode, setDevEnabled } from "../../../figma-app/demoMode";
import type { WorkspaceView } from "../../../shared/api/contracts";
import { WorkspaceDetailPage } from "../WorkspaceDetailPage";
import { WorkspacesPage } from "../WorkspacesPage";
import { getWorkspace, getWorkspaceDemo } from "../api";
import { click, createTestView, typeText } from "../__tests__/dom";

vi.mock("../api", () => ({
  addWorkspaceMember: vi.fn(),
  createWorkspace: vi.fn(),
  getWorkspace: vi.fn(),
  getWorkspaceDemo: vi.fn(),
  listWorkspaceMembers: vi.fn(async () => ({ items: [], next_cursor: null })),
  listWorkspaces: vi.fn(),
  removeWorkspaceMember: vi.fn(),
  updateWorkspaceMember: vi.fn(),
}));

vi.mock("../../tasks/api", () => ({
  listWorkspaceTasks: vi.fn(async () => ({ items: [], next_cursor: null })),
}));

const demoWorkspace: WorkspaceView = {
  id: 1,
  name: "Ban Tổ chức",
  slug: "mock-workspace-1",
  created_at: "2026-12-05T09:15:00Z",
  membership: { role: "admin", can_assign: true },
  capabilities: { can_manage_members: true, can_assign: true },
};

const response = (body: unknown) => async () =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

const view = createTestView();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("localStorage", {
    getItem: () => null, setItem: () => undefined, removeItem: () => undefined,
  });
  setDemoMode(false);
  setDevEnabled(true);
  vi.stubGlobal("fetch", vi.fn(response({
    mock_data: true,
    mock_label: "MOCK_DATA",
    items: [{ id: 1, name: "Ban Tổ chức", role: "admin", member_count: 5 }],
  })));
  vi.mocked(getWorkspaceDemo).mockResolvedValue(demoWorkspace);
});

describe("Workspaces demo list", () => {
  it("renders the MOCK_DATA badge on each row of the shared list card", async () => {
    setDemoMode(true);
    await view.render(<MemoryRouter><WorkspacesPage /></MemoryRouter>);
    const row = view.element("ul.fapp-row-list > li.fapp-row-item");
    expect(row.querySelector(".fapp-demo-badge")?.textContent).toContain("MOCK_DATA");
    expect(row.querySelector(".fapp-row-sub")?.textContent).toBe("5 thành viên");
    expect(row.querySelector("a.fapp-row-title")?.getAttribute("href")).toBe("/app/workspaces/1");
  });

  it("adds a locally created workspace to the same rows", async () => {
    setDemoMode(true);
    await view.render(<MemoryRouter><WorkspacesPage /></MemoryRouter>);
    await typeText(view.element<HTMLInputElement>('[aria-label="Tên không gian làm việc mới"]'), "Nhóm thử");
    await click(view.button("Tạo"));
    const rows = [...view.container.querySelectorAll("ul.fapp-row-list > li.fapp-row-item")];
    expect(rows).toHaveLength(2);
    // A workspace created in the demo is prepended and marked as demo data too.
    expect(rows[0]?.textContent).toContain("Nhóm thử");
    expect(rows[0]?.querySelector(".fapp-chip-violet")?.textContent).toBe("Quản trị viên");
  });
});

describe("Workspace demo detail", () => {
  it("lists members through the mock feed with the shared row markup", async () => {
    setDemoMode(true);
    // The demo detail reads the `/mock` member feed, never the real endpoint.
    vi.stubGlobal("fetch", vi.fn(response({
      mock_data: true,
      mock_label: "MOCK_DATA",
      items: [
        { user_id: 1, display_name: "Trưởng ban Bình", role: "admin", can_assign: true, is_active: true },
        { user_id: 2, display_name: "Phó ban Chi", role: "member", can_assign: false, is_active: false },
      ],
    })));
    const render = () => view.render(
      <MemoryRouter initialEntries={["/app/workspaces/1?tab=members"]}>
        <Routes>
          <Route path="/app/workspaces/:workspaceId" element={<WorkspaceDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await render();
    // Settle the member feed that the header chip waits on.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await render();
    expect(getWorkspaceDemo).toHaveBeenCalledWith(1, expect.anything());
    expect(getWorkspace).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain("Ban Tổ chức");
    // The header chip counts the demo member feed (2 rows), not the list card's count.
    expect(view.container.textContent).toContain("2 thành viên");
    // The mock-only role select rides on the same fapp row classes.
    const roleSelect = view.element<HTMLSelectElement>('select[aria-label="Vai trò của Trưởng ban Bình"]');
    expect(roleSelect.value).toBe("admin");
    expect(roleSelect.closest("li.fapp-row-item")).not.toBeNull();
  });

  it("follows the demo cursors so all 20 workspaces load", async () => {
    // Three pages of a 20-row demo feed, served through the mock cursor.
    const page = (from: number, next: string | null) => ({
      mock_data: true,
      mock_label: "MOCK_DATA",
      items: Array.from({ length: from === 17 ? 4 : 8 }, (_, index) => ({
        id: from + index, name: `Không gian ${from + index}`, role: "member", member_count: 3,
      })),
      next_cursor: next,
    });
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      const body = url.includes("mock%3A8")
        ? page(9, "mock:16")
        : url.includes("mock%3A16")
          ? page(17, null)
          : page(1, "mock:8");
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    setDemoMode(true);

    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<MemoryRouter><WorkspacesPage /></MemoryRouter>);
      });
      await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(urls.filter((url) => url.includes("/api/workspaces/mock"))).toHaveLength(3);
      // All 20 workspaces are loaded, but the card shows one page of five.
      expect(container.querySelectorAll("li.fapp-row-item")).toHaveLength(5);
      expect(container.querySelector(".fapp-pager-label")?.textContent).toBe("1/4");
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("opens on the group overview by default", async () => {
    setDemoMode(true);
    vi.stubGlobal("fetch", vi.fn(response({
      mock_data: true,
      mock_label: "MOCK_DATA",
      items: [{ user_id: 1, display_name: "Trưởng ban Bình", role: "admin", can_assign: true, is_active: true }],
    })));
    const render = () => view.render(
      <MemoryRouter initialEntries={["/app/workspaces/1?tab=overview"]}>
        <Routes>
          <Route path="/app/workspaces/:workspaceId" element={<WorkspaceDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await render();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await render();
    expect(view.element(".fapp-overview-grid")).not.toBeNull();
    expect(view.container.textContent).toContain("Trưởng ban Bình");
    expect(view.container.querySelector(".fapp-table")).toBeNull();
    expect(view.container.textContent).toContain("MOCK_DATA");
  });
});
