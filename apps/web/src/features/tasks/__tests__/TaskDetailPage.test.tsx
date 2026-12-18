// @vitest-environment jsdom

import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AssignmentView, TaskDetail } from "../../../shared/api/contracts";
import { SubmissionsTab } from "../../submissions/SubmissionsTab";
import { TaskDiscussion } from "../../workspaces/TaskDiscussion";
import { click, createTestView } from "../../workspaces/__tests__/dom";
import { TaskDetailPage } from "../TaskDetailPage";
import { getTaskDetail, getTaskProgress, listWorkspaceMembersForTask } from "../api";

const authUser = { id: 12 };

vi.mock("../../auth/useAuth", () => ({
  useAuth: () => ({ user: authUser }),
}));

vi.mock("../api", () => ({
  cancelAssignment: vi.fn(),
  cancelTask: vi.fn(),
  getTaskDetail: vi.fn(),
  getTaskProgress: vi.fn(),
  listWorkspaceMembersForTask: vi.fn(),
  reassignAssignment: vi.fn(),
}));
vi.mock("../../submissions/SubmissionsTab", () => ({ SubmissionsTab: vi.fn(() => null) }));
vi.mock("../../workspaces/TaskDiscussion", () => ({ TaskDiscussion: vi.fn(() => null) }));

const assignment: AssignmentView = {
  id: 24,
  task_id: 50,
  assignee_id: 12,
  assignee_display_name: "Người nhận",
  status: "in_progress",
  overdue: false,
  updated_at: "2026-12-06T08:00:00Z",
  draft_id: 71,
  latest_submission_id: null,
};
const detail: TaskDetail = {
  task: {
    id: 50,
    workspace_id: 8,
    workspace_name: "Ban tổ chức",
    template_id: 9,
    template_name: "Tờ trình",
    title: "Chuẩn bị tờ trình",
    kind: "task",
    status: "active",
    due_at: null,
    created_at: "2026-12-06T08:00:00Z",
  },
  instructions: null,
  assigner_id: 5,
  assigner_display_name: "Người giao",
  my_assignment: assignment,
  capabilities: {
    can_cancel: true,
    can_view_progress: true,
    can_view_submissions: true,
    can_create_subtask: true,
    can_apply: true,
    can_view_discussion: true,
    can_comment: true,
  },
};
const view = createTestView();

beforeEach(() => {
  vi.resetAllMocks();
  authUser.id = 12;
  vi.mocked(getTaskDetail).mockResolvedValue(detail);
  vi.mocked(getTaskProgress).mockResolvedValue({
    assignments: [assignment],
    counts_by_status: { assigned: 0, in_progress: 1, submitted: 0, approved: 0, revision_needed: 0, cancelled: 0 },
    overdue_count: 0,
    subtasks: [],
  });
  vi.mocked(listWorkspaceMembersForTask).mockResolvedValue({ items: [], next_cursor: null });
});

async function openTask(tab: "discussion" | "submissions") {
  await view.render(
    <MemoryRouter initialEntries={[`/app/tasks/50?tab=${tab}`]}>
      <Routes><Route path="/app/tasks/:taskId" element={<TaskDetailPage />} /></Routes>
    </MemoryRouter>,
  );
  // TaskDetail schedules its initial fetch on the next timer turn.
  await act(async () => {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
  });
}

describe("TV2 Task detail tabs", () => {
  it("passes progress assignments and the viewer's Assignment and Draft to the relevant tabs", async () => {
    await openTask("discussion");
    expect(vi.mocked(TaskDiscussion).mock.lastCall?.[0]).toMatchObject({
      taskId: detail.task.id,
      assignments: [assignment],
      myAssignmentId: assignment.id,
      myDraftId: assignment.draft_id,
    });

    await click(view.button("Bài nộp"));
    expect(vi.mocked(SubmissionsTab).mock.lastCall?.[0]).toMatchObject({
      taskId: detail.task.id,
      assignments: [assignment],
      myAssignmentId: assignment.id,
    });
  });

  it("opens Overview for a non-participating admin following a Submission link", async () => {
    vi.mocked(getTaskDetail).mockResolvedValue({
      ...detail,
      my_assignment: null,
      capabilities: {
        ...detail.capabilities,
        can_view_submissions: false,
        can_create_subtask: false,
        can_apply: false,
        can_view_discussion: false,
        can_comment: false,
      },
    });
    await openTask("submissions");
    expect([...view.container.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual([
      "Tổng quan",
    ]);
    expect(view.container.textContent).toContain("Tiến độ thực hiện");
    expect(SubmissionsTab).not.toHaveBeenCalled();
    expect(TaskDiscussion).not.toHaveBeenCalled();
  });

  it("asks for confirmation in an alertdialog before cancelling a task", async () => {
    await view.render(
      <MemoryRouter initialEntries={["/app/tasks/50"]}>
        <Routes>
          <Route path="/app/tasks/:taskId" element={<TaskDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    });

    await click(view.button("Hủy công việc"));
    const dialog = view.element('[role="alertdialog"]');
    expect(dialog.textContent).toContain("việc con");
    expect(dialog.textContent).toContain("Bản nháp");
  });

  it("hides private chat actions when the assigner assigned the task to themselves", async () => {
    authUser.id = 5;
    vi.mocked(getTaskDetail).mockResolvedValue({
      ...detail,
      my_assignment: { ...assignment, assignee_id: 5 },
    });
    vi.mocked(getTaskProgress).mockResolvedValue({
      assignments: [{ ...assignment, assignee_id: 5, assignee_display_name: "Người giao" }],
      counts_by_status: { assigned: 0, in_progress: 1, submitted: 0, approved: 0, revision_needed: 0, cancelled: 0 },
      overdue_count: 0,
      subtasks: [],
    });

    await view.render(
      <MemoryRouter initialEntries={["/app/tasks/50"]}>
        <Routes>
          <Route path="/app/tasks/:taskId" element={<TaskDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    });

    expect(view.container.textContent).not.toContain("Trao đổi riêng");
    expect(view.container.textContent).not.toContain("Kênh riêng");
  });
});
