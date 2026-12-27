import { apiDownload, apiJson } from "../../shared/api/http";
import type { TemplateSummary } from "../template-authoring/formGeneration";

export function listPendingPersonalImports(signal?: AbortSignal): Promise<TemplateSummary[]> {
  return apiJson<TemplateSummary[]>("/api/templates/personal-imports", { signal });
}

/** First-page preview endpoints (see apps/api rendering previews). */
export function templatePreviewPath(templateId: number, refresh = false): string {
  return `/api/templates/${templateId}/preview${refresh ? "?refresh=1" : ""}`;
}

export function draftPreviewPath(draftId: number, refresh = false): string {
  return `/api/drafts/${draftId}/preview${refresh ? "?refresh=1" : ""}`;
}

/**
 * Fetch preview bytes with the normal API auth headers. An <img src> cannot carry
 * the bearer token, so the component loads a blob and shows it as an object URL.
 */
export async function fetchPreviewBlob(path: string): Promise<Blob> {
  const response = await apiDownload(path);
  return response.blob;
}
