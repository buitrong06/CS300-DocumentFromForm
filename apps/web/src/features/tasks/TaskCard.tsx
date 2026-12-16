import { Link } from "react-router-dom";

import type { AssignmentStatus, AssignmentView } from "../../shared/api/contracts";
import type { TaskCardItem } from "./types";

const STATUS_DISPLAY: Record<AssignmentStatus, string> = {
  assigned: "Đã được giao",
  in_progress: "Đang tiến hành",
  submitted: "Đã nộp",
  approved: "Đã duyệt",
  revision_needed: "Cần chỉnh sửa",
  cancelled: "Đã huỷ",
};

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
  task: TaskCardItem;
  /** Present for "my tasks" cards; a Workspace list card has no assignment row. */
  assignment?: AssignmentView | null;
}

/**
 * One Task card shared by My Tasks and the Workspace task list (Owner: TV2).
 * The card is the `<li>` row itself, so a two-column list can drop it straight
 * into its column.
 */
export function TaskCard({ task, assignment = null }: TaskCardProps) {
  const statusTone =
    assignment?.status === "approved" || (!assignment && task.status === "active")
      ? "fapp-status fapp-status-green"
      : assignment?.status === "revision_needed" ||
          assignment?.status === "cancelled" ||
          (!assignment && task.status === "cancelled")
        ? "fapp-status fapp-status-red"
        : "fapp-status fapp-status-gray";

  return (
    <li className="fapp-task-card tsk-card">
      <div className="tsk-card-head">
        <Link className="fapp-task-title" to={`/app/tasks/${task.id}`}>
          <h3>{task.title}</h3>
        </Link>
        <div className="tsk-card-badges">
          {assignment ? (
            <span className={statusTone}>{STATUS_DISPLAY[assignment.status]}</span>
          ) : (
            <span className={statusTone}>
              {task.status === "active" ? "Đang hoạt động" : "Đã huỷ"}
            </span>
          )}
          {assignment?.overdue && <span className="fapp-status fapp-status-red">Quá hạn nộp</span>}
        </div>
      </div>

      <div className="fapp-task-meta tsk-card-meta">
        <span>{task.template_name}</span>
        <span>
          Từ <strong>{task.workspace_name}</strong>
        </span>
        {task.assigner_display_name && (
          <span>
            <strong>Người giao</strong>: {task.assigner_display_name}
          </span>
        )}
      </div>

      <div className="tsk-card-foot">
        <span className="tsk-card-due">
          {task.due_at ? `Hạn: ${formatDue(task.due_at)}` : "Không giới hạn hạn nộp"}
        </span>
        <div className="fapp-task-actions">
          <Link className="fapp-btn fapp-btn-secondary fapp-btn-sm" to={`/app/tasks/${task.id}`}>
            Chi tiết
          </Link>
          {assignment?.draft_id != null && (
            <Link
              className="fapp-btn fapp-btn-primary fapp-btn-sm"
              to={`/app/drafts/${assignment.draft_id}`}
            >
              Điền biểu mẫu
            </Link>
          )}
        </div>
      </div>
    </li>
  );
}
