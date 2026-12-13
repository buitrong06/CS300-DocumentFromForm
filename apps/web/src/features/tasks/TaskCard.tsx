import { Link } from "react-router-dom";

import type { AssignmentView, TaskSummary } from "../../shared/api/contracts";
import { ASSIGNMENT_STATUS_LABELS } from "./types";

function formatDue(dueAt: string): string {
  return new Date(dueAt).toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export interface TaskCardProps {
  task: TaskSummary;
  fromWorkspace?: boolean;
  /** Present for "my tasks" cards; a Workspace list card has no assignment row. */
  assignment?: AssignmentView | null;
}

/** One Task card shared by My Tasks and the Workspace task list (Owner: TV2). */
export function TaskCard({ task, assignment = null, fromWorkspace = false }: TaskCardProps) {
  const detailPath = `/app/tasks/${task.id}${fromWorkspace ? "?from=workspace" : ""}`;
  return (
    <li className="fapp-task-card">
      <div>
        <Link className="fapp-task-title" to={detailPath}>
          <h3>{task.title}</h3>
        </Link>

        <div className="fapp-task-meta">
          <div>{task.template_name}</div>
          <div>Từ <strong>{task.workspace_name}</strong></div>
          <div className="fapp-toolbar">
            {assignment ? (
              <span className="fapp-chip fapp-chip-gray">
                {ASSIGNMENT_STATUS_LABELS[assignment.status]}
              </span>
            ) : (
              <span className="fapp-chip fapp-chip-gray">
                {task.status === "active" ? "Đang hoạt động" : "Đã hủy"}
              </span>
            )}
            {assignment?.overdue && (
              <span className="fapp-chip fapp-chip-red">Quá hạn nộp</span>
            )}
          </div>
        </div>

        {task.due_at && (
          <div className="fapp-task-meta">
            Hạn: {formatDue(task.due_at)}
          </div>
        )}
      </div>

      <div className="fapp-task-actions">
        <Link className="fapp-btn fapp-btn-secondary" to={detailPath}>
          Chi tiết
        </Link>
        {assignment?.draft_id != null && (
          <Link className="fapp-btn fapp-btn-primary" to={`/app/drafts/${assignment.draft_id}`}>
            Điền biểu mẫu
          </Link>
        )}
      </div>
    </li>
  );
}
