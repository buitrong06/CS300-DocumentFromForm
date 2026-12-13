import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import type { AssignmentStatus, EntityId, TaskStatus } from "../../shared/api/contracts";
import { useDemoMode } from "../../figma-app/demoMode";
import { MockBadge } from "../../shared/demo/MockBadge";
import { loadAllPages } from "../../shared/demo/mockData";
import { listWorkspaceTasks } from "./api";
import { TaskCard } from "./TaskCard";
import type { TaskCardItem } from "./types";

export interface WorkspaceTasksListProps {
  workspaceId: EntityId;
}

/** Owner: TV2 (GET /api/workspaces/{workspace_id}/tasks). Embedded inside TV1 WorkspaceDetailPage. */
export function WorkspaceTasksList({ workspaceId }: WorkspaceTasksListProps) {
  const demoMode = useDemoMode();
  const [tasks, setTasks] = useState<TaskCardItem[]>([]);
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
        // Demo mode has no Assignment rows to filter on and ships ~20 Tasks:
        // pull the whole `/mock` feed so the list scrolls like the real one.
        const page = demoMode
          ? {
              items: (await loadAllPages<{ items?: TaskCardItem[] }>(
                `/api/workspaces/${workspaceId}/tasks`,
              )).items ?? [],
              next_cursor: null,
            }
          : await listWorkspaceTasks(workspaceId, {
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
    [workspaceId, statusFilter, assignmentStatus, overdueOnly, demoMode],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void fetchTasks(null), 0);
    return () => window.clearTimeout(timer);
  }, [fetchTasks]);

  return (
    <section aria-label="Danh sách công việc trong Workspace">
      <div className="fapp-toolbar">
        <h2>Công việc của Workspace #{workspaceId}</h2>
        {demoMode && <MockBadge />}
        <Link to={`/app/workspaces/${workspaceId}/tasks/new`}>Giao việc mới</Link>
      </div>

      <div className="fapp-toolbar">
        <select
          className="fapp-input"
          aria-label="Trạng thái công việc"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as "" | TaskStatus)}
        >
          <option value="">Tất cả trạng thái Task</option>
          <option value="active">Đang hoạt động</option>
          <option value="cancelled">Đã hủy</option>
        </select>

        <select
          className="fapp-input"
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
        <ul className="fapp-row-list">
          {tasks.map((task) => (
            <TaskCard key={task.id} task={task} />
          ))}
        </ul>
      )}

      {nextCursor && (
        <button
          type="button"
          disabled={loadingMore}
          onClick={() => void fetchTasks(nextCursor)}
          className="fapp-btn fapp-btn-secondary"
        >
          {loadingMore ? "Đang tải thêm…" : "Tải thêm"}
        </button>
      )}
    </section>
  );
}
