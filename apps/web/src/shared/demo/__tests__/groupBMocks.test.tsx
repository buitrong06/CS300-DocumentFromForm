import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setDemoMode, setDevEnabled } from "../../../figma-app/demoMode";
import { ApplyTab } from "../../../features/apply-inbox/ApplyTab";
import { InboxPage } from "../../../features/apply-inbox/InboxPage";
import { SubmissionDetailPage } from "../../../features/submissions/SubmissionDetailPage";
import { SubmissionsTab } from "../../../features/submissions/SubmissionsTab";
import { TaskDiscussion } from "../../../features/workspaces/TaskDiscussion";
import { WorkspaceMembersMock } from "../../../features/workspaces/WorkspaceMembers.mock";
import { WorkspacesPage } from "../../../features/workspaces/WorkspacesPage";
import { loadMock } from "../mockData";
import {
  getTaskDetail,
  getTaskProgress,
  listMyAssignments,
  listWorkspaceMembersForTask,
  listWorkspaceTasks,
  listTemplatesForTask,
} from "../../../features/tasks/api";

function demoStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  } as Storage;
}

function withRouter(element: React.ReactNode, path = "/app/tasks/5", route = "/app/tasks/:taskId") {
  return renderToString(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={route} element={element} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Group B placeholders", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", demoStorage());
    setDemoMode(false);
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", demoStorage());
    setDemoMode(false);
    setDevEnabled(true);
  });

  it("keeps the real components while demo mode is off", () => {
    const submissions = withRouter(<SubmissionsTab taskId={5} />);
    expect(submissions).toContain("Chưa có bài nộp nào cho phân công này.");
    expect(submissions).not.toContain("MOCK_DATA");

    const apply = withRouter(<ApplyTab taskId={5} />);
    expect(apply).toContain("Tích hợp kết quả");
    expect(apply).not.toContain("MOCK_DATA");

    const inbox = withRouter(<InboxPage />, "/app/inbox", "/app/inbox");
    expect(inbox).toContain("Thông báo gần đây");
    expect(inbox).not.toContain("MOCK_DATA");

    const workspaces = withRouter(<WorkspacesPage />, "/app/workspaces", "/app/workspaces");
    expect(workspaces).toContain("Các không gian đang có");
    expect(workspaces).not.toContain("MOCK_DATA");

    const discussion = withRouter(
      <TaskDiscussion taskId={5} myAssignmentId={null} canViewDiscussion canComment />,
    );
    expect(discussion).toContain("Thảo luận");
    expect(discussion).not.toContain("MOCK_DATA");
  });

  it("renders a labelled mock section for every pending slice when demo mode is on", () => {
    setDemoMode(true);

    expect(withRouter(<SubmissionsTab taskId={5} />)).toContain("MOCK_DATA");
    expect(
      withRouter(<SubmissionDetailPage />, "/app/tasks/5/submissions/902", "/app/tasks/:taskId/submissions/:submissionId"),
    ).toContain("MOCK_DATA");
    expect(withRouter(<ApplyTab taskId={5} />)).toContain("MOCK_DATA");
    expect(withRouter(<InboxPage />, "/app/inbox", "/app/inbox")).toContain("MOCK_DATA");
    // The workspace list card is server-rendered with a note; the amber badge rides on
    // each loaded row, so the note is what proves the demo branch rendered.
    expect(withRouter(<WorkspacesPage />, "/app/workspaces", "/app/workspaces")).toContain(
      "Không gian làm việc tạo ở đây chỉ tồn tại trên màn hình minh hoạ.",
    );
    expect(
      withRouter(
        <TaskDiscussion taskId={5} myAssignmentId={11} canViewDiscussion canComment />,
      ),
    ).toContain("MOCK_DATA");
    expect(
      renderToString(
        <MemoryRouter>
          <WorkspaceMembersMock workspaceId={7} />
        </MemoryRouter>,
      ),
    ).toContain("MOCK_DATA");
  });

  it("renders the same structural classes in demo and real Workspace screens", () => {
    setDemoMode(true);
    const demo = withRouter(<WorkspacesPage />, "/app/workspaces", "/app/workspaces");
    setDemoMode(false);
    const real = withRouter(<WorkspacesPage />, "/app/workspaces", "/app/workspaces");
    const structural = (html: string) =>
      [...new Set(html.match(/class="([^"]*)"/g) ?? [])]
        .map((match) => match.slice(7, -1).split(" ").filter((name) => name.startsWith("fapp-")))
        .flat()
        .sort();

    const demoClasses = structural(demo);
    const realClasses = structural(real);
    expect(demoClasses).toEqual(expect.arrayContaining(["fapp-card", "fapp-input", "fapp-btn-primary"]));
    expect(realClasses).toEqual(expect.arrayContaining(["fapp-card", "fapp-input", "fapp-btn-primary"]));
    // The demo note is the only demo-only class; nothing uses another design source.
    expect(demoClasses.filter((name) => !realClasses.includes(name))).toEqual(["fapp-demo-note"]);
    expect(real).not.toContain("workspace-flow");
  });

  it("falls back to the real empty state once non-development is detected", () => {
    setDemoMode(true);
    setDevEnabled(false);

    const submissions = withRouter(<SubmissionsTab taskId={5} />);
    expect(submissions).toContain("Chưa có bài nộp nào cho phân công này.");
    expect(submissions).not.toContain("MOCK_DATA");
  });

  it("keeps the discussion read-only rules in demo mode", () => {
    setDemoMode(true);
    const hidden = withRouter(
      <TaskDiscussion taskId={5} myAssignmentId={null} canViewDiscussion={false} canComment={false} />,
    );
    expect(hidden).toContain("Bạn không có quyền xem thảo luận");
    expect(hidden).not.toContain("MOCK_DATA");
  });

  it("only rewrites to the /mock route while demo mode is on", async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () =>
        new Response(JSON.stringify({ mock_data: true, mock_label: "MOCK_DATA", items: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await loadMock("/api/tasks/5/submissions");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/api/tasks/5/submissions");

    setDemoMode(true);
    await loadMock("/api/tasks/5/submissions");
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/api/tasks/5/submissions/mock");
    vi.unstubAllGlobals();
  });

  it("points every Task read at its /mock twin while demo mode is on", async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () =>
        new Response(JSON.stringify({ items: [], next_cursor: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await listMyAssignments({ status: "in_progress" });
    await getTaskDetail(1);
    await getTaskProgress(1);
    await listWorkspaceTasks(1, { status: "active" });
    await listTemplatesForTask();
    await listWorkspaceMembersForTask(1);

    const urls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(urls.every((url) => !url.includes("/mock"))).toBe(true);

    setDemoMode(true);
    await listMyAssignments({ status: "in_progress" });
    await getTaskDetail(1);
    await getTaskProgress(1);
    await listWorkspaceTasks(1, { status: "active" });
    await listTemplatesForTask();
    await listWorkspaceMembersForTask(1);

    const demoUrls = fetchMock.mock.calls.slice(urls.length).map((call) => String(call[0]));
    expect(demoUrls.map((url) => url.split("?")[0])).toEqual([
      expect.stringMatching(/\/api\/me\/assignments\/mock$/),
      expect.stringMatching(/\/api\/tasks\/1\/mock$/),
      expect.stringMatching(/\/api\/tasks\/1\/progress\/mock$/),
      expect.stringMatching(/\/api\/workspaces\/1\/tasks\/mock$/),
      expect.stringMatching(/\/api\/templates\/mock$/),
      expect.stringMatching(/\/api\/workspaces\/1\/members\/mock$/),
    ]);
    vi.unstubAllGlobals();
  });
});
