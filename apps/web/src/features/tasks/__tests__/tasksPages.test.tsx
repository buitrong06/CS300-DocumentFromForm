import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { CreateTaskPage } from "../CreateTaskPage";
import { MyTasksPage } from "../MyTasksPage";
import { TaskDetailPage } from "../TaskDetailPage";
import { WorkspaceTasksList } from "../WorkspaceTasksList";
import * as tasksApi from "../api";

describe("TV2 tasks pages", () => {
  it("renders WorkspaceTasksList with create task link and filters", () => {
    const html = renderToString(
      <MemoryRouter>
        <WorkspaceTasksList workspaceId={7} canAssign />
      </MemoryRouter>,
    );

    expect(html).toContain('aria-label="Danh sách công việc trong Workspace"');
    expect(html).toContain('aria-label="Trạng thái phân công"');
    expect(html).toContain("/app/workspaces/7/tasks/new");
    expect(html).toContain("Giao việc mới");
  });

  it("hides the create task action from members without permission", () => {
    const html = renderToString(
      <MemoryRouter><WorkspaceTasksList workspaceId={7} canAssign={false} /></MemoryRouter>,
    );
    expect(html).not.toContain("/app/workspaces/7/tasks/new");
  });

  it("renders MyTasksPage with status, search, and sort controls", () => {
    const html = renderToString(
      <MemoryRouter>
        <MyTasksPage />
      </MemoryRouter>,
    );

    expect(html).toContain("Việc của tôi");
    expect(html).toContain("Sắp xếp theo tên");
    expect(html).toContain("Sắp xếp theo hạn");
    expect(html).toContain("Sắp xếp theo ngày giao");
  });

  it("renders CreateTaskPage loading state for workspace route", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app/workspaces/5/tasks/new"]}>
        <Routes>
          <Route path="/app/workspaces/:workspaceId/tasks/new" element={<CreateTaskPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(html).toContain("Đang tải dữ liệu giao việc");
  });

  it("renders TaskDetailPage loading or invalid state cleanly", () => {
    const loadingHtml = renderToString(
      <MemoryRouter initialEntries={["/app/tasks/12"]}>
        <Routes>
          <Route path="/app/tasks/:taskId" element={<TaskDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(loadingHtml).toContain("Đang tải chi tiết công việc");

    const invalidHtml = renderToString(
      <MemoryRouter initialEntries={["/app/tasks/abc"]}>
        <Routes>
          <Route path="/app/tasks/:taskId" element={<TaskDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(invalidHtml).toContain("Mã công việc không hợp lệ.");
  });

  it("builds correct query strings for listMyAssignments and listWorkspaceTasks", async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () =>
        new Response(JSON.stringify({ items: [], next_cursor: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await tasksApi.listMyAssignments({ workspace_id: 3, status: "in_progress", overdue: true });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/api/me/assignments?workspace_id=3&status=in_progress&overdue=true",
    );

    await tasksApi.listWorkspaceTasks(9, { status: "active", assignment_status: "submitted" });
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
      "/api/workspaces/9/tasks?status=active&assignment_status=submitted",
    );

    vi.unstubAllGlobals();
  });
});
