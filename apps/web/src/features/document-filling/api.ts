import { apiDownload, apiJson, apiVoid } from "../../shared/api/http";
import type {
  CorrectionSuggestionsResult,
  DraftEditor,
  DraftSaveRequest,
  DraftSummary,
  ExportFormat,
  ExportPurpose,
  RenderSnapshot,
  SemanticCheckResult,
} from "./types";

export async function createDraft(templateId: number, title: string): Promise<DraftEditor> {
  return apiJson<DraftEditor>(`/api/templates/${templateId}/drafts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
}

export async function listDrafts(): Promise<DraftSummary[]> {
  return apiJson<DraftSummary[]>("/api/drafts");
}

export async function getDraft(draftId: number): Promise<DraftEditor> {
  return apiJson<DraftEditor>(`/api/drafts/${draftId}`);
}

export async function saveDraft(draftId: number, payload: DraftSaveRequest): Promise<DraftEditor> {
  return apiJson<DraftEditor>(`/api/drafts/${draftId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function requestPreview(draftId: number, expectedVersion: number): Promise<RenderSnapshot> {
  return apiJson<RenderSnapshot>(`/api/drafts/${draftId}/renders/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expected_version: expectedVersion }),
  });
}

export async function exportDraft(
  draftId: number,
  request: { expected_version: number; format: ExportFormat; purpose: ExportPurpose },
) {
  return apiDownload(`/api/drafts/${draftId}/exports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export async function renameDraft(
  draftId: number,
  title: string,
  expectedVersion?: number,
): Promise<DraftSummary> {
  return apiJson<DraftSummary>(`/api/drafts/${draftId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      expectedVersion !== undefined
        ? { title, expected_version: expectedVersion }
        : { title },
    ),
  });
}

export async function deleteDraft(draftId: number): Promise<void> {
  await apiVoid(`/api/drafts/${draftId}`, {
    method: "DELETE",
  });
}

export async function runSemanticCheck(
  draftId: number,
  options: { field_keys?: string[]; force?: boolean } = {},
): Promise<SemanticCheckResult> {
  return apiJson<SemanticCheckResult>(`/api/drafts/${draftId}/semantic-check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  });
}

export async function requestCorrectionSuggestions(
  draftId: number,
  options: { field_keys?: string[] } = {},
): Promise<CorrectionSuggestionsResult> {
  return apiJson<CorrectionSuggestionsResult>(`/api/drafts/${draftId}/correction-suggestions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  });
}
