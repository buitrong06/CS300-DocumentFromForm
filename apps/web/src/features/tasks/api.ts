import type {
  AssignmentView,
  EntityId,
  Page,
  TaskDetail,
  TaskSummary,
  WorkspaceMemberView,
} from "../../shared/api/contracts";
import { demoPath } from "../../app/demoMode";
import { apiJson } from "../../shared/api/http";
import type {
  CreateTaskPayload,
  CreateTaskResponse,
  MyAssignmentItem,
  MyAssignmentsQuery,
  ReassignResponse,
  TaskCardItem,
  TaskProgressResponse,
  TemplateSummaryOption,
  WorkspaceTasksQuery,
} from "./types";

function toQueryString(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

function postJson<T>(path: string, body: unknown): Promise<T> {
  return apiJson<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function createTask(workspaceId: EntityId, payload: CreateTaskPayload): Promise<CreateTaskResponse> {
  return postJson<CreateTaskResponse>(`/api/workspaces/${workspaceId}/tasks`, payload);
}

export function listMyAssignments(
  query: MyAssignmentsQuery = {},
  signal?: AbortSignal,
): Promise<Page<MyAssignmentItem>> {
  return apiJson<Page<MyAssignmentItem>>(
    demoPath(
      `/api/me/assignments${toQueryString({
        workspace_id: query.workspace_id,
        status: query.status,
        overdue: query.overdue,
        cursor: query.cursor,
        limit: query.limit,
      })}`,
    ),
    signal ? { signal } : undefined,
  );
}

export function getTaskDetail(taskId: EntityId, signal?: AbortSignal): Promise<TaskDetail> {
  return apiJson<TaskDetail>(demoPath(`/api/tasks/${taskId}`), signal ? { signal } : undefined);
}

export function listWorkspaceTasks(
  workspaceId: EntityId,
  query: WorkspaceTasksQuery = {},
  signal?: AbortSignal,
): Promise<Page<TaskCardItem>> {
  return apiJson<Page<TaskCardItem>>(
    demoPath(
      `/api/workspaces/${workspaceId}/tasks${toQueryString({
        status: query.status,
        assignment_status: query.assignment_status,
        overdue: query.overdue,
        cursor: query.cursor,
        limit: query.limit,
      })}`,
    ),
    signal ? { signal } : undefined,
  );
}

export function getTaskProgress(taskId: EntityId): Promise<TaskProgressResponse> {
  return apiJson<TaskProgressResponse>(demoPath(`/api/tasks/${taskId}/progress`));
}

export function cancelTask(taskId: EntityId): Promise<TaskSummary> {
  return postJson<TaskSummary>(`/api/tasks/${taskId}/cancel`, {});
}

export function cancelAssignment(assignmentId: EntityId): Promise<AssignmentView> {
  return postJson<AssignmentView>(`/api/assignments/${assignmentId}/cancel`, {});
}

export function reassignAssignment(
  assignmentId: EntityId,
  assigneeId: EntityId,
): Promise<ReassignResponse> {
  return postJson<ReassignResponse>(`/api/assignments/${assignmentId}/reassign`, {
    assignee_id: assigneeId,
  });
}

export function listTemplatesForTask(): Promise<TemplateSummaryOption[]> {
  return apiJson<TemplateSummaryOption[]>(demoPath("/api/templates"));
}

export function listWorkspaceMembersForTask(workspaceId: EntityId): Promise<Page<WorkspaceMemberView>> {
  return apiJson<Page<WorkspaceMemberView>>(
    demoPath(`/api/workspaces/${workspaceId}/members?active=true`),
  );
}
