import type { EntityId, WorkspaceCapabilities, WorkspaceRole } from "../../../shared/api/contracts";
import type { WorkspaceMemberRowView } from "../components/WorkspaceMemberRow";

/** Workspace fields the screens render; built from `WorkspaceView` or a demo card. */
export interface Workspace {
  id: EntityId;
  name: string;
  role: WorkspaceRole;
  capabilities: WorkspaceCapabilities;
  createdAt?: string;
}

export type WorkspaceMemberModel = WorkspaceMemberRowView;

export type WorkspaceTab = "overview" | "tasks" | "members";

export const WORKSPACE_TABS: ReadonlyArray<{ id: WorkspaceTab; label: string }> = [
  { id: "overview", label: "Tổng quan" },
  { id: "tasks", label: "Công việc" },
  { id: "members", label: "Thành viên" },
];

export function workspaceTabHref(id: EntityId, tab: WorkspaceTab): string {
  return `/app/workspaces/${id}?tab=${tab}`;
}

/** `?tab=` value; the overview is the default. */
export function parseWorkspaceTab(raw: string | null): WorkspaceTab {
  return raw === "tasks" || raw === "members" ? raw : "overview";
}
