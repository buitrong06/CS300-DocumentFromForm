import type { EntityId } from "../../shared/api/contracts";

export interface SubmissionsTabProps {
  taskId: EntityId;
}

/** Owner: TV3 (UC-B05 submissions history tab inside TaskDetailPage). */
export function SubmissionsTab({ taskId }: SubmissionsTabProps) {
  return (
    <section aria-label="Lịch sử bài nộp">
      <h2>Bài nộp của công việc #{taskId}</h2>
      <p>Placeholder cho TV3 (`GET /api/assignments/{'{assignment_id}'}/submissions`).</p>
    </section>
  );
}
