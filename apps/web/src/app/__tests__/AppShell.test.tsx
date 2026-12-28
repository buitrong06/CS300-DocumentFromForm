// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAuth } from "../../features/auth/useAuth";
import { AppShell } from "../AppShell";

vi.mock("../../features/auth/useAuth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../features/auth/useAuth")>();
  return { ...actual, useAuth: vi.fn() };
});

vi.mock("../Sidebar", () => ({
  Sidebar: () => <nav data-testid="sidebar-stub" />,
}));

vi.mock("../NotificationBell", () => ({
  NotificationBell: ({ currentTitle }: { currentTitle: string }) => (
    <span data-testid="bell-stub">{currentTitle}</span>
  ),
}));

vi.mock("../screens/OverviewScreen", () => ({
  OverviewScreen: () => <div data-testid="screen-overview">Overview</div>,
}));

vi.mock("../screens/AssignTaskScreen", () => ({
  AssignTaskScreen: () => <div data-testid="screen-assign">Assign</div>,
}));

vi.mock("../screens/AccountScreens", () => ({
  ProfileScreen: ({ compact, onClose }: { compact?: boolean; onClose?: () => void }) => (
    <div data-testid={compact ? "profile-compact" : "profile-full"}>
      {onClose && (
        <button type="button" onClick={onClose}>
          Đóng hồ sơ
        </button>
      )}
    </div>
  ),
}));

vi.mock("../../features/template-authoring/TemplateImportPage", () => ({
  TemplateImportPage: () => <div data-testid="screen-template-import">TemplateImport</div>,
}));
vi.mock("../../features/presets/PresetsPage", () => ({
  PresetsPage: () => <div data-testid="screen-presets">Presets</div>,
}));
vi.mock("../../features/presets/PresetImportPage", () => ({
  PresetImportPage: () => <div data-testid="screen-preset-import">PresetImport</div>,
}));
vi.mock("../../features/presets/PresetDetailPage", () => ({
  PresetDetailPage: () => <div data-testid="screen-preset-detail">PresetDetail</div>,
}));
vi.mock("../../features/library/LibraryPage", () => ({
  LibraryPage: () => <div data-testid="screen-library">Library</div>,
}));
vi.mock("../../features/document-filling/DraftEditorPage", () => ({
  DraftEditorPage: () => <div data-testid="screen-draft-editor">DraftEditor</div>,
}));
vi.mock("../../features/workspaces/WorkspacesPage", () => ({
  WorkspacesPage: () => <div data-testid="screen-workspaces">Workspaces</div>,
}));
vi.mock("../../features/workspaces/WorkspaceDetailPage", () => ({
  WorkspaceDetailPage: () => <div data-testid="screen-workspace-detail">WorkspaceDetail</div>,
}));
vi.mock("../../features/tasks/CreateTaskPage", () => ({
  CreateTaskPage: () => <div data-testid="screen-create-task">CreateTask</div>,
}));
vi.mock("../../features/tasks/MyTasksPage", () => ({
  MyTasksPage: () => <div data-testid="screen-my-tasks">MyTasks</div>,
}));
vi.mock("../../features/tasks/TaskDetailPage", () => ({
  TaskDetailPage: () => <div data-testid="screen-task-detail">TaskDetail</div>,
}));
vi.mock("../../features/submissions/SubmissionDetailPage", () => ({
  SubmissionDetailPage: () => <div data-testid="screen-submission-detail">SubmissionDetail</div>,
}));
vi.mock("../../features/apply-inbox/InboxPage", () => ({
  InboxPage: () => <div data-testid="screen-inbox">Inbox</div>,
}));

function PathProbe() {
  const { pathname } = useLocation();
  return <output data-testid="current-path">{pathname}</output>;
}

function renderShell(initialPath: string) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <PathProbe />
      <Routes>
        <Route path="/app/*" element={<AppShell />} />
      </Routes>
    </MemoryRouter>,
  );
}

function mockUser(displayName: string | null) {
  vi.mocked(useAuth).mockReturnValue({
    mode: "dev",
    status: "authenticated",
    user: displayName
      ? {
          id: 1,
          firebase_uid: "u1",
          email: "an@example.test",
          display_name: displayName,
          auth_mode: "dev_bypass",
        }
      : null,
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
  mockUser("Nguyễn Văn An");
});

afterEach(() => {
  cleanup();
});

describe("AppShell", () => {
  it.each([
    ["/app/presets/12", "Chi tiết preset", "screen-preset-detail"],
    ["/app/workspaces/5/tasks/new", "Giao việc mới", "screen-create-task"],
    ["/app/workspaces/5", "Chi tiết Workspace", "screen-workspace-detail"],
    ["/app/tasks/7/submissions/9", "Chi tiết bài nộp", "screen-submission-detail"],
    ["/app/tasks/7", "Chi tiết công việc", "screen-task-detail"],
    ["/app/inbox", "Thông báo", "screen-inbox"],
    ["/app/presets/import", "Import preset", "screen-preset-import"],
    ["/app/tasks/assign", "Giao việc", "screen-assign"],
  ])("resolves page title and renders route %s", async (path, title, testId) => {
    renderShell(path);
    expect(await screen.findByTestId(testId)).toBeTruthy();
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    expect(screen.getByTestId("bell-stub").textContent).toBe(title);
  });

  it("hides shell PageHeader on editor routes and sets is-editor-route except on /app/forms/new", async () => {
    const createView = renderShell("/app/forms/new");
    expect(await screen.findByTestId("screen-template-import")).toBeTruthy();
    expect(screen.queryByTestId("bell-stub")).toBeNull();
    expect(createView.container.querySelector(".app-shell")?.className).not.toContain(
      "is-editor-route",
    );
    createView.unmount();

    const draftView = renderShell("/app/drafts/30");
    expect(await screen.findByTestId("screen-draft-editor")).toBeTruthy();
    expect(screen.queryByTestId("bell-stub")).toBeNull();
    expect(draftView.container.querySelector(".app-shell")?.className).toContain("is-editor-route");
  });

  it("applies is-wide-grid only on /app/forms and /app/presets", async () => {
    const library = renderShell("/app/forms");
    expect(await screen.findByTestId("screen-library")).toBeTruthy();
    expect(library.container.querySelector(".app-page-body")?.className).toContain("is-wide-grid");
    library.unmount();

    const presets = renderShell("/app/presets");
    expect(await screen.findByTestId("screen-presets")).toBeTruthy();
    expect(presets.container.querySelector(".app-page-body")?.className).toContain("is-wide-grid");
    presets.unmount();

    const tasks = renderShell("/app/tasks");
    expect(await screen.findByTestId("screen-my-tasks")).toBeTruthy();
    expect(tasks.container.querySelector(".app-page-body")?.className).not.toContain("is-wide-grid");
  });

  it("renders signed-in user initials and anonymous placeholder avatar", () => {
    const signedIn = renderShell("/app/overview");
    const avatarBtn = screen.getByRole("button", { name: /Nguyễn Văn An/ });
    expect(avatarBtn.getAttribute("title")).toBe("Nguyễn Văn An - Hồ sơ cá nhân");
    expect(avatarBtn.textContent).toContain("NA");
    signedIn.unmount();

    mockUser(null);
    const anon = renderShell("/app/overview");
    const placeholderBtn = screen.getByTitle("Hồ sơ cá nhân");
    expect(anon.container.querySelector(".app-avatar.is-placeholder")).not.toBeNull();
    expect(placeholderBtn.textContent).toBe("");
  });

  it("opens profile popover on avatar click and closes on Escape (ignoring other keys)", () => {
    renderShell("/app/overview");
    const avatarBtn = screen.getByRole("button", { name: /Nguyễn Văn An/ });
    expect(avatarBtn.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(avatarBtn);
    expect(avatarBtn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("dialog", { name: "Hồ sơ cá nhân" })).toBeTruthy();
    expect(screen.getByTestId("profile-compact")).toBeTruthy();

    fireEvent.keyDown(window, { key: "Enter" });
    expect(screen.getByRole("dialog", { name: "Hồ sơ cá nhân" })).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Hồ sơ cá nhân" })).toBeNull();
  });

  it("closes profile popover via backdrop mousedown, backdrop click, and compact ProfileScreen onClose", () => {
    const { container } = renderShell("/app/overview");
    const avatarBtn = screen.getByRole("button", { name: /Nguyễn Văn An/ });

    fireEvent.click(avatarBtn);
    fireEvent.mouseDown(container.querySelector(".app-profile-backdrop")!);
    expect(screen.queryByRole("dialog", { name: "Hồ sơ cá nhân" })).toBeNull();

    fireEvent.click(avatarBtn);
    fireEvent.click(container.querySelector(".app-profile-backdrop")!);
    expect(screen.queryByRole("dialog", { name: "Hồ sơ cá nhân" })).toBeNull();

    fireEvent.click(avatarBtn);
    fireEvent.click(screen.getByRole("button", { name: "Đóng hồ sơ" }));
    expect(screen.queryByRole("dialog", { name: "Hồ sơ cá nhân" })).toBeNull();
  });

  it.each([
    ["/app/forms/extract", "/app/forms/new"],
    ["/app/forms/config", "/app/forms"],
    ["/app/forms/checklist", "/app/forms"],
    ["/app/forms/finalize", "/app/forms"],
    ["/app/tasks/fill", "/app/tasks"],
    ["/app/tasks/check", "/app/tasks"],
    ["/app/tasks/export", "/app/tasks"],
    ["/app/team", "/app/workspaces"],
    ["/app/workspace", "/app/workspaces"],
    ["/app/unknown-route", "/app/overview"],
  ])("redirects legacy or unknown route %s to %s", async (from, expected) => {
    renderShell(from);
    expect(screen.getByTestId("current-path").textContent).toBe(expected);
  });
});
