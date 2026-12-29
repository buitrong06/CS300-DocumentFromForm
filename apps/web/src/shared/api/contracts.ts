export type EntityId = number;
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type TemplateSourceType = "preset" | "uploaded_docx";
export type TemplateFieldType =
  | "short_text"
  | "long_text"
  | "date"
  | "number"
  | "amount_of_money"
  | "choice";

export interface PublishedTemplateField {
  id: EntityId;
  field_key: string;
  label: string;
  field_type: TemplateFieldType;
  is_required: boolean;
  instructions: string;
  display_order: number;
  bindings: JsonValue[];
  automatic_rules: JsonValue[];
  semantic_criteria: JsonValue[];
}

export interface PublishedTemplate {
  id: EntityId;
  slug: string;
  name: string;
  version: number;
  status: "published";
  source_type: TemplateSourceType;
  preset_id: EntityId | null;
  source_artifact_id: EntityId | null;
  fields: PublishedTemplateField[];
  published_at: string;
}

export interface DraftState {
  id: EntityId;
  template_id: EntityId;
  owner_id: EntityId;
  title: string;
  is_personal: boolean;
  field_values: Record<string, JsonValue>;
  version: number;
  updated_at: string;
}

export interface DraftSaveRequest {
  expected_version: number;
  field_values: Record<string, JsonValue>;
}

export type FindingKind = "required" | "automatic_rule" | "semantic_criterion";
export type FindingStatus = "failed" | "warning" | "uncertain" | "passed";

export interface ValidationFinding {
  field_key: string;
  kind: FindingKind;
  status: FindingStatus;
  code: string;
  message: string;
  criterion: string | null;
  evidence_quote: string | null;
}

export interface GateDecision {
  final_export_allowed: boolean;
  submit_allowed: boolean;
  blocking_codes: string[];
  warning_codes: string[];
}

export interface ValidationResult {
  draft_id: EntityId;
  draft_version: number;
  checked_field_keys: string[];
  findings: ValidationFinding[];
  gate: GateDecision;
}

export type RenderSourceType = "draft" | "submission";
export type RenderFormat = "docx" | "pdf";
export type RenderPurpose = "preview" | "draft_export" | "final_export";

export interface RenderRequest {
  source_type: RenderSourceType;
  source_id: EntityId;
  source_draft_version: number | null;
  format: RenderFormat;
  purpose: RenderPurpose;
}

export interface RenderSnapshot extends RenderRequest {
  id: EntityId;
  artifact_id: EntityId;
  rendered_at: string;
}

export interface SubmissionCreateRequest {
  assignment_id: EntityId;
  expected_draft_version: number;
}

export interface SubmissionSnapshot {
  id: EntityId;
  public_code: string;
  task_id: EntityId;
  assignment_id: EntityId;
  submitted_by: EntityId;
  template_id: EntityId;
  source_draft_version: number;
  field_values_snapshot: Record<string, JsonValue>;
  field_labels_snapshot: Record<string, string>;
  verification_summary: ValidationResult;
  created_at: string;
}

export type ApplyMode = "direct" | "combine" | "rewrite";

export interface ApplyRequest {
  parent_draft_id: EntityId;
  expected_parent_draft_version: number;
  target_template_field_id: EntityId;
  value_after: JsonValue;
  apply_mode: ApplyMode;
  source_submission_ids: EntityId[];
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export type WorkspaceRole = "admin" | "member";
export type TaskKind = "task" | "subtask";
export type TaskStatus = "active" | "cancelled";
export type AssignmentStatus =
  | "assigned"
  | "in_progress"
  | "submitted"
  | "approved"
  | "revision_needed"
  | "cancelled";
export type FieldAccessMode = "editable" | "readonly";
export type ReviewDecision = "approved" | "revision_requested";
export type MentionType = "field" | "submission";

export interface WorkspaceMembershipView {
  role: WorkspaceRole;
  can_assign: boolean;
}

export interface WorkspaceCapabilities {
  can_manage_members: boolean;
  can_assign: boolean;
}

export interface WorkspaceView {
  id: EntityId;
  slug: string;
  name: string;
  created_at: string;
  membership: WorkspaceMembershipView;
  capabilities: WorkspaceCapabilities;
}

export interface WorkspaceMemberView {
  user_id: EntityId;
  display_name: string;
  role: WorkspaceRole;
  can_assign: boolean;
  is_active: boolean;
}

export interface TaskSummary {
  id: EntityId;
  workspace_id: EntityId;
  workspace_name: string;
  template_id: EntityId;
  template_name: string;
  title: string;
  kind: TaskKind;
  status: TaskStatus;
  due_at: string | null;
  created_at: string;
}

export interface AssignmentView {
  id: EntityId;
  task_id: EntityId;
  assignee_id: EntityId;
  assignee_display_name: string;
  status: AssignmentStatus;
  overdue: boolean;
  updated_at: string;
  draft_id: EntityId | null;
  latest_submission_id: EntityId | null;
}

export interface TaskCapabilities {
  can_cancel: boolean;
  can_view_progress: boolean;
  can_view_submissions: boolean;
  can_create_subtask: boolean;
  can_apply: boolean;
  can_view_discussion: boolean;
  can_comment: boolean;
}

export interface TaskDetail {
  task: TaskSummary;
  instructions: string | null;
  assigner_id: EntityId;
  assigner_display_name: string;
  my_assignment: AssignmentView | null;
  capabilities: TaskCapabilities;
}

export interface FieldAccessItem {
  template_field_id: EntityId;
  field_key: string;
  access_mode: FieldAccessMode;
}

export interface AssignmentEditorContext {
  task_id: EntityId;
  assignment_id: EntityId;
  workspace_id: EntityId;
  can_submit: boolean;
  field_access: FieldAccessItem[];
}

export interface ReviewView {
  id: EntityId;
  submission_id: EntityId;
  reviewer_id: EntityId;
  decision: ReviewDecision;
  feedback: string | null;
  created_at: string;
}

export interface SubmissionCapabilities {
  can_review: boolean;
  can_export: boolean;
}

export interface SubmissionDetail {
  submission: SubmissionSnapshot;
  review: ReviewView | null;
  is_latest: boolean;
  capabilities: SubmissionCapabilities;
}

export interface CommentMentionInput {
  offset: number;
  length: number;
  type: MentionType;
  id: EntityId;
}

export interface CommentMentionView extends CommentMentionInput {
  field_key?: string | null;
  label?: string | null;
  public_code?: string | null;
}

export interface TaskCommentView {
  id: EntityId;
  task_id: EntityId;
  assignment_id: EntityId | null;
  author_id: EntityId;
  author_display_name: string;
  body: string;
  mentions: CommentMentionView[];
  created_at: string;
}

export interface WarningView {
  code: string;
  message: string;
  template_field_ids?: EntityId[] | null;
  task_ids?: EntityId[] | null;
}

export interface NotificationView {
  id: EntityId;
  event_type: string;
  task_id: EntityId | null;
  submission_id: EntityId | null;
  title: string;
  occurred_at: string;
  href: string;
}
