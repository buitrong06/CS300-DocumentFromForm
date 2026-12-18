import { useCallback, useState } from "react";
import { Link } from "react-router-dom";

import type { AssignmentStatus, TaskStatus } from "../../shared/api/contracts";
import { useDemoMode } from "../../app/demoMode";
import { MockBadge } from "../../shared/demo/MockBadge";
import { SkeletonList, StatusIndicator } from "../../shared/ui";
import { listWorkspaceTasks } from "./api";
import { usePrefetchList, PAGE_ITEMS } from "./prefetchList";
import { ListPager } from "./twoColumnList";
import type { Workspace } from "../workspaces/view/types";
import "./taskScreens.css";

export interface WorkspaceTasksListProps {
  workspace: Workspace;
}

/** Owner: TV2 (GET /api/workspaces/{workspace_id}/tasks). Embedded inside TV1 WorkspaceDetailPage. */
export function WorkspaceTasksList({ workspace }: WorkspaceTasksListProps) {
  const demoMode = useDemoMode();

  const [statusFilter, setStatusFilter] = useState<"" | TaskStatus>("");
  const [assignmentStatus, setAssignmentStatus] = useState<"" | AssignmentStatus>("");
  const [overdueOnly, setOverdueOnly] = useState(false);

  // A new loader identity (workspace or any filter) restarts the prefetch feed.
  const load = useCallback(
    (cursor: string | null, signal: AbortSignal) =>
      listWorkspaceTasks(
        workspace.id,
        {
          status: statusFilter || undefined,
          assignment_status: assignmentStatus || undefined,
          overdue: overdueOnly ? true : undefined,
          cursor,
          limit: PAGE_ITEMS,
        },
        signal,
      ),
    [workspace.id, statusFilter, assignmentStatus, overdueOnly],
  );
  // The demo feed pages through the same engine: /mock honours `limit` and `cursor`.
  const list = usePrefetchList(load);

  const error = list.error;
  const empty = list.settled && !error && list.items.length === 0;
  const pageItems = list.items.slice(list.page.start, list.page.end);
  const hasRows = pageItems.length > 0;

  return (
    <section className="tsk-page" aria-label="Danh sách công việc trong Workspace">
      <div className="app-toolbar-between">
        <div className="app-toolbar">
          <h2 className="app-section-title" style={{ margin: 0 }}>
            Các việc của {workspace.name}
          </h2>
          {demoMode && <MockBadge />}
        </div>
        {workspace.capabilities.can_assign && (
          <Link
            className="app-btn app-btn-primary"
            to={`/app/workspaces/${workspace.id}/tasks/new`}
            state={{
              backTo: `/app/workspaces/${workspace.id}?tab=tasks`,
              backLabel: workspace.name,
              navSection: "workspaces",
            }}
          >
            Giao việc mới
          </Link>
        )}
      </div>

      <div className="tsk-controls">
        <div className="tsk-filter-row">
          <select
            className="app-input"
            aria-label="Trạng thái công việc"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "" | TaskStatus)}
          >
            <option value="">Tất cả trạng thái Task</option>
            <option value="active">Đang hoạt động</option>
            <option value="cancelled">Đã hủy</option>
          </select>

          <select
            className="app-input"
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

          <label className="tsk-overdue-toggle">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => setOverdueOnly(e.target.checked)}
            />
            <span>Quá hạn</span>
          </label>

          {hasRows && (
            <ListPager
              pageIndex={list.page.start / PAGE_ITEMS}
              pageCount={list.pageCount}
              onPrevious={() => list.goTo(Math.max(0, list.page.start / PAGE_ITEMS - 1))}
              onNext={() => list.goTo(list.page.start / PAGE_ITEMS + 1)}
            />
          )}
        </div>
      </div>

      {error && (
        <p className="tsk-alert-notice" role="alert">
          {error.message}
        </p>
      )}

      {list.loading && <SkeletonList rows={5} label="Đang tải danh sách công việc…" />}
      {empty && <p className="tsk-empty-card">Chưa có công việc nào trong Workspace này.</p>}

      {hasRows && (
        <div className="tsk-table-wrap">
          <table className="app-table tsk-table">
            <thead>
              <tr>
                <th>Tên công việc</th>
                <th>Mẫu biểu</th>
                <th>Người giao</th>
                <th>Trạng thái</th>
                <th>Hạn nộp</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((task) => (
                <tr key={task.id}>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Link
                        to={`/app/tasks/${task.id}`}
                        state={{
                          backTo: `/app/workspaces/${workspace.id}?tab=tasks`,
                          backLabel: workspace.name,
                          navSection: "workspaces",
                        }}
                        className="app-row-title"
                      >
                        {task.title}
                      </Link>
                      {task.kind === "subtask" && (
                        <span className="tsk-kind-chip">Việc con</span>
                      )}
                    </div>
                  </td>
                  <td>{task.template_name}</td>
                  <td>{task.assigner_display_name ?? "—"}</td>
                  <td>
                    <StatusIndicator
                      status={task.status === "cancelled" ? "cancelled" : "in_progress"}
                      label={task.status === "cancelled" ? "Đã hủy" : "Đang hoạt động"}
                    />
                  </td>
                  <td className="tsk-due-cell">
                    {task.due_at
                      ? new Date(task.due_at).toLocaleDateString("vi-VN")
                      : "Không giới hạn"}
                  </td>
                  <td>
                    <div className="tsk-row-actions">
                      <Link
                        to={`/app/tasks/${task.id}`}
                        state={{
                          backTo: `/app/workspaces/${workspace.id}?tab=tasks`,
                          backLabel: workspace.name,
                          navSection: "workspaces",
                        }}
                        className="app-btn app-btn-secondary app-btn-sm"
                      >
                        Chi tiết
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
