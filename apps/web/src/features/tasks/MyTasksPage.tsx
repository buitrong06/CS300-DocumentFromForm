import { Send20Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { useDemoMode } from "../../app/demoMode";
import type { NavBackState } from "../../app/navigation";
import type { AssignmentStatus, TaskStatus } from "../../shared/api/contracts";
import { MockBadge } from "../../shared/demo/MockBadge";
import { SkeletonList, StatusIndicator } from "../../shared/ui";
import { useAuth } from "../auth/useAuth";
import { revisionSubmissionHref, submissionLinkState } from "../submissions/assignmentLinks";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { listWorkspaces } from "../workspaces/api";
import { listMyAssignments, listWorkspaceTasks } from "./api";
import type { MyAssignmentItem, TaskCardItem } from "./types";
import { usePrefetchList, PAGE_ITEMS } from "./prefetchList";
import { ListPager } from "./twoColumnList";
import "./taskScreens.css";

const ASSIGNMENT_STATUS_LABEL: Record<AssignmentStatus, string> = {
  assigned: "Mới giao",
  in_progress: "Đang làm",
  submitted: "Đã nộp",
  approved: "Đã duyệt",
  revision_needed: "Cần sửa",
  cancelled: "Đã hủy",
};

const ACTIONABLE_ASSIGNMENT_STATUSES = new Set<AssignmentStatus>([
  "assigned",
  "in_progress",
  "revision_needed",
]);

const VALID_ASSIGNMENT_STATUSES = new Set<AssignmentStatus>([
  "assigned",
  "in_progress",
  "submitted",
  "approved",
  "revision_needed",
  "cancelled",
]);

type TasksHubView = "assigned" | "delegated";
type SortField = "name" | "due_at" | "assigned_at";
type SortOrder = "asc" | "desc";

const STATUS_OPTIONS: Array<{ value: "" | AssignmentStatus; label: string }> = [
  { value: "", label: "Tất cả trạng thái" },
  { value: "assigned", label: "Mới giao" },
  { value: "in_progress", label: "Đang thực hiện" },
  { value: "submitted", label: "Đã nộp" },
  { value: "approved", label: "Đã duyệt" },
  { value: "revision_needed", label: "Cần chỉnh sửa" },
  { value: "cancelled", label: "Đã hủy" },
];

const ASSIGNED_BACK_STATE: NavBackState = {
  backTo: "/app/tasks",
  backLabel: "Việc của tôi",
  navSection: "tasks",
};

const DELEGATED_BACK_STATE: NavBackState = {
  backTo: "/app/tasks?view=delegated",
  backLabel: "Việc tôi đã giao",
  navSection: "tasks",
};

function parseStatus(raw: string | null): "" | AssignmentStatus {
  if (raw && VALID_ASSIGNMENT_STATUSES.has(raw as AssignmentStatus)) {
    return raw as AssignmentStatus;
  }
  return "";
}

/** Owner: TV2 (UC-B02 GET /api/me/assignments + cross-workspace Assigner coordination view). */
export function MyTasksPage() {
  const demoMode = useDemoMode();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeView: TasksHubView =
    searchParams.get("view") === "delegated" ? "delegated" : "assigned";
  const assignedBackState = {
    ...ASSIGNED_BACK_STATE,
    backTo: searchParams.size ? `/app/tasks?${searchParams}` : "/app/tasks",
  };

  const switchView = (nextView: TasksHubView) => {
    setSearchParams(nextView === "delegated" ? { view: "delegated" } : {});
  };

  return (
    <section className="tsk-page" aria-label="Việc của tôi">
      <div className="tsk-hub-bar">
        <div className="tsk-hub-tabs" role="tablist" aria-label="Chế độ xem công việc">
          <button
            type="button"
            role="tab"
            aria-selected={activeView === "assigned"}
            className={`tsk-hub-tab${activeView === "assigned" ? " is-active" : ""}`}
            onClick={() => switchView("assigned")}
          >
            Được giao cho tôi
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === "delegated"}
            className={`tsk-hub-tab${activeView === "delegated" ? " is-active" : ""}`}
            onClick={() => switchView("delegated")}
          >
            Tôi đã giao / Điều phối
          </button>
        </div>

        <div className="app-toolbar">
          {demoMode && <MockBadge />}
          <Link
            to="/app/tasks/assign"
            state={activeView === "delegated" ? DELEGATED_BACK_STATE : assignedBackState}
            className="app-btn app-btn-primary app-btn-sm tsk-assign-cta"
          >
            <Send20Regular aria-hidden="true" />
            <span>Giao việc mới</span>
          </Link>
        </div>
      </div>

      {activeView === "assigned" ? (
        <AssignedToMePanel backState={assignedBackState} />
      ) : (
        <DelegatedByMePanel />
      )}
    </section>
  );
}

function AssignedToMePanel({ backState }: { backState: NavBackState }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const statusFilter = parseStatus(searchParams.get("status"));
  const overdueOnly = searchParams.get("overdue") === "1";
  const [searchText, setSearchText] = useState("");
  const [sortField, setSortField] = useState<SortField>("assigned_at");
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");

  function setFilters(status: "" | AssignmentStatus, overdue: boolean) {
    const next = new URLSearchParams(searchParams);
    if (status) next.set("status", status);
    else next.delete("status");
    if (overdue) next.set("overdue", "1");
    else next.delete("overdue");
    if (next.toString() !== searchParams.toString()) setSearchParams(next);
  }

  const load = useCallback(
    (cursor: string | null, signal: AbortSignal) =>
      listMyAssignments(
        {
          status: statusFilter || undefined,
          overdue: overdueOnly ? true : undefined,
          cursor,
          limit: PAGE_ITEMS,
        },
        signal,
      ),
    [statusFilter, overdueOnly],
  );
  const list = usePrefetchList<MyAssignmentItem>(load);
  const { items } = list;

  const handleSortClick = (field: SortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortOrder(field === "name" ? "asc" : "desc");
    }
  };

  const displayedItems = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    const matches = items.filter((item) => {
      if (statusFilter && item.assignment.status !== statusFilter) return false;
      if (overdueOnly && !item.assignment.overdue) return false;
      if (!query) return true;
      return (
        item.task.title.toLowerCase().includes(query) ||
        item.task.workspace_name.toLowerCase().includes(query) ||
        item.task.template_name.toLowerCase().includes(query)
      );
    });

    return [...matches].sort((a, b) => {
      let cmp: number;
      if (sortField === "name") {
        cmp = a.task.title.localeCompare(b.task.title, "vi");
      } else if (sortField === "due_at") {
        const aTime = a.task.due_at ? Date.parse(a.task.due_at) : Number.MAX_SAFE_INTEGER;
        const bTime = b.task.due_at ? Date.parse(b.task.due_at) : Number.MAX_SAFE_INTEGER;
        cmp = aTime - bTime;
      } else {
        cmp = Date.parse(a.task.created_at) - Date.parse(b.task.created_at);
      }
      return sortOrder === "asc" ? cmp : -cmp;
    });
  }, [items, searchText, sortField, sortOrder, overdueOnly, statusFilter]);

  const pageItems = displayedItems.slice(list.page.start, list.page.end);
  const hasRows = pageItems.length > 0;
  const pageIndex = Math.floor(list.page.start / PAGE_ITEMS);
  const pageCount = list.pageCount;

  return (
    <>
      <div className="tsk-controls">
        <div className="tsk-filter-row">
          <select
            className="app-input"
            aria-label="Lọc theo trạng thái"
            value={statusFilter}
            onChange={(e) => setFilters(parseStatus(e.target.value), overdueOnly)}
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <input
            type="search"
            className="app-input"
            aria-label="Tìm kiếm theo tên công việc"
            placeholder="Tìm theo tên công việc, workspace, mẫu…"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          {(searchText || statusFilter || overdueOnly) && (
            <button
              type="button"
              className="app-btn app-btn-ghost app-btn-sm"
              onClick={() => {
                setSearchText("");
                setFilters("", false);
              }}
            >
              Xóa lọc
            </button>
          )}
          <label className="tsk-overdue-toggle">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => setFilters(statusFilter, e.target.checked)}
            />
            <span>Chỉ quá hạn</span>
          </label>
        </div>

        <div className="tsk-sort-row" role="group" aria-label="Sắp xếp">
          <div className="tsk-sort-buttons">
            <button
              type="button"
              aria-pressed={sortField === "name"}
              className={
                sortField === "name"
                  ? "app-btn app-btn-secondary app-btn-sm"
                  : "app-btn app-btn-ghost app-btn-sm"
              }
              onClick={() => handleSortClick("name")}
            >
              Sắp xếp theo tên {sortField === "name" ? (sortOrder === "asc" ? "↑" : "↓") : ""}
            </button>
            <button
              type="button"
              aria-pressed={sortField === "due_at"}
              className={
                sortField === "due_at"
                  ? "app-btn app-btn-secondary app-btn-sm"
                  : "app-btn app-btn-ghost app-btn-sm"
              }
              onClick={() => handleSortClick("due_at")}
            >
              Sắp xếp theo hạn {sortField === "due_at" ? (sortOrder === "asc" ? "↑" : "↓") : ""}
            </button>
            <button
              type="button"
              aria-pressed={sortField === "assigned_at"}
              className={
                sortField === "assigned_at"
                  ? "app-btn app-btn-secondary app-btn-sm"
                  : "app-btn app-btn-ghost app-btn-sm"
              }
              onClick={() => handleSortClick("assigned_at")}
            >
              Sắp xếp theo ngày giao{" "}
              {sortField === "assigned_at" ? (sortOrder === "asc" ? "↑" : "↓") : ""}
            </button>
          </div>
          {hasRows && (
            <ListPager
              pageIndex={pageIndex}
              pageCount={pageCount}
              onPrevious={() => list.goTo(Math.max(0, pageIndex - 1))}
              onNext={() => list.goTo(pageIndex + 1)}
            />
          )}
        </div>
      </div>

      {list.error && (
        <p role="alert">
          {list.error instanceof Error ? list.error.message : "Không thể tải danh sách công việc."}
        </p>
      )}

      {list.loading && <SkeletonList rows={5} label="Đang tải danh sách công việc…" />}
      {list.settled && !list.error && displayedItems.length === 0 && (
        <p className="tsk-empty-card">Không có công việc nào phù hợp.</p>
      )}

      {hasRows && (
        <div className="tsk-table-wrap">
          <table className="app-table tsk-table">
            <thead>
              <tr>
                <th>Tên công việc</th>
                <th>Không gian</th>
                <th>Mẫu biểu</th>
                <th>Trạng thái</th>
                <th>Hạn nộp</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map(({ task, assignment }) => {
                const revisionHref = revisionSubmissionHref(assignment);
                const isCancelled =
                  assignment.status === "cancelled" || task.status === "cancelled";
                const isActionable =
                  !isCancelled && ACTIONABLE_ASSIGNMENT_STATUSES.has(assignment.status);
                return (
                  <tr key={assignment.id} className={isCancelled ? "tsk-row-muted" : undefined}>
                    <td>
                      <div className="tsk-title-cell">
                        <Link
                          to={`/app/tasks/${task.id}`}
                          state={backState}
                          className="app-row-title"
                        >
                          {task.title}
                        </Link>
                        {task.kind === "subtask" && (
                          <span className="tsk-kind-chip">Việc con</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <Link
                        to={`/app/workspaces/${task.workspace_id}`}
                        className="tsk-ws-link"
                      >
                        {task.workspace_name}
                      </Link>
                    </td>
                    <td>{task.template_name}</td>
                    <td>
                      <StatusIndicator
                        status={assignment.overdue ? "overdue" : assignment.status}
                        label={
                          assignment.overdue
                            ? "Quá hạn"
                            : ASSIGNMENT_STATUS_LABEL[assignment.status]
                        }
                      />
                    </td>
                    <td className={assignment.overdue ? "tsk-due-overdue" : "tsk-due-cell"}>
                      {task.due_at
                        ? new Date(task.due_at).toLocaleDateString("vi-VN")
                        : "Không giới hạn"}
                    </td>
                    <td>
                      <div className="tsk-row-actions">
                        {revisionHref && (
                          <Link to={revisionHref} state={submissionLinkState(backState)} className="app-btn app-btn-secondary app-btn-sm">
                            Xem yêu cầu sửa
                          </Link>
                        )}
                        {!isCancelled && assignment.draft_id !== null ? (
                          <>
                            <Link
                              to={`/app/drafts/${assignment.draft_id}`}
                              state={backState}
                              className={`app-btn ${isActionable ? "app-btn-primary" : "app-btn-secondary"} app-btn-sm`}
                            >
                              Mở bản nháp
                            </Link>
                            <Link
                              to={`/app/tasks/${task.id}`}
                              state={backState}
                              className="app-btn app-btn-ghost app-btn-sm"
                            >
                              Chi tiết
                            </Link>
                          </>
                        ) : (
                          <Link
                            to={`/app/tasks/${task.id}`}
                            state={backState}
                            className="app-btn app-btn-secondary app-btn-sm"
                          >
                            Chi tiết
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function DelegatedByMePanel() {
  const { user } = useAuth();
  const personaRevision = useDevPersonaRevision();
  const [tasks, setTasks] = useState<TaskCardItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"" | TaskStatus>("active");
  const [searchText, setSearchText] = useState("");
  const [onlyMine, setOnlyMine] = useState(true);

  const loadCoordinatedTasks = useCallback(async () => {
    setError(null);
    try {
      const wsPage = await listWorkspaces(null);
      const workspaces = wsPage.items;
      if (workspaces.length === 0) {
        setTasks([]);
        setLoading(false);
        return;
      }
      const pages = await Promise.all(
        workspaces.map((ws) =>
          listWorkspaceTasks(ws.id, { limit: 50 }).catch(() => ({
            items: [] as TaskCardItem[],
            next_cursor: null,
          })),
        ),
      );
      const merged = new Map<number, TaskCardItem>();
      for (const page of pages) {
        for (const item of page.items) {
          merged.set(item.id, item);
        }
      }
      const sorted = [...merged.values()].sort(
        (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
      );
      setTasks(sorted);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Không thể tải danh sách công việc đã giao.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadCoordinatedTasks(), 0);
    return () => window.clearTimeout(timer);
  }, [loadCoordinatedTasks, personaRevision]);

  const myDisplayName = user?.display_name?.trim() ?? "";

  const filteredTasks = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return tasks.filter((item) => {
      if (statusFilter && item.status !== statusFilter) return false;
      if (onlyMine && myDisplayName && item.assigner_display_name !== myDisplayName) {
        return false;
      }
      if (!query) return true;
      return (
        item.title.toLowerCase().includes(query) ||
        item.workspace_name.toLowerCase().includes(query) ||
        item.template_name.toLowerCase().includes(query)
      );
    });
  }, [tasks, statusFilter, onlyMine, myDisplayName, searchText]);

  return (
    <>
      <div className="tsk-controls">
        <div className="tsk-filter-row">
          <select
            className="app-input"
            aria-label="Lọc trạng thái công việc đã giao"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "" | TaskStatus)}
          >
            <option value="">Tất cả trạng thái Task</option>
            <option value="active">Đang hoạt động</option>
            <option value="cancelled">Đã hủy</option>
          </select>

          <input
            type="search"
            className="app-input"
            aria-label="Tìm kiếm công việc đã giao"
            placeholder="Tìm theo tên công việc, không gian, mẫu…"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />

          {myDisplayName && (
            <label className="tsk-overdue-toggle">
              <input
                type="checkbox"
                checked={onlyMine}
                onChange={(e) => setOnlyMine(e.target.checked)}
              />
              <span>Chỉ việc do tôi giao</span>
            </label>
          )}
        </div>
      </div>

      {error && (
        <p className="tsk-alert-notice" role="alert">
          {error}
        </p>
      )}

      {loading && tasks.length === 0 && (
        <SkeletonList rows={4} label="Đang tải danh sách công việc đã giao…" />
      )}

      {!error && filteredTasks.length === 0 && !loading && (
        <div className="tsk-empty-card">
          <p style={{ margin: "0 0 8px" }}>
            {onlyMine && tasks.length > 0
              ? "Chưa có công việc nào khớp bộ lọc 'Chỉ việc do tôi giao'."
              : "Chưa có công việc nào trong danh sách điều phối."}
          </p>
          <div className="app-toolbar">
            {onlyMine && tasks.length > 0 && (
              <button
                type="button"
                className="app-btn app-btn-secondary app-btn-sm"
                onClick={() => setOnlyMine(false)}
              >
                Xem tất cả công việc trong không gian của tôi ({tasks.length})
              </button>
            )}
            <Link
              to="/app/tasks/assign"
              state={DELEGATED_BACK_STATE}
              className="app-btn app-btn-primary app-btn-sm"
            >
              + Giao việc mới
            </Link>
          </div>
        </div>
      )}

      {!loading && filteredTasks.length > 0 && (
        <div className="tsk-table-wrap">
          <table className="app-table tsk-table">
            <thead>
              <tr>
                <th>Tên công việc</th>
                <th>Không gian</th>
                <th>Mẫu biểu</th>
                <th>Người giao</th>
                <th>Trạng thái</th>
                <th>Hạn nộp</th>
                <th>Điều phối</th>
              </tr>
            </thead>
            <tbody>
              {filteredTasks.map((task) => {
                const isMine =
                  Boolean(myDisplayName) && task.assigner_display_name === myDisplayName;
                return (
                  <tr
                    key={task.id}
                    className={task.status === "cancelled" ? "tsk-row-muted" : undefined}
                  >
                    <td>
                      <div className="tsk-title-cell">
                        <Link
                          to={`/app/tasks/${task.id}`}
                          state={DELEGATED_BACK_STATE}
                          className="app-row-title"
                        >
                          {task.title}
                        </Link>
                        {task.kind === "subtask" && (
                          <span className="tsk-kind-chip">Việc con</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <Link
                        to={`/app/workspaces/${task.workspace_id}?tab=tasks`}
                        className="tsk-ws-link"
                      >
                        {task.workspace_name}
                      </Link>
                    </td>
                    <td>{task.template_name}</td>
                    <td>
                      <span>{task.assigner_display_name ?? "—"}</span>
                      {isMine && <span className="tsk-you-chip">Bạn</span>}
                    </td>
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
                          to={`/app/tasks/${task.id}?tab=submissions`}
                          state={DELEGATED_BACK_STATE}
                          className="app-btn app-btn-primary app-btn-sm"
                        >
                          Bài nộp &amp; Duyệt
                        </Link>
                        <Link
                          to={`/app/tasks/${task.id}`}
                          state={DELEGATED_BACK_STATE}
                          className="app-btn app-btn-secondary app-btn-sm"
                        >
                          Tiến độ
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
