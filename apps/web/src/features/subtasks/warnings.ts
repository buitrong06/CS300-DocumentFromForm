import type { EntityId, WarningView } from "../../shared/api/contracts";
import type { SiblingSubtaskOption } from "./types";

export function previewSubtaskWarnings(params: {
  editableFieldIds: EntityId[];
  siblingSubtasks: SiblingSubtaskOption[];
  dueAt: string;
  parentDueAt: string | null;
}): WarningView[] {
  const warnings: WarningView[] = [];
  const editableSet = new Set(params.editableFieldIds);

  if (editableSet.size > 0 && params.siblingSubtasks.length > 0) {
    const overlappingFieldIds = new Set<EntityId>();
    const overlappingTaskIds: EntityId[] = [];
    const overlappingTitles: string[] = [];

    for (const sibling of params.siblingSubtasks) {
      let matchesSibling = false;
      for (const fieldId of sibling.editable_template_field_ids) {
        if (editableSet.has(fieldId)) {
          overlappingFieldIds.add(fieldId);
          matchesSibling = true;
        }
      }
      if (matchesSibling) {
        overlappingTaskIds.push(sibling.task_id);
        overlappingTitles.push(sibling.title);
      }
    }

    if (overlappingFieldIds.size > 0) {
      warnings.push({
        code: "FIELD_OVERLAP",
        message: `Một số trường chỉnh sửa đang trùng với việc con đang hoạt động: ${overlappingTitles.join(", ")}.`,
        template_field_ids: Array.from(overlappingFieldIds),
        task_ids: overlappingTaskIds,
      });
    }
  }

  if (params.dueAt.trim() && params.parentDueAt) {
    const childTime = Date.parse(params.dueAt);
    const parentTime = Date.parse(params.parentDueAt);
    if (!Number.isNaN(childTime) && !Number.isNaN(parentTime) && childTime > parentTime) {
      warnings.push({
        code: "DUE_AFTER_PARENT",
        message: "Hạn hoàn thành của việc con muộn hơn hạn của công việc cha.",
      });
    }
  }

  return warnings;
}
