import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import type { EntityId, TaskStatus, TaskSummary } from "../../shared/api/contracts";
import { listSubtasks } from "./api";
import { CreateSubtaskForm } from "./CreateSubtaskForm";

export interface SubtasksTabProps {
  canCreate: boolean;
  taskId: EntityId;
  parentAssignmentId: EntityId | null;
}

/** Owner: TV4 (list & create Subtasks tab inside TaskDetailPage). */
export function SubtasksTab({ taskId, parentAssignmentId, canCreate }: SubtasksTabProps) {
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
      data-task-id={taskId}
      data-parent-assignment-id={parentAssignmentId}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          marginBottom: 12,
        }}
      >
        <h2>Việc con của công việc #{taskId}</h2>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <select
            aria-label="Lọc trạng thái việc con"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as TaskStatus | "all")}
          >
            <option value="all">Tất cả trạng thái</option>
            <option value="active">Đang hoạt động</option>
            <option value="cancelled">Đã hủy</option>
          </select>
          {canCreate && (
            <button type="button" onClick={() => setShowCreateForm((open) => !open)}>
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
        <p>Đang tải danh sách việc con…</p>
      ) : items.length === 0 ? (
        <p>Chưa có việc con nào được giao từ phân công này.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 8 }}>
          {items.map((subtask) => (
            <li
              key={subtask.id}
              style={{
                border: "1px solid #e2e8f0",
                borderRadius: 8,
                padding: 12,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
              }}
            >
              <div>
                <strong>{subtask.title}</strong>
                <div style={{ fontSize: 13, color: "#475569" }}>
                  Không gian: {subtask.workspace_name} · Trạng thái:{" "}
                  {subtask.status === "active" ? "Đang hoạt động" : "Đã hủy"}
                  {subtask.due_at ? ` · Hạn: ${new Date(subtask.due_at).toLocaleString("vi-VN")}` : ""}
                </div>
              </div>
              <Link to={`/app/tasks/${subtask.id}`}>Mở việc con</Link>
            </li>
          ))}
        </ul>
      )}

      {nextCursor && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadSubtasks(nextCursor, true)}
          style={{ marginTop: 12 }}
        >
          {loading ? "Đang tải…" : "Tải thêm"}
        </button>
      )}
    </section>
  );
}
