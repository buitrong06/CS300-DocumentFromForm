import type { EntityId } from "../../shared/api/contracts";

export interface SubtasksTabProps {
  taskId: EntityId;
  parentAssignmentId: EntityId | null;
}

/** Owner: TV4 (UC-B03 list & create Subtasks tab inside TaskDetailPage). */
export function SubtasksTab({ taskId, parentAssignmentId }: SubtasksTabProps) {
  return (
    <section
      aria-label="Việc con"
      data-task-id={taskId}
      data-parent-assignment-id={parentAssignmentId ?? ""}
    >
      <h2>Việc con của công việc #{taskId}</h2>
      <p>Placeholder cho TV4 (`UC-B03` — danh sách Subtask và tạo Subtask mới theo phạm vi Field).</p>
    </section>
  );
}
