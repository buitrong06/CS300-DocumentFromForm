/** Field-review types shared by Template authoring and the canonical PA04 API. */
import type { DraftFieldType, ValidationResult } from "../document-filling/types";

export type FieldType = "short_text" | "long_text" | "date" | "number" | "money" | "choice";
export type CandidateStatus = "proposed" | "accepted" | "rejected";
export type DetectionMethod =
  | "marker"
  | "bracket"
  | "comment"
  | "dotted_line"
  | "underscore"
  | "empty_table_cell"
  | "checkbox"
  | "vml_field"
  | "boxed_field"
  | "manual"
  | "llm";

export interface SourceLocation {
  block_id: string;
  start: number;
  end: number;
  path: string;
  excerpt: string;
}

export interface Instruction {
  text: string;
  source?: SourceLocation | null;
}

export interface ChoiceOption {
  value: string;
  label: string;
}

export interface FieldRules {
  required: boolean;
  min_length?: number | null;
  max_length?: number | null;
  minimum?: number | null;
  maximum?: number | null;
  decimal_places?: number | null;
  min_date?: string | null;
  max_date?: string | null;
  currency?: string | null;
  format?: string | null;
}

export interface FieldCandidate {
  id: string;
  label: string;
  type: FieldType;
  status: CandidateStatus;
  occurrences: SourceLocation[];
  methods: DetectionMethod[];
  confidence: number;
  evidence: string[];
  instructions: Instruction[];
  requirements: string[];
  placeholder?: string | null;
  default_value?: string | null;
  options: ChoiceOption[];
  rules: FieldRules;
  section?: string | null;
  semantic_criteria?: Record<string, unknown>[];
}

export interface DocumentBlock {
  id: string;
  kind: "paragraph" | "table_cell" | "header" | "footer";
  text: string;
  path: string;
  parent_table?: string | null;
}

export interface AnalysisWarning {
  code: string;
  message: string;
  block_id?: string | null;
}

/** Legacy extraction response, retained while `/api/form-generations` remains available. */
export interface FormGeneration {
  id: string;
  filename: string;
  sha256: string;
  status: "analyzing" | "needs_review" | "ready" | "failed";
  revision: number;
  blocks: DocumentBlock[];
  candidates: FieldCandidate[];
  warnings: AnalysisWarning[];
  created_at: string;
  updated_at: string;
}

export interface TemplateSummary {
  id: number;
  name: string;
  version: number;
  status: "draft" | "published" | "archived";
  source_type: "preset" | "uploaded_docx";
  created_at: string;
  published_at: string | null;
  /** Newest of the template's drafts, its publish time, or its creation time. */
  updated_at: string;
}

export type ContentCheck = Pick<ValidationResult, "checked_field_keys" | "findings" | "gate">;

export interface TemplateFieldView {
  id: number;
  field_key: string;
  label: string;
  field_type: DraftFieldType;
  is_required: boolean;
  instructions: string | null;
  display_order: number;
  bindings: Record<string, unknown>[];
  choice_options: ChoiceOption[];
  automatic_rules: Record<string, unknown>[];
  semantic_criteria: Record<string, unknown>[];
}

export type ComposerFieldType = "long_text" | "short_text" | "money" | "date" | "number" | "choice";
export type HeadingStyle = "default" | "none" | "muc_la_ma" | "dieu" | "khoan";
export type ToggleMode = "default" | "absent" | "fixed" | "optional_field" | "required_field";

export interface BlockToggleSpec {
  mode: ToggleMode;
  fixed_lines: string[];
}

export interface BodyFieldItem {
  kind: "field";
  key: string;
  label: string;
  field_type: ComposerFieldType;
  required: boolean;
  prefix?: string | null;
  drop_if_empty?: boolean;
  currency?: string | null;
  instruction?: string | null;
  options?: string[];
  min_length?: number | null;
  max_length?: number | null;
  minimum?: number | null;
  maximum?: number | null;
  decimal_places?: number | null;
}

export interface BodyFixedItem {
  kind: "fixed";
  text: string;
}

export interface BodySectionSpec {
  id: string;
  title: string;
  items: Array<BodyFieldItem | BodyFixedItem>;
}

export interface PresetTemplateComposition {
  can_cu: BlockToggleSpec;
  kinh_gui: BlockToggleSpec;
  tham_quyen_ban_hanh: BlockToggleSpec;
  theo_de_nghi: BlockToggleSpec;
  noi_nhan_fixed: string[];
  noi_nhan_fillable: boolean;
  ho_ten_fixed: string | null;
  heading_style: HeadingStyle;
  body_sections: BodySectionSpec[];
}

export interface ComplianceDeviation {
  path: string;
  expected: string;
  actual: string;
  message: string;
}

export interface ComplianceReport {
  preset_id: number;
  preset_name: string;
  deviations: ComplianceDeviation[];
}

export interface TemplateDraft {
  id: number;
  slug: string;
  name: string;
  version: number;
  status: "draft" | "published" | "archived";
  source_type: "preset" | "uploaded_docx";
  preset_id: number | null;
  document_type_key: string | null;
  source_artifact_id: number | null;
  org_constants: Record<string, unknown>;
  preset_composition?: PresetTemplateComposition | null;
  checklist_approved?: boolean;
  is_one_off?: boolean;
  published_at: string | null;
  review: FormGeneration | null;
  fields: TemplateFieldView[];
  compliance?: ComplianceReport | null;
}

export interface AutomaticRuleItem {
  rule_type: string;
  value: number | string;
  source_text?: string | null;
}

export interface SemanticCriterionItem {
  id: string;
  criterion: string;
  check_at?: "draft";
  source?: "instruction" | "preset" | "manual";
}

export interface FieldChecklistState {
  field_key: string;
  label: string;
  field_type: DraftFieldType;
  is_required: boolean;
  instructions: string | null;
  automatic_rules: AutomaticRuleItem[];
  semantic_criteria: SemanticCriterionItem[];
  skipped_required_clauses: string[];
}

export interface TemplateChecklist {
  template_id: number;
  status: "draft" | "published" | "archived";
  checklist_approved: boolean;
  fields: FieldChecklistState[];
}

export interface ChecklistIssue {
  field_key: string;
  code: string;
  message: string;
}

export interface FormattingPresetOption {
  id: number;
  slug: string;
  name: string;
  version: number;
  document_type_keys: string[];
}

export interface PresetFieldView {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  min_length: number | null;
  format_description: string | null;
  instruction: string | null;
}

export interface PresetOrgConstant {
  key: string;
  label: string;
  required: boolean;
  placeholder: string;
  help: string;
  allowed_prefixes?: string[];
}

export interface PresetOutlineItem {
  role: string;
  label: string;
  text: string;
}

export interface PresetDocumentType {
  key: string;
  name: string;
  ten_loai: string | null;
  abbr: string | null;
  kind: string;
  outline: PresetOutlineItem[];
  fields: PresetFieldView[];
  org_constants: PresetOrgConstant[];
  noi_nhan_defaults: string[];
  supports_no_parent_agency: boolean;
  default_heading_style?: HeadingStyle;
  default_body_sections?: BodySectionSpec[];
}

export interface PresetStyleView {
  role: string;
  label: string;
  tier: "core" | "advanced";
  properties: Record<string, unknown>;
}

export interface PresetRuleView {
  role: string;
  label: string;
  description: string;
}

export interface PresetSemanticCriterion {
  id: string;
  applies_to: string[];
  check_at: string;
  criterion: string;
}

export interface PresetManualCheck {
  id: string;
  note: string;
}

export interface PresetDetail {
  id: number;
  slug: string;
  name: string;
  version: number;
  is_builtin: boolean;
  page: {
    size?: string;
    orientation?: string;
    margin?: Record<string, number>;
    margin_allowed?: Record<string, number[]>;
  };
  font: { family?: string; encoding?: string; color?: string };
  styles: PresetStyleView[];
  decorations: PresetRuleView[];
  format_rules: PresetRuleView[];
  document_types: PresetDocumentType[];
  semantic_criteria: PresetSemanticCriterion[];
  manual_checks: PresetManualCheck[];
}

export interface PresetPreview {
  document_type_key: string;
  html: string;
  fields: PresetFieldView[];
}

export interface CreatePresetTemplateRequest {
  preset_id: number;
  document_type_key: string;
  name: string;
  org_constants: Record<string, string>;
  composition?: PresetTemplateComposition;
}

export interface SampleTemplate {
  id: string;
  filename: string;
  title: string;
  description: string;
  kind: string;
}

export interface PresetStyleValues {
  size?: number;
  case?: string;
  bold?: boolean;
  italic?: boolean;
  align?: string;
  first_line_indent?: number;
  space_before_pt?: number;
  space_after_pt?: number;
  line_spacing?: number;
  fixed_text?: string;
  optional?: boolean;
}

export interface PresetCoreValues {
  page: {
    size?: string;
    orientation?: string;
    margin: Record<string, number | null | undefined>;
  };
  font: { family?: string; color?: string };
  styles: Record<string, PresetStyleValues>;
}

export interface PresetEvidenceEntry {
  kind: string;
  quote?: string;
  locator?: string;
  confidence?: number;
  review?: string;
  [key: string]: unknown;
}

export interface PresetImportFlag {
  path: string;
  level: "missing" | "uncertain" | "info";
  message: string;
}

export interface PresetImport {
  filename: string;
  sha256: string;
  suggested_name: string;
  core: PresetCoreValues;
  advanced: Record<string, unknown>;
  evidence: Record<string, PresetEvidenceEntry>;
  flags: PresetImportFlag[];
  unsupported: string[];
  detected_roles: string[];
  missing_roles: string[];
}

export interface CreatePresetRequest {
  name: string;
  base_preset_id: number | null;
  core: PresetCoreValues;
  advanced: Record<string, unknown>;
  evidence: Record<string, PresetEvidenceEntry>;
}

export interface DraftPresetPreviewRequest {
  base_preset_id: number | null;
  core: PresetCoreValues;
  advanced: Record<string, unknown>;
  document_type_key: string;
  org_constants: Record<string, string>;
}

export interface PresetIssue {
  path: string;
  message: string;
}
