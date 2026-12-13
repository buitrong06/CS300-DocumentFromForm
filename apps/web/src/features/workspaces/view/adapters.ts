/**
 * Adapters from API/DTO payloads to the workspace view models.
 *
 * Both data sources end here, so the real screens and the `MOCK_DATA` twins feed
 * the same components with the same shapes.
 */
import type { WorkspaceMemberView, WorkspaceView } from "../../../shared/api/contracts";
import { field, fieldFlag, fieldNumber, fieldText } from "../components/fields";
import { toRole } from "../components/labels";
import type { WorkspaceMemberRowView } from "../components/WorkspaceMemberRow";
import type { Workspace } from "./types";

function createdAtOf(value: unknown): string | undefined {
  const raw = field(value, "created_at");
  return typeof raw === "string" ? raw : undefined;
}

/** `GET /api/workspaces` item → list/detail view model. */
export function toWorkspace(view: WorkspaceView): Workspace {
  const raw = view as unknown;
  return {
    id: view.id,
    name: fieldText(raw, "name", `Không gian #${view.id}`),
    role: toRole(field(field(raw, "membership"), "role")),
    capabilities: {
      can_manage_members: fieldFlag(field(raw, "capabilities"), "can_manage_members"),
      can_assign: fieldFlag(field(raw, "capabilities"), "can_assign"),
    },
    createdAt: createdAtOf(raw),
  };
}

/** Demo `/api/workspaces` card → same view model. Every demo viewer administers. */
export function toMockWorkspace(card: unknown): Workspace {
  const id = fieldNumber(card, "id", 0);
  return {
    id,
    name: fieldText(card, "name", `Không gian #${id}`),
    role: toRole(field(card, "role")),
    capabilities: { can_manage_members: true, can_assign: true },
    createdAt: createdAtOf(card),
  };
}

/** `GET /api/workspaces/{id}/members` item, or a demo member row. */
export function toWorkspaceMember(item: WorkspaceMemberView | Record<string, unknown>): WorkspaceMemberRowView {
  const raw = item as unknown;
  const userId = fieldNumber(raw, "user_id", 0);
  return {
    userId,
    displayName: fieldText(raw, "display_name", `Người dùng #${userId}`),
    role: toRole(field(raw, "role")),
    canAssign: fieldFlag(raw, "can_assign"),
    isActive: field(raw, "is_active") !== false,
  };
}

export function toWorkspaceMembers(items: unknown): WorkspaceMemberRowView[] {
  return Array.isArray(items) ? items.map((item) => toWorkspaceMember(item as Record<string, unknown>)) : [];
}
