import type {
  CommentMentionInput,
  EntityId,
  MentionType,
  Page,
  TaskCommentView,
  WorkspaceMemberView,
  WorkspaceView,
} from "../../shared/api/contracts";
import { apiJson, apiVoid } from "../../shared/api/http";

export interface MentionOption {
  type: MentionType;
  id: EntityId;
  label: string;
}

const workspacesPath = "/api/workspaces";

function withQuery(path: string, query: Record<string, string | number | null>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== null) params.set(key, String(value));
  }
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

function json(method: "POST" | "PATCH", body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function listWorkspaces(cursor: string | null, signal?: AbortSignal) {
  return apiJson<Page<WorkspaceView>>(withQuery(workspacesPath, { cursor }), { signal });
}

export function createWorkspace(name: string) {
  return apiJson<WorkspaceView>(workspacesPath, json("POST", { name }));
}

export function getWorkspace(id: EntityId, signal?: AbortSignal) {
  return apiJson<WorkspaceView>(`${workspacesPath}/${id}`, { signal });
}

export function listWorkspaceMembers(id: EntityId, cursor: string | null, signal?: AbortSignal) {
  return apiJson<Page<WorkspaceMemberView>>(
    withQuery(`${workspacesPath}/${id}/members`, { cursor }), { signal },
  );
}

export async function listActiveWorkspaceMembers(id: EntityId, signal?: AbortSignal) {
  const members: WorkspaceMemberView[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<WorkspaceMemberView> = await apiJson(
      withQuery(`${workspacesPath}/${id}/members`, { active: "true", limit: 100, cursor }),
      { signal },
    );
    members.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor);
  return members;
}

export function addWorkspaceMember(id: EntityId, email: string, canAssign: boolean) {
  return apiJson<WorkspaceMemberView>(
    `${workspacesPath}/${id}/members`, json("POST", { email, can_assign: canAssign }),
  );
}

export function updateWorkspaceMember(id: EntityId, userId: EntityId, canAssign: boolean) {
  return apiJson<WorkspaceMemberView>(
    `${workspacesPath}/${id}/members/${userId}`, json("PATCH", { can_assign: canAssign }),
  );
}

export function removeWorkspaceMember(id: EntityId, userId: EntityId) {
  return apiVoid(`${workspacesPath}/${id}/members/${userId}`, { method: "DELETE" });
}

export function listTaskComments(
  taskId: EntityId, assignmentId: EntityId | null, cursor: string | null, signal?: AbortSignal,
) {
  return apiJson<Page<TaskCommentView>>(
    withQuery(`/api/tasks/${taskId}/comments`, { assignment_id: assignmentId, cursor }), { signal },
  );
}

export function createTaskComment(
  taskId: EntityId, assignmentId: EntityId | null, body: string, mentions: CommentMentionInput[],
) {
  return apiJson<TaskCommentView>(
    `/api/tasks/${taskId}/comments`, json("POST", { body, assignment_id: assignmentId, mentions }),
  );
}

export function listMentionOptions(
  taskId: EntityId, assignmentId: EntityId | null, type: MentionType, q: string,
  cursor: string | null, signal?: AbortSignal,
) {
  return apiJson<Page<MentionOption>>(
    withQuery(`/api/tasks/${taskId}/mention-options`, { assignment_id: assignmentId, type, q, cursor }),
    { signal },
  );
}
