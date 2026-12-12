import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import type { AssignmentStatus, EntityId, TaskStatus, TaskSummary } from "../../shared/api/contracts";
import { listWorkspaceTasks } from "./api";

export interface WorkspaceTasksListProps {
  workspaceId: EntityId;
  canAssign: boolean;
}

/** Owner: TV2 (GET /api/workspaces/{workspace_id}/tasks). Embedded inside TV1 WorkspaceDetailPage. */
export function WorkspaceTasksList({ workspaceId, canAssign }: WorkspaceTasksListProps) {
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<"" | TaskStatus>("");
  const [assignmentStatus, setAssignmentStatus] = useState<"" | AssignmentStatus>("");
  const [overdueOnly, setOverdueOnly] = useState(false);

  const fetchTasks = useCallback(
    async (cursor?: string | null) => {
      const isLoadMore = Boolean(cursor);
      if (isLoadMore) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const page = await listWorkspaceTasks(workspaceId, {
          status: statusFilter || undefined,
          assignment_status: assignmentStatus || undefined,
          overdue: overdueOnly ? true : undefined,
          cursor: cursor ?? undefined,
        });
        setTasks((prev) => (isLoadMore ? [...prev, ...page.items] : page.items));
        setNextCursor(page.next_cursor);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Không thể tải danh sách công việc.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [workspaceId, statusFilter, assignmentStatus, overdueOnly],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void fetchTasks(null), 0);
    return () => window.clearTimeout(timer);
  }, [fetchTasks]);

  return (
    <section aria-label="Danh sách công việc trong Workspace">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <h2>Công việc của Workspace #{workspaceId}</h2>
        {canAssign && <Link to={`/app/workspaces/${workspaceId}/tasks/new`}>Giao việc mới</Link>}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        <select
          aria-label="Trạng thái công việc"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as "" | TaskStatus)}
        >
          <option value="">Tất cả trạng thái Task</option>
          <option value="active">Đang hoạt động</option>
          <option value="cancelled">Đã hủy</option>
        </select>

        <select
          aria-label="Trạng thái phân công"
          value={assignmentStatus}
          onChange={(e) => setAssignmentStatus(e.target.value as "" | AssignmentStatus)}
        >
          <option value="">Tất cả tiến độ</option>
          <option value="assigned">Mới giao</option>
          <option value="in_progress">Đang thực hiện</option>
          <option value="submitted">Đã nộp</option>
          <option value="approved">Đã duyệt</option>
          <option value="revision_needed">Cần chỉnh sửa</option>
          <option value="cancelled">Đã hủy</option>
        </select>

        <label>
          <input
            type="checkbox"
            checked={overdueOnly}
            onChange={(e) => setOverdueOnly(e.target.checked)}
          />{" "}
          Quá hạn
        </label>
      </div>

      {error && <p role="alert">{error}</p>}

      {loading ? (
        <p>Đang tải danh sách công việc…</p>
      ) : tasks.length === 0 ? (
        <p>Chưa có công việc nào trong Workspace này.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 8 }}>
          {tasks.map((task) => (
            <li key={task.id} style={{ border: "1px solid #d0d7de", borderRadius: 6, padding: 10 }}>
              <Link to={`/app/tasks/${task.id}`}>
                <strong>{task.title}</strong>
              </Link>
              <div>
                <small>
                  Mẫu: {task.template_name} · Trạng thái: {task.status}
                  {task.due_at ? ` · Hạn: ${new Date(task.due_at).toLocaleString("vi-VN")}` : ""}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}

      {nextCursor && (
        <button
          type="button"
          disabled={loadingMore}
          onClick={() => void fetchTasks(nextCursor)}
          style={{ marginTop: 12 }}
        >
          {loadingMore ? "Đang tải thêm…" : "Tải thêm"}
        </button>
      )}
    </section>
  );
}
