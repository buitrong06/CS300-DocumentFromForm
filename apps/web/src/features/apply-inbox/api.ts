import type { ApplyRequest, EntityId, NotificationView, Page } from "../../shared/api/contracts";
import { apiJson } from "../../shared/api/http";
import type { ApplyOptions, ApplyResult } from "./types";

/** `GET /api/me/notifications` — newest first, cursor paginated. */
export function listNotifications(params?: {
  cursor?: string | null;
  limit?: number;
}): Promise<Page<NotificationView>> {
  const query = new URLSearchParams();
  if (params?.cursor) query.set("cursor", params.cursor);
  if (params?.limit !== undefined) query.set("limit", String(params.limit));
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return apiJson<Page<NotificationView>>(`/api/me/notifications${suffix}`);
}

/** UC-B06: `GET /api/tasks/{task_id}/apply-options`. */
export function getApplyOptions(
  taskId: EntityId,
  params?: { targetDraftId?: EntityId | null; sourceTaskIds?: EntityId[] },
): Promise<ApplyOptions> {
  const query = new URLSearchParams();
  if (params?.targetDraftId) query.set("target_draft_id", String(params.targetDraftId));
  for (const sourceTaskId of params?.sourceTaskIds ?? []) {
    query.append("source_task_ids", String(sourceTaskId));
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return apiJson<ApplyOptions>(`/api/tasks/${taskId}/apply-options${suffix}`);
}

/** UC-B06: `POST /api/apply`. Applies exactly one field; never automatic (DEC-010). */
export function applyField(request: ApplyRequest): Promise<ApplyResult> {
  return apiJson<ApplyResult>("/api/apply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}
