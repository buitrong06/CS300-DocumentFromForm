import type { ApplyMode, EntityId, JsonValue } from "../../shared/api/contracts";

/** `GET /api/tasks/{id}/apply-options` (UC-B06). `mode` and `template_id` are additive helpers. */
export type ApplyContext = "parent_assignee" | "root_assigner";

export interface ApplyTargetDraft {
  id: EntityId;
  template_id: EntityId;
  version: number;
}

export interface ApplyTargetOption {
  id: EntityId;
  title: string;
  version: number;
}

export interface ApplyContribution {
  submission_id: EntityId;
  source_task_id: EntityId;
  public_code: string;
  value: JsonValue;
}

export interface ApplyFieldOption {
  template_field_id: EntityId;
  field_key: string;
  label: string;
  current_value: JsonValue;
  contributions: ApplyContribution[];
}

export interface ApplyOptions {
  mode: ApplyContext;
  template_id: EntityId;
  target_draft: ApplyTargetDraft | null;
  targets: ApplyTargetOption[];
  fields: ApplyFieldOption[];
}

/** `POST /api/apply` response. */
export interface ApplyResult {
  draft_id: EntityId;
  draft_version: number;
  field_key: string;
  value_after: string;
  apply_log_id: EntityId;
}

export const APPLY_MODE_LABELS: Record<ApplyMode, string> = {
  direct: "Lấy nguyên giá trị",
  combine: "Kết hợp nhiều nguồn",
  rewrite: "Viết lại",
};
