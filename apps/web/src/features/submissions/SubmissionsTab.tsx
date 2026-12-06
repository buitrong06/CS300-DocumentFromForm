import type { EntityId } from "../../shared/api/contracts";
import { useDemoMode } from "../../figma-app/demoMode";
import { SubmissionsTabMock } from "./SubmissionsTab.mock";

export interface SubmissionsTabProps {
  taskId: EntityId;
}

/** Owner: TV3 (UC-B05 submissions history tab inside TaskDetailPage). */
export function SubmissionsTab({ taskId }: SubmissionsTabProps) {
  if (useDemoMode()) return <SubmissionsTabMock taskId={taskId} />;

  return (
    <section aria-label="Lịch sử bài nộp">
      <h2>Bài nộp của công việc #{taskId}</h2>
      <p>Placeholder cho TV3 (`GET /api/assignments/{'{assignment_id}'}/submissions`).</p>
    </section>
  );
}
