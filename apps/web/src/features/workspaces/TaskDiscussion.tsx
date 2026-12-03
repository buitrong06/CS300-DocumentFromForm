import type { EntityId } from "../../shared/api/contracts";

export interface TaskDiscussionProps {
  taskId: EntityId;
  myAssignmentId: EntityId | null;
  canViewDiscussion: boolean;
  canComment: boolean;
}

/** Owner: TV1 (UC-B07 two-channel Task discussion: shared & private Assignment channel). */
export function TaskDiscussion({
  taskId,
  myAssignmentId,
  canViewDiscussion,
  canComment,
}: TaskDiscussionProps) {
  if (!canViewDiscussion) {
    return (
      <section aria-label="Thảo luận công việc">
        <p>Bạn không có quyền xem thảo luận của công việc này.</p>
      </section>
    );
  }

  return (
    <section aria-label="Thảo luận công việc" data-task-id={taskId} data-assignment-id={myAssignmentId ?? ""}>
      <h2>Thảo luận công việc #{taskId}</h2>
      <p>
        Placeholder cho TV1 (`UC-B07` — 2 kênh Chung và Riêng theo Assignment). Quyền gửi:{" "}
        {canComment ? "Có" : "Chỉ đọc"}.
      </p>
    </section>
  );
}
