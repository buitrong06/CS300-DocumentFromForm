import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import type { SidebarNavItem } from "../../app/navigation";
import type { EntityId, TaskStatus, TaskSummary } from "../../shared/api/contracts";
import { SkeletonList } from "../../shared/ui";
import { listSubtasks } from "./api";
import { CreateSubtaskForm } from "./CreateSubtaskForm";

export interface SubtasksTabProps {
  canCreate: boolean;
  taskId: EntityId;
  parentAssignmentId: EntityId | null;
  parentTaskTitle?: string;
  navSection?: SidebarNavItem["id"];
}

/** Owner: TV4 (list & create Subtasks tab inside TaskDetailPage). */
export function SubtasksTab({
  taskId,
  parentAssignmentId,
  canCreate,
  parentTaskTitle,
  navSection = "tasks",
}: SubtasksTabProps) {
  const [items, setItems] = useState<TaskSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<TaskStatus | "all">("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  const loadSubtasks = useCallback(
    async (cursor?: string | null, append = false) => {
      if (parentAssignmentId === null) return;
      setLoading(true);
      setError(null);
      try {
        const page = await listSubtasks(parentAssignmentId, {
          status: statusFilter === "all" ? undefined : statusFilter,
          cursor,
        });
        setItems((prev) => (append ? [...prev, ...page.items] : page.items));
        setNextCursor(page.next_cursor);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Không thể tải danh sách việc con.");
      } finally {
        setLoading(false);
      }
    },
    [parentAssignmentId, statusFilter],
  );

  useEffect(() => {
    if (parentAssignmentId === null) {
      return;
    }
    let active = true;
    listSubtasks(parentAssignmentId, {
      status: statusFilter === "all" ? undefined : statusFilter,
      cursor: null,
    })
      .then((page) => {
        if (!active) return;
        setItems(page.items);
        setNextCursor(page.next_cursor);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Không thể tải danh sách việc con.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [parentAssignmentId, statusFilter]);

  if (parentAssignmentId === null) {
    return (
      <section aria-label="Việc con" data-task-id={taskId} data-parent-assignment-id="">
        <h2>Việc con của công việc #{taskId}</h2>
        <p>Chỉ người được giao phân công trong công việc này mới có thể xem và tạo việc con.</p>
      </section>
    );
  }

  return (
    <section
      aria-label="Việc con"
      className="app-card app-stack"
      data-task-id={taskId}
      data-parent-assignment-id={parentAssignmentId}
    >
      <div className="app-toolbar-between">
        <h2>Việc con của công việc #{taskId}</h2>
        <div className="app-toolbar">
          <select
            className="app-input"
            aria-label="Lọc trạng thái việc con"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as TaskStatus | "all")}
          >
            <option value="all">Tất cả trạng thái</option>
            <option value="active">Đang hoạt động</option>
            <option value="cancelled">Đã hủy</option>
          </select>
          {canCreate && (
            <button type="button" className="app-btn app-btn-primary" onClick={() => setShowCreateForm((open) => !open)}>
              {showCreateForm ? "Đóng biểu mẫu" : "Tạo việc con"}
            </button>
          )}
        </div>
      </div>

      {canCreate && showCreateForm && (
        <CreateSubtaskForm
          parentAssignmentId={parentAssignmentId}
          onCancel={() => setShowCreateForm(false)}
          onCreated={() => {
            setShowCreateForm(false);
            void loadSubtasks(null, false);
          }}
        />
      )}

      {error && (
        <p role="alert" style={{ color: "#b91c1c" }}>
          {error}
        </p>
      )}

      {loading && items.length === 0 ? (
        <SkeletonList rows={4} label="Đang tải danh sách việc con…" />
      ) : items.length === 0 ? (
        <p>Chưa có việc con nào được giao từ phân công này.</p>
      ) : (
        <ul className="app-task-list">
          {items.map((subtask) => (
            <li
              key={subtask.id}
              className="app-task-card"
            >
              <div>
                <strong>{subtask.title}</strong>
                <div style={{ fontSize: 13.5, color: "var(--text-muted)", display: "flex", flexWrap: "wrap", gap: "4px 16px" }}>
                  <span>Không gian: {subtask.workspace_name}</span>
                  <span>
                    Trạng thái: {subtask.status === "active" ? "Đang hoạt động" : "Đã hủy"}
                  </span>
                  {subtask.due_at && (
                    <span>Hạn: {new Date(subtask.due_at).toLocaleString("vi-VN")}</span>
                  )}
                </div>
              </div>
              <Link
                className="app-btn app-btn-secondary"
                to={`/app/tasks/${subtask.id}`}
                state={{
                  backTo: `/app/tasks/${taskId}?tab=subtasks`,
                  backLabel: parentTaskTitle ? `Việc cha: ${parentTaskTitle}` : `Công việc cha #${taskId}`,
                  navSection,
                }}
              >
                Mở việc con
              </Link>
            </li>
          ))}
        </ul>
      )}

      {nextCursor && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadSubtasks(nextCursor, true)}
          className="app-btn app-btn-secondary"
        >
          {loading ? "Đang tải…" : "Tải thêm"}
        </button>
      )}
    </section>
  );
}
