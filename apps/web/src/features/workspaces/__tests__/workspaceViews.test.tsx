// @vitest-environment jsdom

import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceMemberView, WorkspaceView } from "../../../shared/api/contracts";
import { ApiError } from "../../../shared/api/http";
import type { TaskCardItem } from "../../tasks/types";
import { WorkspaceDetailPage } from "../WorkspaceDetailPage";
import { WorkspacesPage } from "../WorkspacesPage";
import {
  addWorkspaceMember, createWorkspace, getWorkspace, listWorkspaceMembers,
  listWorkspaces, removeWorkspaceMember,
} from "../api";
import { listWorkspaceTasks } from "../../tasks/api";
import { act } from "react";

import { click, createTestView, typeText } from "./dom";

vi.mock("../api", () => ({
  addWorkspaceMember: vi.fn(),
  createWorkspace: vi.fn(),
  getWorkspace: vi.fn(),
  getWorkspaceDemo: vi.fn(),
  listWorkspaceMembers: vi.fn(),
  listWorkspaces: vi.fn(),
  removeWorkspaceMember: vi.fn(),
  updateWorkspaceMember: vi.fn(),
}));

vi.mock("../../tasks/api", () => ({
  listWorkspaceTasks: vi.fn(),
}));

const workspace: WorkspaceView = {
  id: 8,
  name: "Ban tổ chức",
  slug: "ban-to-chuc",
  created_at: "2026-12-06T08:00:00Z",
  membership: { role: "admin", can_assign: false },
  capabilities: { can_manage_members: true, can_assign: true },
};
const admin: WorkspaceMemberView = {
  user_id: 4, display_name: "Admin An", role: "admin", can_assign: false, is_active: true,
};
const member: WorkspaceMemberView = {
  user_id: 9, display_name: "Thành viên Bình", role: "member", can_assign: false, is_active: true,
};
const task = (id: number, title: string): TaskCardItem => ({
  id,
  workspace_id: 8,
  workspace_name: "Ban tổ chức",
  template_id: 3,
  template_name: "Tờ trình kinh phí",
  title,
  kind: "task",
  status: "active",
  due_at: "2026-12-20T09:00:00Z",
  created_at: `2026-12-0${id}T08:00:00Z`,
});

const view = createTestView();

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listWorkspaces).mockResolvedValue({ items: [], next_cursor: null });
  vi.mocked(getWorkspace).mockResolvedValue(workspace);
  vi.mocked(listWorkspaceMembers).mockResolvedValue({ items: [admin, member], next_cursor: null });
  vi.mocked(listWorkspaceTasks).mockResolvedValue({ items: [], next_cursor: null });
});

function openDetail(path = "/app/workspaces/8?tab=members") {
  return view.render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/app/workspaces/:workspaceId" element={<WorkspaceDetailPage />} /></Routes>
    </MemoryRouter>,
  );
}

function memberRow(name: string) {
  return [...view.container.querySelectorAll("li.app-row-item")].find((row) =>
    row.textContent?.includes(name)
  );
}

describe("UC-B01 Workspaces", () => {
  it("keeps the entered name after the server rejects it", async () => {
    vi.mocked(createWorkspace).mockRejectedValue(new ApiError("Tên Workspace không hợp lệ.", 422, {
      code: "INVALID_WORKSPACE_NAME",
      field_errors: [{ field: "name", code: "INVALID_WORKSPACE_NAME", message: "Tên không hợp lệ." }],
    }));
    await view.render(<MemoryRouter><WorkspacesPage /></MemoryRouter>);
    const input = view.element<HTMLInputElement>('[aria-label="Tên không gian làm việc mới"]');
    await typeText(input, "Ban điều phối");
    await click(view.button("Tạo"));
    expect(createWorkspace).toHaveBeenCalledWith("Ban điều phối");
    expect(view.element('[role="alert"]').textContent).toBe("Tên Workspace không hợp lệ.");
    expect(input.value).toBe("Ban điều phối");
  });

  it("renders the workspace list with the shared app card, input and row classes", async () => {
    vi.mocked(listWorkspaces).mockResolvedValue({
      items: [workspace, { ...workspace, id: 9, name: "Đội Kinh phí", membership: { role: "member", can_assign: false } }],
      next_cursor: null,
    });
    await view.render(<MemoryRouter><WorkspacesPage /></MemoryRouter>);

    expect(view.element(".app-card .app-section-title").textContent).toBe("Tạo không gian làm việc mới");
    expect(view.element<HTMLInputElement>("form input").classList.contains("app-input")).toBe(true);
    expect(view.button("Tạo").classList.contains("app-btn-primary")).toBe(true);

    const rows = [...view.container.querySelectorAll("ul.app-row-list > li.app-row-item")];
    expect(rows).toHaveLength(2);
    // Avatar initial of the last name word, clickable title, creation date, role chip.
    expect(rows[0]?.querySelector(".app-avatar-circle")?.textContent).toBe("C");
    expect(rows[0]?.querySelector("a.app-row-title")?.getAttribute("href")).toBe("/app/workspaces/8");
    expect(rows[0]?.querySelector(".app-row-sub")?.textContent).toBe("Tạo ngày 06/12/2026");
    expect(rows[0]?.querySelector(".app-chip-violet")?.textContent).toBe("Quản trị viên");
    expect(rows[1]?.querySelector(".app-chip-gray")?.textContent).toBe("Thành viên");
    // No member count is invented when the list API has none.
    expect(rows[0]?.textContent).not.toContain("thành viên");
  });

  it("filters the workspace list by the viewer's role", async () => {
    vi.mocked(listWorkspaces).mockResolvedValue({
      items: [
        workspace,
        { ...workspace, id: 9, name: "Đội Kinh phí", membership: { role: "member", can_assign: false } },
        { ...workspace, id: 10, name: "Ban Học tập", membership: { role: "member", can_assign: true } },
      ],
      next_cursor: null,
    });
    await view.render(<MemoryRouter><WorkspacesPage /></MemoryRouter>);

    const roles = () => [...view.container.querySelectorAll("ul.app-row-list > li.app-row-item")]
      .map((row) => row.querySelector("a.app-row-title")?.textContent);
    expect(roles()).toEqual(["Ban tổ chức", "Đội Kinh phí", "Ban Học tập"]);

    const select = view.element<HTMLSelectElement>('[aria-label="Lọc theo vai trò của bạn"]');
    expect(select.value).toBe("");

    const choose = async (value: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
        setter?.call(select, value);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };

    await choose("admin");
    expect(roles()).toEqual(["Ban tổ chức"]);

    await choose("member");
    expect(roles()).toEqual(["Đội Kinh phí", "Ban Học tập"]);

    await choose("");
    expect(roles()).toEqual(["Ban tổ chức", "Đội Kinh phí", "Ban Học tập"]);
  });

  it("says so when no workspace matches the chosen role", async () => {
    vi.mocked(listWorkspaces).mockResolvedValue({
      items: [{ ...workspace, id: 9, name: "Đội Kinh phí", membership: { role: "member", can_assign: false } }],
      next_cursor: null,
    });
    await view.render(<MemoryRouter><WorkspacesPage /></MemoryRouter>);

    const select = view.element<HTMLSelectElement>('[aria-label="Lọc theo vai trò của bạn"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      setter?.call(select, "admin");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(view.container.querySelectorAll("ul.app-row-list > li")).toHaveLength(0);
    expect(view.container.textContent).toContain("Bạn không có không gian nào với vai trò này.");
  });

  it("keeps the empty state in the list card", async () => {
    await view.render(<MemoryRouter><WorkspacesPage /></MemoryRouter>);
    expect(view.container.textContent).toContain("Bạn chưa tham gia không gian làm việc nào.");
    expect(view.container.querySelector(".app-pager")).toBeNull();
  });

  it("hides membership actions for a viewer without the management capability", async () => {
    vi.mocked(getWorkspace).mockResolvedValue({
      ...workspace,
      membership: { role: "member", can_assign: true },
      capabilities: { can_manage_members: false, can_assign: true },
    });
    await openDetail();
    expect(view.container.textContent).toContain(member.display_name);
    expect(view.container.querySelector('input[type="email"]')).toBeNull();
    expect(view.container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(view.container.querySelector(`[aria-label="Gỡ ${member.display_name}"]`)).toBeNull();
    // The invite action is only offered to member managers.
    expect(view.container.textContent).not.toContain("Mời thành viên");
  });

  it("shows admins' role-based permission even when their membership flag is false", async () => {
    await openDetail();
    const adminRow = memberRow(admin.display_name);
    expect(adminRow?.textContent).toContain("Có quyền giao việc theo vai trò quản trị viên");
    expect(adminRow?.querySelector('input[type="checkbox"]')).toBeNull();
    expect(view.element<HTMLInputElement>(`[aria-label="Quyền giao việc của ${member.display_name}"]`).checked).toBe(false);
  });

  it("removes the member only after confirmation", async () => {
    vi.mocked(listWorkspaceMembers).mockResolvedValueOnce({ items: [admin, member], next_cursor: null });
    vi.mocked(removeWorkspaceMember).mockImplementation(async () => {
      vi.mocked(listWorkspaceMembers).mockResolvedValue({ items: [admin], next_cursor: null });
    });
    await openDetail();
    const remove = view.element<HTMLButtonElement>(`[aria-label="Gỡ ${member.display_name}"]`);
    await click(remove);
    expect(view.element('[aria-label="Xác nhận gỡ thành viên"]').textContent).toContain(member.display_name);
    expect(removeWorkspaceMember).not.toHaveBeenCalled();
    await click(view.button("Hủy"));
    expect(removeWorkspaceMember).not.toHaveBeenCalled();
    await click(remove);
    await click(view.button("Xác nhận gỡ"));
    expect(removeWorkspaceMember).toHaveBeenCalledExactlyOnceWith(workspace.id, member.user_id);
    expect(view.container.querySelector(`[aria-label="Gỡ ${member.display_name}"]`)).toBeNull();
  });

  it("splits member management into an invite card and a group card", async () => {
    await openDetail("/app/workspaces/8?tab=members");

    const titles = [...view.container.querySelectorAll(".app-section-title")]
      .map((node) => node.textContent);
    expect(titles).toContain("Thêm thành viên");
    expect(titles).toContain("Thành viên trong nhóm");

    // The upper card keeps the email field and an assign switch.
    expect(view.element('[aria-label="Thêm thành viên"] input[type="email"]')).not.toBeNull();
    expect(view.element('[aria-label="Thêm thành viên"] input[type="checkbox"]')).not.toBeNull();
  });

  it("leaves Invite disabled because invitations are not implemented", async () => {
    await openDetail("/app/workspaces/8?tab=members");
    const invite = view.button("Mời");

    expect(invite.disabled).toBe(true);
    expect(invite.getAttribute("title")).toBe("Chức năng mời chưa được hỗ trợ");

    // Nothing is requested even when a matching email is typed.
    await typeText(view.element<HTMLInputElement>('[aria-label="Thêm thành viên"] input[type="email"]'), "chi@example.test");
    await click(invite);
    expect(addWorkspaceMember).not.toHaveBeenCalled();
  });

  it("shows matches in the invite card's result list, flagged when already a member", async () => {
    await openDetail("/app/workspaces/8?tab=members");

    // There is no user-directory endpoint yet, so the lookup can only match the
    // loaded member feed; the name is used as a stand-in for a missing email.
    await typeText(
      view.element<HTMLInputElement>('[aria-label="Thêm thành viên"] input[type="email"]'),
      "Bình",
    );
    // The lookup is debounced.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));

    const results = view.element('[aria-label="Kết quả tìm người dùng"]');
    expect(results.textContent).toContain("Thành viên Bình");
    expect(results.textContent).toContain("Đã là thành viên");
    // The result list is bounded: it scrolls instead of stretching the card.
    expect(results.classList.contains("app-user-results")).toBe(true);
  });

  it("says so when no user matches the typed email", async () => {
    await openDetail("/app/workspaces/8?tab=members");

    await typeText(
      view.element<HTMLInputElement>('[aria-label="Thêm thành viên"] input[type="email"]'),
      "khong-ai@example.test",
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));

    expect(view.container.querySelector('[aria-label="Kết quả tìm người dùng"]')).toBeNull();
    expect(view.container.textContent).toContain("Không tìm thấy người dùng với email này.");
  });

  it("wears the same design as the demo: header chips, tabs and member rows", async () => {
    await openDetail("/app/workspaces/8?tab=members");
    const header = view.element(".app-card");
    expect(header.textContent).toContain(workspace.name);
    expect(header.textContent).toContain("2 thành viên");
    expect(header.textContent).toContain("Quản trị viên");
    expect(header.querySelector('a[href="/app/workspaces/8?tab=members"]')).toBeNull();

    const tabs = [...view.container.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Tổng quan", "Công việc", "Thành viên"]);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);

    expect(memberRow(member.display_name)?.querySelector(".app-avatar-circle")?.textContent).toBe("B");
    expect(view.container.querySelector(".app-table")).toBeNull();
    expect(view.button("Mời").classList.contains("app-btn-primary")).toBe(true);
  });

  it("prioritizes the invite for a solo Workspace and assignment for an active Task tab", async () => {
    vi.mocked(listWorkspaceMembers).mockResolvedValueOnce({ items: [admin], next_cursor: null });
    await openDetail("/app/workspaces/8");
    const header = view.element(".app-card");
    expect(header.querySelector("a.app-btn-primary")?.textContent).toContain("Mời thành viên");

    vi.mocked(listWorkspaceMembers).mockResolvedValue({ items: [admin, member], next_cursor: null });
    await view.render(<MemoryRouter key="tasks" initialEntries={["/app/workspaces/8?tab=tasks"]}>
      <Routes><Route path="/app/workspaces/:workspaceId" element={<WorkspaceDetailPage />} /></Routes>
    </MemoryRouter>);
    expect(view.element(".app-card").querySelector("a.app-btn-primary")?.textContent).toContain("Giao việc mới");
  });

  it("opens the group overview by default with members and the latest tasks", async () => {
    vi.mocked(listWorkspaceTasks).mockResolvedValue({
      items: [task(1, "Lập tờ trình kinh phí"), task(2, "Kế hoạch truyền thông"), task(3, "Báo cáo tổng kết")],
      next_cursor: null,
    });
    await openDetail("/app/workspaces/8");

    const overview = view.element(".app-overview-grid");
    expect(overview.querySelector('[aria-label="Thành viên Workspace"]')?.textContent)
      .toContain(admin.display_name);
    expect(overview.querySelector('[aria-label="Công việc gần đây"]')?.textContent)
      .toContain("Lập tờ trình kinh phí");
    expect(overview.querySelector('a[href="/app/tasks/1"]')).not.toBeNull();
    expect(listWorkspaceTasks).toHaveBeenCalledWith(8, { limit: 5 });

    const tabs = [...view.container.querySelectorAll('[role="tab"]')];
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(view.element('[role="tabpanel"]').getAttribute("aria-labelledby")).toBe("workspace-overview-tab");
    // The read-only summary offers no management controls.
    expect(view.container.querySelector(".app-overview-grid input")).toBeNull();
  });

  it("limits the overview to the five most recent tasks", async () => {
    vi.mocked(listWorkspaceTasks).mockResolvedValue({
      items: Array.from({ length: 7 }, (_, index) => task(index + 1, `Việc ${index + 1}`)),
      next_cursor: null,
    });
    await openDetail("/app/workspaces/8");
    const recent = view.element('[aria-label="Công việc gần đây"]');
    expect(recent.querySelectorAll(".app-row-item")).toHaveLength(5);
    expect(recent.textContent).toContain("Việc 7");
    expect(recent.textContent).not.toContain("Việc 2");
  });

  it("keeps the tasks tab on WorkspaceTasksList inside a card", async () => {
    await openDetail("/app/workspaces/8?tab=tasks");
    expect(view.element('[role="tabpanel"]').querySelector(".app-card")).not.toBeNull();
    expect(view.element('[role="tabpanel"]').textContent).toContain("Các việc của Ban tổ chức");
  });
});
