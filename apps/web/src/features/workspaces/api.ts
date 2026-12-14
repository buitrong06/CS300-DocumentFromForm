import type {
  CommentMentionInput,
  EntityId,
  MentionType,
  Page,
  TaskCommentView,
  WorkspaceMemberView,
  WorkspaceRole,
  WorkspaceView,
} from "../../shared/api/contracts";
import { ApiError, apiJson, apiVoid } from "../../shared/api/http";

export interface MentionOption {
  type: MentionType;
  id: EntityId;
  label: string;
}

const workspacesPath = "/api/workspaces";

export function withQuery(path: string, query: Record<string, string | number | null>): string {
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

/**
 * Workspace detail while demo mode is on.
 *
 * `GET /api/workspaces/{id}/mock` is the dev-only twin; when an older backend
 * has not shipped it yet, the card from `/api/workspaces/mock` is mapped into the
 * same `WorkspaceView` shape so the demo list → detail navigation still works.
 */
export async function getWorkspaceDemo(
  id: EntityId, signal?: AbortSignal,
): Promise<WorkspaceView> {
  try {
    return await apiJson<WorkspaceView>(`${workspacesPath}/${id}/mock`, { signal });
  } catch (failure) {
    if (failure instanceof ApiError && failure.status === 404) return findMockWorkspace(id);
    throw failure;
  }
}

async function findMockWorkspace(id: EntityId): Promise<WorkspaceView> {
  const page = await apiJson<{ items?: MockWorkspaceCard[] }>(`${workspacesPath}/mock`);
  const card = page.items?.find((item) => item.id === id);
  if (!card) throw new ApiError("Workspace minh hoạ không tồn tại.", 404);
  return mockWorkspaceView(card);
}

interface MockWorkspaceCard {
  id: number;
  name: string;
  role?: string;
  member_count?: number;
}

/** Demo card → `WorkspaceView`; every demo viewer administers the workspace. */
export function mockWorkspaceView(card: MockWorkspaceCard): WorkspaceView {
  const role: WorkspaceRole = card.role === "admin" ? "admin" : "member";
  return {
    id: card.id,
    name: card.name,
    slug: `mock-workspace-${card.id}`,
    created_at: DEMO_REFERENCE_NOW,
    membership: { role, can_assign: true },
    capabilities: { can_manage_members: true, can_assign: true },
  };
}

/** Fixed timestamp so demo payloads stay deterministic (mirrors the backend mock reference). */
const DEMO_REFERENCE_NOW = "2026-12-05T09:15:00Z";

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
