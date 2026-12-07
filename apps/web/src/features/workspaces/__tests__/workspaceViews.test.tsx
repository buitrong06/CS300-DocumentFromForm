// @vitest-environment jsdom

import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceMemberView, WorkspaceView } from "../../../shared/api/contracts";
import { ApiError } from "../../../shared/api/http";
import { WorkspaceDetailPage } from "../WorkspaceDetailPage";
import { WorkspacesPage } from "../WorkspacesPage";
import {
  addWorkspaceMember, createWorkspace, getWorkspace, listWorkspaceMembers,
  listWorkspaces, removeWorkspaceMember,
} from "../api";
import { click, createTestView, typeText } from "./dom";

vi.mock("../api", () => ({
  addWorkspaceMember: vi.fn(),
  createWorkspace: vi.fn(),
  getWorkspace: vi.fn(),
  listWorkspaceMembers: vi.fn(),
  listWorkspaces: vi.fn(),
  removeWorkspaceMember: vi.fn(),
  updateWorkspaceMember: vi.fn(),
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

const view = createTestView();

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listWorkspaces).mockResolvedValue({ items: [], next_cursor: null });
  vi.mocked(getWorkspace).mockResolvedValue(workspace);
  vi.mocked(listWorkspaceMembers).mockResolvedValue({ items: [admin, member], next_cursor: null });
});

function openMembers() {
  return view.render(
    <MemoryRouter initialEntries={["/app/workspaces/8?tab=members"]}>
      <Routes><Route path="/app/workspaces/:workspaceId" element={<WorkspaceDetailPage />} /></Routes>
    </MemoryRouter>,
  );
}

describe("UC-B01 Workspaces", () => {
  it("keeps the entered name after the server rejects it", async () => {
    vi.mocked(createWorkspace).mockRejectedValue(new ApiError("Tên Workspace không hợp lệ.", 422, {
      code: "INVALID_WORKSPACE_NAME",
      field_errors: [{ field: "name", code: "INVALID_WORKSPACE_NAME", message: "Tên không hợp lệ." }],
    }));
    await view.render(<MemoryRouter><WorkspacesPage /></MemoryRouter>);
    const input = view.element<HTMLInputElement>("input[required]");
    await typeText(input, "Ban điều phối");
    await click(view.button("Tạo không gian làm việc"));
    expect(createWorkspace).toHaveBeenCalledWith("Ban điều phối");
    expect(view.element('[role="alert"]').textContent).toBe("Tên Workspace không hợp lệ.");
    expect(input.value).toBe("Ban điều phối");
  });

  it("hides membership actions for a viewer without the management capability", async () => {
    vi.mocked(getWorkspace).mockResolvedValue({
      ...workspace,
      membership: { role: "member", can_assign: true },
      capabilities: { can_manage_members: false, can_assign: true },
    });
    await openMembers();
    expect(view.container.textContent).toContain(member.display_name);
    expect(view.container.querySelector('input[type="email"]')).toBeNull();
    expect(view.container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(view.container.querySelector(`[aria-label="Gỡ ${member.display_name}"]`)).toBeNull();
  });

  it("shows admins' role-based permission even when their membership flag is false", async () => {
    await openMembers();
    const adminRow = [...view.container.querySelectorAll("li")].find((row) =>
      row.textContent?.includes(admin.display_name)
    );
    expect(adminRow?.textContent).toContain("Có quyền giao việc theo vai trò quản trị viên");
    expect(adminRow?.querySelector('input[type="checkbox"]')).toBeNull();
    expect(view.element<HTMLInputElement>(`[aria-label="Quyền giao việc của ${member.display_name}"]`).checked).toBe(false);
  });

  it("removes the member only after confirmation", async () => {
    vi.mocked(listWorkspaceMembers).mockResolvedValueOnce({ items: [admin, member], next_cursor: null });
    vi.mocked(removeWorkspaceMember).mockImplementation(async () => {
      vi.mocked(listWorkspaceMembers).mockResolvedValue({ items: [admin], next_cursor: null });
    });
    await openMembers();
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

  it.each([422, 409])("preserves the add-member form after API error %i", async (status) => {
    const error = new ApiError("Không thể thêm thành viên.", status);
    vi.mocked(addWorkspaceMember).mockRejectedValue(error);
    await openMembers();
    const email = view.element<HTMLInputElement>('input[type="email"]');
    await typeText(email, "binh@example.test");
    const canAssign = view.element<HTMLInputElement>('form input[type="checkbox"]');
    await click(canAssign);
    await click(view.button("Thêm thành viên"));
    expect(addWorkspaceMember).toHaveBeenCalledWith(workspace.id, "binh@example.test", true);
    expect(view.element('[role="alert"]').textContent).toBe(error.message);
    expect(email.value).toBe("binh@example.test");
    expect(canAssign.checked).toBe(true);
  });
});
