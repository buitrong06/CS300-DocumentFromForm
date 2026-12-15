/** Formatting helpers for the Workspace overview's recent-task card. */
import type { AssignmentStatus, TaskStatus } from "../../../shared/api/contracts";
import { listWorkspaceTasks } from "../../tasks/api";
import type { TaskCardItem } from "../../tasks/types";
import type { OverviewTaskRow } from "../components/WorkspaceOverview";

const TASK_STATUS: Record<TaskStatus, { label: string; chip: string }> = {
  active: { label: "Đang hoạt động", chip: "fapp-chip fapp-chip-gray" },
  cancelled: { label: "Đã huỷ", chip: "fapp-chip fapp-chip-red" },
};

const ASSIGNMENT_STATUS: Record<AssignmentStatus, { label: string; chip: string }> = {
  assigned: { label: "Mới giao", chip: "fapp-chip fapp-chip-gray" },
  in_progress: { label: "Đang thực hiện", chip: "fapp-chip fapp-chip-violet" },
  submitted: { label: "Đã nộp", chip: "fapp-chip fapp-chip-yellow" },
  approved: { label: "Đã duyệt", chip: "fapp-chip fapp-chip-green" },
  revision_needed: { label: "Cần chỉnh sửa", chip: "fapp-chip fapp-chip-red" },
  cancelled: { label: "Đã huỷ", chip: "fapp-chip fapp-chip-gray" },
};

const dueText = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });

function toOverviewTask(task: TaskCardItem): OverviewTaskRow {
  const status = task.status === "cancelled" ? TASK_STATUS.cancelled : TASK_STATUS.active;
  const due = task.due_at ? new Date(task.due_at) : null;
  return {
    id: task.id,
    title: task.title,
    sub: task.template_name,
    statusLabel: status.label,
    statusChip: status.chip,
    dueLabel: due && !Number.isNaN(due.getTime()) ? `Hạn nộp ${dueText.format(due)}` : undefined,
  };
}

/** Workspace task card → overview row. */
export function toRecentTask(task: TaskCardItem): OverviewTaskRow {
  return toOverviewTask(task);
}

/** "My tasks" card → overview row, with the current user's assignment status. */
export function toMyTaskRow(task: TaskCardItem, assignmentStatus: AssignmentStatus): OverviewTaskRow {
  const status = ASSIGNMENT_STATUS[assignmentStatus] ?? ASSIGNMENT_STATUS.assigned;
  return { ...toOverviewTask(task), statusLabel: status.label, statusChip: status.chip };
}

interface MyAssignmentItemLike {
  task: TaskCardItem;
  assignment: { status: AssignmentStatus };
}

/**
 * Demo overview rows: `/api/me/assignments/mock` also carries each Task's
 * assignment status, which the demo workspace task list has no assignment for.
 */
export function toDemoRecentRows(items: unknown, limit = 5): OverviewTaskRow[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item): item is MyAssignmentItemLike =>
      typeof item === "object" && item !== null && "task" in item && "assignment" in item)
    .map((item) => toMyTaskRow(item.task, item.assignment.status))
    .slice(0, limit);
}

/**
 * The most recent Tasks of a Workspace, newest first.
 *
 * Uses the existing `GET /api/workspaces/{id}/tasks` list (no activity endpoint);
 * demo mode swaps in its `/mock` twin through the task API's `demoPath`.
 */
export async function loadRecentWorkspaceTasks(workspaceId: number, limit = 5): Promise<TaskCardItem[]> {
  const page = await listWorkspaceTasks(workspaceId, { limit });
  return [...(page.items ?? [])]
    .sort((left, right) => (right.created_at ?? "").localeCompare(left.created_at ?? ""))
    .slice(0, limit);
}
