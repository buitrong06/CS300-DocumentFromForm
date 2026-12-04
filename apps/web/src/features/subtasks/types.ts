import type {
  AssignmentView,
  EntityId,
  FieldAccessMode,
  TaskSummary,
  WarningView,
} from "../../shared/api/contracts";

export interface SubtaskFieldOption {
  template_field_id: EntityId;
  field_key: string;
  label: string;
  allowed_access_modes: FieldAccessMode[];
}

export interface SubtaskWorkspaceOption {
  id: EntityId;
  name: string;
}

export interface SiblingSubtaskOption {
  task_id: EntityId;
  workspace_id: EntityId;
  title: string;
  editable_template_field_ids: EntityId[];
}

export interface SubtaskOptionsResponse {
  fields: SubtaskFieldOption[];
  workspaces: SubtaskWorkspaceOption[];
  sibling_subtasks: SiblingSubtaskOption[];
  parent_due_at: string | null;
}

export interface CreateSubtaskRequest {
  workspace_id: EntityId;
  title: string;
  assignee_ids: EntityId[];
  editable_template_field_ids: EntityId[];
  readonly_template_field_ids: EntityId[];
  instructions: string | null;
  due_at: string | null;
}

export interface CreateSubtaskResponse {
  task: TaskSummary;
  assignments: AssignmentView[];
  warnings: WarningView[];
}

export type FieldScopeChoice = "hidden" | "readonly" | "editable";
