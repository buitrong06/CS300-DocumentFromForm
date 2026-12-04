import type {
  Page,
  TaskStatus,
  TaskSummary,
  WorkspaceMemberView,
} from "../../shared/api/contracts";
import { apiJson } from "../../shared/api/http";
import type {
  CreateSubtaskRequest,
  CreateSubtaskResponse,
  SubtaskOptionsResponse,
} from "./types";

export async function listSubtasks(
  parentAssignmentId: number,
  options?: { status?: TaskStatus; cursor?: string | null; limit?: number },
): Promise<Page<TaskSummary>> {
  const params = new URLSearchParams();
  if (options?.status) params.set("status", options.status);
  if (options?.cursor) params.set("cursor", options.cursor);
  if (options?.limit) params.set("limit", String(options.limit));
  const qs = params.toString();
  return apiJson<Page<TaskSummary>>(
    `/api/assignments/${parentAssignmentId}/subtasks${qs ? `?${qs}` : ""}`,
  );
}

export async function getSubtaskOptions(
  parentAssignmentId: number,
): Promise<SubtaskOptionsResponse> {
  return apiJson<SubtaskOptionsResponse>(
    `/api/assignments/${parentAssignmentId}/subtask-options`,
  );
}

export async function listWorkspaceMembers(
  workspaceId: number,
): Promise<Page<WorkspaceMemberView>> {
  return apiJson<Page<WorkspaceMemberView>>(
    `/api/workspaces/${workspaceId}/members?limit=100`,
  );
}

export async function createSubtask(
  parentAssignmentId: number,
  payload: CreateSubtaskRequest,
): Promise<CreateSubtaskResponse> {
  return apiJson<CreateSubtaskResponse>(
    `/api/assignments/${parentAssignmentId}/subtasks`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}
