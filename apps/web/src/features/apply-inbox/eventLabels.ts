export const EVENT_LABELS: Record<string, string> = {
  AssignmentCreated: "Được giao việc",
  TaskCancelled: "Công việc bị hủy",
  AssignmentCancelled: "Phần việc bị hủy",
  SubmissionCreated: "Bài nộp mới",
  SubmissionApproved: "Bài nộp được duyệt",
  RevisionRequested: "Cần chỉnh sửa",
  TaskCommentCreated: "Thảo luận mới",
};

export function eventLabel(eventType: string): string {
  return EVENT_LABELS[eventType] ?? "Cập nhật";
}
