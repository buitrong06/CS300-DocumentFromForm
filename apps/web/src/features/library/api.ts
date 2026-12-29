import { apiUrl, withAuthHeaders } from "../../shared/api/http";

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
 *
 * The backend answers with `Cache-Control: private, max-age=0, must-revalidate`
 * and an ETag, and returns 304 for a matching `If-None-Match`. The browser's
 * default cache mode revalidates transparently, so an unchanged preview skips the
 * PNG download and the server-side render. Do not add a cache-buster here.
 */
export async function fetchPreviewBlob(path: string): Promise<Blob> {
  const response = await fetch(apiUrl(path), {
    ...(await withAuthHeaders({ headers: { Accept: "image/png" } })),
  });
  if (!response.ok) {
    throw new Error(`Preview request failed with status ${response.status}`);
  }
  return response.blob();
}
