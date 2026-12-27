import { renderToString } from "react-dom/server";
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { Sidebar } from "../../../app/Sidebar";
import { DraftEditorPage } from "../../document-filling/DraftEditorPage";
import { MyTasksPage } from "../MyTasksPage";
import { TaskDetailPage } from "../TaskDetailPage";

describe("back to the fixed parent", () => {
  it("offers 'Việc của tôi' on the task detail while it is still loading", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app/tasks/12"]}>
        <Routes>
          <Route path="/app/tasks/:taskId" element={<TaskDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(html).toContain("Đang tải chi tiết công việc…");
    expect(html).toContain("ui-skeleton-detail");
    expect(html).toContain('class="app-back"');
    expect(html).toContain('href="/app/tasks"');
    expect(html).toContain("Việc của tôi");
  });

  it("offers the same back link while the draft editor is loading", () => {
    const router = createMemoryRouter([
      { path: "/drafts/:draftId", element: <DraftEditorPage /> },
    ], { initialEntries: ["/drafts/42"] });
    const html = renderToString(<RouterProvider router={router} />);

    expect(html).toContain("Đang tải Bản nháp…");
    expect(html).toContain("ui-skeleton-preview");
    expect(html).toContain('href="/app/tasks"');
    expect(html).toContain("Việc của tôi");
  });

  it("preserves contextual return path and sidebar anchor when navigating from a Workspace", () => {
    const entry = {
      pathname: "/app/tasks/12",
      state: {
        backTo: "/app/workspaces/7?tab=tasks",
        backLabel: "Ban Tổ chức",
        navSection: "workspaces",
      },
    };
    const html = renderToString(
      <MemoryRouter initialEntries={[entry]}>
        <Sidebar />
        <Routes>
          <Route path="/app/tasks/:taskId" element={<TaskDetailPage />} />
        </Routes>
      </MemoryRouter>,
    ).replace(/<!-- -->/g, "");

    expect(html).toContain('href="/app/workspaces/7?tab=tasks"');
    expect(html).toContain("← Ban Tổ chức");
    expect(html).toMatch(/aria-current="page"[^>]*href="\/app\/workspaces"/);
  });

  it("exposes both Assigned-to-me and Delegated-by-me tabs on MyTasksPage", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app/tasks"]}>
        <MyTasksPage />
      </MemoryRouter>,
    );

    expect(html).toContain("Được giao cho tôi");
    expect(html).toContain("Tôi đã giao / Điều phối");
    expect(html).toContain('href="/app/tasks/assign"');
  });
});
