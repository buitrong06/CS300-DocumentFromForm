// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { listWorkspaces } from "../../features/workspaces/api";
import type { WorkspaceView } from "../../shared/api/contracts";
import { AssignTaskScreen } from "../screens/AssignTaskScreen";

vi.mock("../../features/workspaces/api", () => ({ listWorkspaces: vi.fn() }));

const workspace = (id: number, name: string, can_assign: boolean): WorkspaceView => ({
  id,
  slug: `ws-${id}`,
  name,
  created_at: "2026-12-01T02:00:00Z",
  membership: { role: "member", can_assign },
  capabilities: { can_manage_members: false, can_assign },
});
const allowed = workspace(1, "Ban Tổ chức", true);
const forbidden = workspace(2, "Ban Hậu cần", false);

async function openScreen() {
  render(
    <MemoryRouter>
      <AssignTaskScreen />
    </MemoryRouter>,
  );
  await act(async () => {});
}

const click = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await act(async () => {});
};
const emptyMessage = () => screen.queryByText(/Bạn chưa có quyền giao việc/);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("AssignTaskScreen", () => {
  it("offers only the Workspaces where the user may assign work", async () => {
    vi.mocked(listWorkspaces).mockResolvedValue({ items: [allowed, forbidden], next_cursor: null });
    await openScreen();

    expect(screen.getByRole("link", { name: "Ban Tổ chức" }).getAttribute("href")).toBe(
      "/app/workspaces/1/tasks/new",
    );
    expect(screen.queryByText("Ban Hậu cần")).toBeNull();
  });

  it("does not claim there is no Workspace while more pages remain", async () => {
    vi.mocked(listWorkspaces).mockResolvedValueOnce({ items: [forbidden], next_cursor: "trang-2" });
    vi.mocked(listWorkspaces).mockResolvedValueOnce({ items: [allowed], next_cursor: null });
    await openScreen();
    expect(emptyMessage()).toBeNull();

    await click("Tải thêm");

    expect(screen.getByRole("link", { name: "Ban Tổ chức" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tải thêm" })).toBeNull();
  });

  it("explains that no Workspace allows assigning once every page is loaded", async () => {
    vi.mocked(listWorkspaces).mockResolvedValue({ items: [forbidden], next_cursor: null });
    await openScreen();

    expect(emptyMessage()).not.toBeNull();
  });

  it("can reload after a failure", async () => {
    vi.mocked(listWorkspaces).mockRejectedValueOnce(new Error("Máy chủ bận."));
    vi.mocked(listWorkspaces).mockResolvedValueOnce({ items: [allowed], next_cursor: null });
    await openScreen();
    expect(screen.getByRole("alert").textContent).toContain("Máy chủ bận.");

    await click("Tải lại");

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("link", { name: "Ban Tổ chức" })).toBeTruthy();
  });
});
