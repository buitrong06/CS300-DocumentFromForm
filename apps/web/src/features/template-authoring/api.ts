import { apiDownload, apiJson, apiText, apiVoid } from "../../shared/api/http";
import type { DraftEditor } from "../document-filling/types";
import type {
  ContentCheck,
  CreatePresetRequest,
  CreatePresetTemplateRequest,
  DraftPresetPreviewRequest,
  FieldCandidate,
  FormGeneration,
  FormattingPresetOption,
  PresetDetail,
  PresetImport,
  PresetPreview,
  PresetTemplateComposition,
  TemplateChecklist,
  TemplateDraft,
  TemplateSummary,
} from "./formGeneration";

export async function listAvailablePresets(): Promise<FormattingPresetOption[]> {
  return apiJson<FormattingPresetOption[]>("/api/presets");
}

export async function getPresetDetail(presetId: number): Promise<PresetDetail> {
  return apiJson<PresetDetail>(`/api/presets/${presetId}`);
}

export async function previewPresetDocumentType(
  presetId: number,
  documentTypeKey: string,
  orgConstants: Record<string, string>,
): Promise<PresetPreview> {
  return apiJson<PresetPreview>(`/api/presets/${presetId}/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ document_type_key: documentTypeKey, org_constants: orgConstants }),
  });
}

export async function importPresetDocx(file: File): Promise<PresetImport> {
  return apiJson<PresetImport>("/api/presets/import", {
    method: "POST",
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "X-Filename": encodeURIComponent(file.name),
    },
    body: file,
  });
}

export async function savePreset(request: CreatePresetRequest): Promise<PresetDetail> {
  return apiJson<PresetDetail>("/api/presets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export async function previewDraftPreset(
  request: DraftPresetPreviewRequest,
): Promise<PresetPreview> {
  return apiJson<PresetPreview>("/api/presets/draft-preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export async function getTemplate(templateId: number): Promise<TemplateDraft> {
  return apiJson<TemplateDraft>(`/api/templates/${templateId}`);
}

export async function uploadTemplate(
  file: File,
  options?: { oneOff?: boolean; presetId?: number | null },
): Promise<TemplateDraft> {
  const params = new URLSearchParams();
  if (options?.oneOff) params.set("one_off", "true");
  if (typeof options?.presetId === "number" && options.presetId > 0) {
    params.set("preset_id", String(options.presetId));
  }
  const query = params.toString();
  const path = query
    ? `/api/templates/uploaded-docx?${query}`
    : "/api/templates/uploaded-docx";
  return apiJson<TemplateDraft>(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "X-Filename": encodeURIComponent(file.name),
    },
    body: file,
  });
}

export async function createOneOffDraft(
  templateId: number,
  title: string,
): Promise<DraftEditor> {
  return apiJson<DraftEditor>(`/api/templates/${templateId}/one-off-draft`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
}

export async function createPresetTemplate(
  request: CreatePresetTemplateRequest,
): Promise<TemplateDraft> {
  return apiJson<TemplateDraft>("/api/templates/from-preset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

export async function saveTemplateReview(
  templateId: number,
  revision: number,
  candidates: FieldCandidate[],
): Promise<TemplateDraft> {
  return apiJson<TemplateDraft>(`/api/templates/${templateId}/field-review`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision, candidates }),
  });
}

export async function updatePresetComposition(
  templateId: number,
  orgConstants: Record<string, string>,
  composition: PresetTemplateComposition,
): Promise<TemplateDraft> {
  return apiJson<TemplateDraft>(`/api/templates/${templateId}/preset-composition`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ org_constants: orgConstants, composition }),
  });
}

export async function downloadTemplateSource(templateId: number) {
  return apiDownload(`/api/templates/${templateId}/source-docx`);
}

export async function publishTemplate(templateId: number): Promise<TemplateDraft> {
  return apiJson<TemplateDraft>(`/api/templates/${templateId}/publish`, { method: "POST" });
}

export async function getTemplateChecklist(templateId: number): Promise<TemplateChecklist> {
  return apiJson<TemplateChecklist>(`/api/templates/${templateId}/checklist`);
}

export async function proposeTemplateChecklist(templateId: number): Promise<TemplateChecklist> {
  return apiJson<TemplateChecklist>(`/api/templates/${templateId}/checklist/propose`, {
    method: "POST",
  });
}

export async function saveTemplateChecklist(
  templateId: number,
  fields: Array<{
    field_key: string;
    automatic_rules: Array<{ rule_type: string; value: number | string }>;
    semantic_criteria: Array<{
      id: string;
      criterion: string;
      check_at: "draft";
      source: "instruction" | "preset" | "manual";
    }>;
  }>,
  approve = true,
): Promise<TemplateChecklist> {
  return apiJson<TemplateChecklist>(`/api/templates/${templateId}/checklist`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields, approve }),
  });
}

export async function setTemplateCompliancePreset(
  templateId: number,
  presetId: number | null,
): Promise<TemplateDraft> {
  return apiJson<TemplateDraft>(`/api/templates/${templateId}/compliance-preset`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ preset_id: presetId }),
  });
}

export async function normalizeTemplatePageFont(templateId: number): Promise<TemplateDraft> {
  return apiJson<TemplateDraft>(`/api/templates/${templateId}/normalize-page-font`, {
    method: "POST",
  });
}

export async function getTemplateSourcePreview(templateId: number): Promise<string> {
  return apiText(`/api/templates/${templateId}/source-preview`);
}

export async function testCheckTemplate(
  templateId: number,
  values: Record<string, string>,
): Promise<ContentCheck> {
  return apiJson<ContentCheck>(`/api/templates/${templateId}/test-check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ values }),
  });
}

export async function listTemplates(): Promise<TemplateSummary[]> {
  return apiJson<TemplateSummary[]>("/api/templates");
}

export async function renameTemplate(templateId: number, name: string): Promise<TemplateSummary> {
  return apiJson<TemplateSummary>(`/api/templates/${templateId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export async function deleteTemplate(templateId: number): Promise<void> {
  await apiVoid(`/api/templates/${templateId}`, { method: "DELETE" });
}

export async function testFillTemplate(templateId: number, values: Record<string, string>) {
  return apiDownload(`/api/templates/${templateId}/test-fill`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ values }),
  });
}

/** Legacy adapter retained temporarily for the existing extraction route. */
export async function saveGeneration(
  id: string,
  revision: number,
  candidates: FieldCandidate[],
): Promise<FormGeneration> {
  return apiJson<FormGeneration>(`/api/form-generations/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision, candidates }),
  });
}

/** Legacy adapter retained temporarily for the existing extraction route. */
export async function sourcePreview(id: string): Promise<string> {
  return apiText(`/api/form-generations/${id}/source-preview`);
}
