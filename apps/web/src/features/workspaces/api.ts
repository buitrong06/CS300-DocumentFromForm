import { apiJson } from "../../shared/api/http";

export interface Workspace {
  id: number;
  name: string;
  role: "admin" | "member";
  can_assign: boolean;
}

export interface WorkspaceMember extends Omit<Workspace, "name"> {
  display_name: string;
  email: string;
}

interface Task {
  id: number;
  title: string;
  instructions: string | null;
  due_at: string | null;
  status: string;
}

interface AssignedTask extends Task {
  assignment_id: number;
  draft_id: number;
}

export interface OutgoingTask extends Task {
  recipient_count: number;
}

export interface WorkspaceDetail extends Workspace {
  members: WorkspaceMember[];
  assigned_tasks: AssignedTask[];
  outgoing_tasks: OutgoingTask[];
}

interface Profile {
  id: string;
  email: string;
  display_name: string;
}

interface TaskInput {
  title: string;
  template_id: number;
  assignee_ids: number[];
  instructions: string;
  due_at: string;
}

function post<T>(path: string, body: object): Promise<T> {
  return apiJson<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function listWorkspaces() {
  return apiJson<Workspace[]>("/api/workspaces");
}

export function getWorkspace(id: string) {
  return apiJson<WorkspaceDetail>(`/api/workspaces/${id}`);
}

export function createWorkspace(name: string) {
  return post<Workspace>("/api/workspaces", { name });
}

export function addMember(id: number, email: string, canAssign: boolean) {
  return post<WorkspaceMember>(`/api/workspaces/${id}/members`, { email, can_assign: canAssign });
}

export function createTask(id: number, task: TaskInput) {
  return post<OutgoingTask>(`/api/workspaces/${id}/tasks`, task);
}

export function getCurrentProfile() {
  return apiJson<Profile>("/api/auth/me");
}

export function listDevProfiles() {
  return apiJson<Record<string, Profile>>("/api/auth/dev-profiles");
}

export function selectDevProfile(key: string) {
  return post<Profile>("/api/auth/dev-profiles", { key });
}
