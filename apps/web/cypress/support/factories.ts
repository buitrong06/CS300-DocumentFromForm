import type {
  DocumentBlock,
  FieldCandidate,
  FormattingPresetOption,
  FormGeneration,
  SourceLocation,
  TemplateDraft,
  TemplateFieldView,
  TemplateSummary,
} from "../../src/features/template-authoring/formGeneration";
import type {
  DraftEditor,
  DraftField,
  DraftSummary,
  RenderSnapshot,
  ValidationFinding,
  ValidationResult,
} from "../../src/features/document-filling/types";

export const preset: FormattingPresetOption = {
  id: 1,
  slug: "nd30-to-trinh",
  name: "Nghị định 30 · Tờ trình",
  version: 1,
  document_type_keys: ["to_trinh"],
};

export const sourceBlock: DocumentBlock = {
  id: "b1",
  kind: "paragraph",
  text: "Họ và tên: ........................................",
  path: "body/p[1]",
};

export function sourceLocation(overrides: Partial<SourceLocation> = {}): SourceLocation {
  return {
    block_id: "b1",
    start: 10,
    end: 20,
    path: "body/p[1]",
    excerpt: "Họ và tên",
    ...overrides,
  };
}

export function fieldCandidate(overrides: Partial<FieldCandidate> = {}): FieldCandidate {
  return {
    id: "c1",
    label: "Họ và tên",
    type: "short_text",
    status: "proposed",
    occurrences: [sourceLocation()],
    methods: ["dotted_line"],
    confidence: 0.98,
    evidence: ["Họ và tên"],
    instructions: [{ text: "Nhập họ và tên theo CCCD." }],
    requirements: [],
    placeholder: null,
    default_value: "",
    options: [],
    rules: { required: true },
    section: null,
    ...overrides,
  };
}

export function reviewGeneration(
  overrides: Partial<FormGeneration> & { candidates?: FieldCandidate[] } = {},
): FormGeneration {
  const candidates = overrides.candidates ?? [fieldCandidate()];
  return {
    id: "gen-1",
    filename: "to-trinh.docx",
    sha256: "0".repeat(64),
    status: "needs_review",
    revision: 1,
    blocks: [sourceBlock],
    warnings: [],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
    candidates,
  };
}

export function templateField(overrides: Partial<TemplateFieldView> = {}): TemplateFieldView {
  const candidate = fieldCandidate();
  return {
    id: 11,
    field_key: candidate.id,
    label: candidate.label,
    field_type: "short_text",
    is_required: true,
    instructions: candidate.instructions[0]?.text ?? null,
    display_order: 0,
    bindings: [],
    choice_options: [],
    automatic_rules: [],
    semantic_criteria: [],
    ...overrides,
  };
}

export function templateDraft(overrides: Partial<TemplateDraft> = {}): TemplateDraft {
  const review = overrides.review === undefined ? reviewGeneration() : overrides.review;
  return {
    id: 101,
    slug: "to-trinh-e2e",
    name: "Tờ trình E2E",
    version: 1,
    status: "draft",
    source_type: "preset",
    preset_id: 1,
    document_type_key: "to_trinh",
    source_artifact_id: null,
    org_constants: {},
    published_at: null,
    review,
    fields: [
      templateField({
        id: 11,
        field_key: review?.candidates[0]?.id ?? "c1",
        label: review?.candidates[0]?.label ?? "Họ và tên",
        is_required: review?.candidates[0]?.rules.required ?? true,
      }),
    ],
    ...overrides,
  };
}

export function templateSummary(overrides: Partial<TemplateSummary> = {}): TemplateSummary {
  return {
    id: 101,
    name: "Tờ trình E2E",
    version: 1,
    status: "published",
    source_type: "preset",
    created_at: "2026-01-01T00:00:00Z",
    published_at: "2026-01-02T00:00:00Z",
    ...overrides,
  };
}

export function draftField(overrides: Partial<DraftField> = {}): DraftField {
  return {
    id: 1,
    field_key: "full_name",
    label: "Họ và tên",
    field_type: "short_text",
    is_required: true,
    instructions: "Nhập họ và tên theo CCCD.",
    display_order: 0,
    bindings: [],
    choice_options: [],
    automatic_rules: [],
    semantic_criteria: [],
    ...overrides,
  };
}

export function validationResult(overrides: Partial<ValidationResult> = {}): ValidationResult {
  return {
    draft_id: 401,
    draft_version: 1,
    checked_field_keys: ["full_name"],
    findings: [],
    gate: {
      final_export_allowed: true,
      submit_allowed: true,
      blocking_codes: [],
      warning_codes: [],
    },
    ...overrides,
  };
}

export function validationFinding(
  overrides: Partial<ValidationFinding> = {},
): ValidationFinding {
  return {
    field_key: "full_name",
    kind: "required",
    status: "failed",
    code: "required.full_name",
    message: "Trường bắt buộc chưa được điền.",
    criterion: null,
    evidence_quote: null,
    ...overrides,
  };
}

export function draftEditor(overrides: Partial<DraftEditor> = {}): DraftEditor {
  const draft = {
    id: 401,
    template_id: 101,
    title: "Bản nháp E2E",
    is_personal: true,
    field_values: { full_name: "Nguyễn Minh Anh" },
    version: 1,
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides.draft,
  };
  return {
    draft,
    template_name: "Tờ trình E2E",
    fields: [draftField()],
    validation: validationResult({
      draft_id: draft.id,
      draft_version: draft.version,
      ...overrides.validation,
    }),
    required_complete: draft.field_values.full_name ? 1 : 0,
    required_total: 1,
    ...overrides,
  };
}

export function draftSummary(overrides: Partial<DraftSummary> = {}): DraftSummary {
  return {
    id: 401,
    template_id: 101,
    template_name: "Tờ trình E2E",
    title: "Bản nháp E2E",
    version: 1,
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

export function renderSnapshot(overrides: Partial<RenderSnapshot> = {}): RenderSnapshot {
  const id = overrides.id ?? 1;
  return {
    id,
    draft_id: 401,
    source_draft_version: 1,
    format: "pdf",
    purpose: "preview",
    artifact_id: 1,
    sha256: "0".repeat(64),
    filename: "preview.pdf",
    rendered_at: "2026-01-01T00:00:00Z",
    content_url: `/api/render-snapshots/${id}/content`,
    ...overrides,
  };
}
