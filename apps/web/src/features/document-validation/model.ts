import type { FormValues } from "../document-filling";

export type CorrectionCategory = "spelling" | "punctuation" | "convention" | "terminology";
export type SensitiveEntityReason = "number" | "date" | "proper_name";
export type CorrectionSource = "rule" | "llm";

export interface RuleFinding {
  id: string;
  type: "rule" | "semantic" | "uncertain";
  fieldName: string;
  fieldKey: keyof FormValues | string;
  title: string;
  message: string;
  evidence?: string;
  criterion?: string;
}

export interface CorrectionSuggestion {
  id: string;
  field_key: string;
  field_label: string;
  category: CorrectionCategory;
  source: CorrectionSource;
  original_text: string;
  suggested_text: string;
  start_offset: number;
  end_offset: number;
  context_before: string;
  context_after: string;
  reason: string;
  is_sensitive_entity: boolean;
  sensitive_entity_reasons: SensitiveEntityReason[];
}

/** Whether the LLM really checked the text; "partial" means some Fields were left out. */
export type ProofreadLLMStatus = "disabled" | "ok" | "partial" | "failed";

export interface CorrectionSuggestionsResult {
  draft_version: number;
  provider: string;
  model: string;
  guard_provider: string;
  prompt_version: string;
  llm_status: ProofreadLLMStatus;
  checked_at: string;
  suggestions: CorrectionSuggestion[];
  diagnostics: string[];
  is_stale: boolean;
}
