// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AssignmentStatus } from "../../shared/api/contracts";
import type { MyAssignmentItem } from "../../features/tasks/types";
import { useAuth } from "../../features/auth/useAuth";
import { listMyAssignments } from "../../features/tasks/api";
import { apiJson, getDevPersonaUid, setDevPersonaUid } from "../../shared/api/http";
import { setDemoMode, setDevEnabled, useDemoMode } from "../demoMode";
import { Sidebar } from "../Sidebar";

vi.mock("../../features/auth/useAuth", () => ({
  useAuth: vi.fn(),
}));

vi.mock("../../features/tasks/api", () => ({
  listMyAssignments: vi.fn(),
}));

vi.mock("../../shared/api/http", () => ({
  apiJson: vi.fn(),
  getDevPersonaUid: vi.fn(),
  setDevPersonaUid: vi.fn(),
}));

vi.mock("../../shared/api/useDevPersonaRevision", () => ({
  useDevPersonaRevision: () => 0,
}));

vi.mock("../demoMode", () => ({
  setDemoMode: vi.fn(),
  setDevEnabled: vi.fn(),
  useDemoMode: vi.fn(() => false),
}));

function makeAssignment(id: number, status: AssignmentStatus): MyAssignmentItem {
  return {
    task: {
      id,
      workspace_id: 1,
      workspace_name: "Ban Tổ chức",
      template_id: 1,
      template_name: "Tờ trình",
      title: `Task ${id}`,
      kind: "task",
      status: "active",
      due_at: null,
      created_at: "2026-12-20T00:00:00Z",
    },
    assignment: {
      id,
      task_id: id,
      assignee_id: 2,
      assignee_display_name: "Chi",
      status,
      overdue: false,
      updated_at: "2026-12-20T00:00:00Z",
      draft_id: id,
      latest_submission_id: null,
    },
  };
}

function setAuthMode(mode: "dev" | "firebase") {
  vi.mocked(useAuth).mockReturnValue({
    mode,
    status: "authenticated",
    user: null,
    error: null,
    signIn: vi.fn(),
    signUp: vi.fn(),
    signInWithGoogle: vi.fn(),
    resetPassword: vi.fn(),
    signOut: vi.fn(),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  setAuthMode("firebase");
  vi.mocked(useDemoMode).mockReturnValue(false);
  vi.mocked(getDevPersonaUid).mockReturnValue(null);
  vi.mocked(listMyAssignments).mockResolvedValue({ items: [], next_cursor: null });
  vi.mocked(apiJson).mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe("Sidebar", () => {
  it("reads collapsed state from localStorage and falls back to expanded when storage throws", () => {
    window.localStorage.setItem("docfill:sidebar-collapsed", "1");
    const first = render(
      <MemoryRouter initialEntries={["/app/overview"]}>
        <Sidebar />
      </MemoryRouter>,
    );

    expect(first.container.querySelector("aside")?.className).toContain("is-collapsed");
    expect(screen.queryByText("DocFill")).toBeNull();
    expect(first.container.querySelector(".app-nav-divider")).not.toBeNull();
    expect(screen.getByTitle("Tổng quan")).toBeTruthy();
    first.unmount();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    const second = render(
      <MemoryRouter initialEntries={["/app/overview"]}>
        <Sidebar />
      </MemoryRouter>,
    );
    expect(second.container.querySelector("aside")?.className).not.toContain("is-collapsed");
    expect(screen.getByText("DocFill")).toBeTruthy();
  });

  it("toggles collapsed state, persists to localStorage, and ignores storage write errors", () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/app/overview"]}>
        <Sidebar />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Thu gọn thanh điều hướng" }));
    expect(container.querySelector("aside")?.className).toContain("is-collapsed");
    expect(window.localStorage.getItem("docfill:sidebar-collapsed")).toBe("1");

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    fireEvent.click(screen.getByRole("button", { name: "Mở rộng thanh điều hướng" }));
    expect(container.querySelector("aside")?.className).not.toContain("is-collapsed");
  });

  it("counts only pending assignment statuses in the My Tasks badge", async () => {
    vi.mocked(listMyAssignments).mockResolvedValue({
      items: [
        makeAssignment(1, "assigned"),
        makeAssignment(2, "in_progress"),
        makeAssignment(3, "revision_needed"),
        makeAssignment(4, "submitted"),
        makeAssignment(5, "approved"),
        makeAssignment(6, "cancelled"),
      ],
      next_cursor: null,
    });

    const { container } = render(
      <MemoryRouter initialEntries={["/app/tasks"]}>
        <Sidebar />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(container.querySelector(".app-nav-count")?.textContent).toBe("3");
    });
    expect(container.querySelectorAll(".app-nav-count")).toHaveLength(1);
  });

  it("swallows assignment fetch errors and aborts in-flight requests on unmount", async () => {
    let capturedSignal: AbortSignal | undefined;
    vi.mocked(listMyAssignments).mockImplementationOnce((_query, signal) => {
      capturedSignal = signal;
      return Promise.reject(new Error("offline"));
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/app/overview"]}>
        <Sidebar />
      </MemoryRouter>,
    );

    await waitFor(() => expect(listMyAssignments).toHaveBeenCalledTimes(1));
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });

  it("marks active nav items by /app root, path prefix, and location.state.navSection override", () => {
    const root = render(
      <MemoryRouter initialEntries={["/app"]}>
        <Sidebar />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Tổng quan" }).getAttribute("aria-current")).toBe("page");
    root.unmount();

    const prefix = render(
      <MemoryRouter initialEntries={["/app/workspaces/9"]}>
        <Sidebar />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole("link", { name: "Không gian làm việc" }).getAttribute("aria-current"),
    ).toBe("page");
    prefix.unmount();

    render(
      <MemoryRouter
        initialEntries={[{ pathname: "/app/tasks/9", state: { navSection: "workspaces" } }]}
      >
        <Sidebar />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole("link", { name: "Không gian làm việc" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.getByRole("link", { name: "Việc của tôi" }).getAttribute("aria-current")).toBeNull();
  });

  it("loads dev personas in dev mode, auto-selects first persona, and handles persona/demo switches", async () => {
    setAuthMode("dev");
    vi.mocked(apiJson).mockResolvedValue([
      { id: 1, firebase_uid: "dev-user-001", email: "a@test", display_name: "Admin An" },
      { id: 2, firebase_uid: "dev-user-002", email: "b@test", display_name: "Phó ban Chi" },
    ]);

    render(
      <MemoryRouter initialEntries={["/app/overview"]}>
        <Sidebar />
      </MemoryRouter>,
    );

    const select = (await screen.findByLabelText("Dev user")) as HTMLSelectElement;
    expect(setDevEnabled).toHaveBeenCalledWith(true);
    expect(select.value).toBe("dev-user-001");

    fireEvent.change(select, { target: { value: "dev-user-002" } });
    expect(setDevPersonaUid).toHaveBeenCalledWith("dev-user-002");

    fireEvent.click(screen.getByLabelText(/Dữ liệu minh hoạ/));
    expect(setDemoMode).toHaveBeenCalledWith(true);
  });

  it("skips dev personas in firebase mode and disables dev flag when persona fetch fails", async () => {
    const fb = render(
      <MemoryRouter initialEntries={["/app/overview"]}>
        <Sidebar />
      </MemoryRouter>,
    );
    expect(apiJson).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Dev user")).toBeNull();
    fb.unmount();

    setAuthMode("dev");
    vi.mocked(apiJson).mockRejectedValueOnce(new Error("prod backend"));
    render(
      <MemoryRouter initialEntries={["/app/overview"]}>
        <Sidebar />
      </MemoryRouter>,
    );
    await waitFor(() => expect(setDevEnabled).toHaveBeenCalledWith(false));
    expect(screen.queryByLabelText("Dev user")).toBeNull();
  });
});
