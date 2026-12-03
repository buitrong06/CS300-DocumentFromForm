import type { EntityId } from "../../shared/api/contracts";

export interface ApplyTabProps {
  taskId: EntityId;
}

/** Owner: TV5 (UC-B06 manual Apply tab inside TaskDetailPage). */
export function ApplyTab({ taskId }: ApplyTabProps) {
  return (
    <section aria-label="Tích hợp kết quả">
      <h2>Tích hợp kết quả cho công việc #{taskId}</h2>
      <p>Placeholder cho TV5 (`UC-B06` — chọn nguồn đã duyệt và Apply thủ công vào Draft đích).</p>
    </section>
  );
}
