import type {
  AssignmentStatus,
  AssignmentView,
  EntityId,
  TaskStatus,
  TaskSummary,
} from "../../shared/api/contracts";

export const ASSIGNMENT_STATUS_LABELS: Record<AssignmentStatus, string> = {
  assigned: "Mới giao",
  in_progress: "Đang thực hiện",
  submitted: "Đã nộp",
  approved: "Đã duyệt",
  revision_needed: "Cần chỉnh sửa",
  cancelled: "Đã hủy",
};

export interface CreateTaskPayload {
  template_id: EntityId;
  title: string;
  assignee_ids: EntityId[];
  instructions?: string | null;
  due_at?: string | null;
}

export interface CreateTaskResponse {
  task: TaskSummary;
  assignments: AssignmentView[];
}

export interface MyAssignmentItem {
  task: TaskSummary;
  assignment: AssignmentView;
}

export interface SubtaskProgressSummary {
  task_id: EntityId;
  counts_by_status: Record<AssignmentStatus, number>;
  overdue_count: number;
}

export interface TaskProgressResponse {
  assignments: AssignmentView[];
  counts_by_status: Record<AssignmentStatus, number>;
  overdue_count: number;
  subtasks: SubtaskProgressSummary[];
}

export interface ReassignResponse {
  cancelled_assignment: AssignmentView;
  new_assignment: AssignmentView;
}

export interface TemplateSummaryOption {
  id: EntityId;
  name: string;
  status: string;
}

export interface MyAssignmentsQuery {
  workspace_id?: EntityId;
  status?: AssignmentStatus;
  overdue?: boolean;
  cursor?: string | null;
  limit?: number;
}

export interface WorkspaceTasksQuery {
  status?: TaskStatus;
  assignment_status?: AssignmentStatus;
  overdue?: boolean;
  cursor?: string | null;
  limit?: number;
}
