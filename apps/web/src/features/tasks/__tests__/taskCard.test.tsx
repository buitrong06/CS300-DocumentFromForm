import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import type { AssignmentView } from "../../../shared/api/contracts";
import { TaskCard } from "../TaskCard";
import type { TaskCardItem } from "../types";

const task: TaskCardItem = {
  id: 1,
  workspace_id: 1,
  workspace_name: "Ban Tổ chức",
  template_id: 11,
  template_name: "Tờ trình kinh phí",
  title: "Lập tờ trình kinh phí MHX",
  kind: "task",
  status: "active",
  due_at: "2026-12-07T07:00:00Z",
  created_at: "2026-12-01T02:00:00Z",
  assigner_display_name: "Trưởng ban Bình",
};

const assignment: AssignmentView = {
  id: 101,
  task_id: 1,
  assignee_id: 2,
  assignee_display_name: "Phó ban Chi",
  status: "in_progress",
  overdue: true,
  updated_at: "2026-12-05T02:00:00Z",
  draft_id: 501,
  latest_submission_id: null,
};

function render(element: React.ReactElement) {
  // React splits interpolated text with comment markers; drop them so assertions read the text.
  return renderToString(<MemoryRouter>{element}</MemoryRouter>).replace(/<!-- -->/g, "");
}

describe("TaskCard", () => {
  it("shows who assigned the work and both actions for my own assignment", () => {
    const html = render(<TaskCard task={task} assignment={assignment} />);

    expect(html).toContain("Lập tờ trình kinh phí MHX");
    expect(html).toContain("Từ <strong>Ban Tổ chức</strong>");
    expect(html).toContain("<strong>Người giao</strong>: Trưởng ban Bình");
    expect(html).toContain("Tờ trình kinh phí");
    expect(html).toContain("Đang tiến hành");
    expect(html).toContain("Quá hạn nộp");
    expect(html).toContain("Hạn:");
    expect(html).toContain('href="/app/tasks/1"');
    expect(html).toContain('href="/app/drafts/501"');
    expect(html).toContain("Điền biểu mẫu");
  });

  it("drops the fill-form action when the assignment has no draft", () => {
    const html = render(
      <TaskCard task={task} assignment={{ ...assignment, status: "approved", draft_id: null }} />,
    );

    expect(html).toContain("Đã duyệt");
    expect(html).not.toContain("/app/drafts/");
    expect(html).not.toContain("Điền biểu mẫu");
  });

  it("renders a workspace row with the task status and no assignment chips", () => {
    const html = render(<TaskCard task={task} />);

    expect(html).toContain("Đang hoạt động");
    expect(html).toContain("<strong>Người giao</strong>: Trưởng ban Bình");
    expect(html).not.toContain("Quá hạn nộp");
    expect(html).toContain('href="/app/tasks/1"');
  });
});
