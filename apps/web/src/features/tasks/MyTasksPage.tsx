import { useCallback, useMemo, useState } from "react";

import { useDemoMode } from "../../figma-app/demoMode";
import type { AssignmentStatus } from "../../shared/api/contracts";
import { MockBadge } from "../../shared/demo/MockBadge";
import { listMyAssignments } from "./api";
import { TaskCard } from "./TaskCard";
import type { MyAssignmentItem } from "./types";
import { usePrefetchList, PAGE_ITEMS } from "./prefetchList";
import { ListPager, ListLoading, TwoColumnList } from "./twoColumnList";
import "./taskScreens.css";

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

/** Owner: TV2 (UC-B02 GET /api/me/assignments). */
export function MyTasksPage() {
  const demoMode = useDemoMode();

  const [statusFilter, setStatusFilter] = useState<"" | AssignmentStatus>("");
  const [overdueOnly, setOverdueOnly] = useState(false);

  // Client-side string-matching filter & sort controls per plan
  const [searchText, setSearchText] = useState("");
  const [sortField, setSortField] = useState<SortField>("assigned_at");
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");

  // A new loader identity (status/overdue) restarts the prefetch feed.
  const load = useCallback(
    (cursor: string | null, signal: AbortSignal) =>
      listMyAssignments({
        status: statusFilter || undefined,
        overdue: overdueOnly ? true : undefined,
        cursor,
        limit: PAGE_ITEMS,
      }, signal),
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

  // Search and sort apply to everything prefetched so far; the feed is walked
  // ahead of the reader, so the visible page stays ordered.
  const displayedItems = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    const matches = items.filter((item) => {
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
  }, [items, searchText, sortField, sortOrder, overdueOnly]);

  // Current page slice rendered in row-major two-column CSS grid (2..10 items).
  const pageItems = displayedItems.slice(list.page.start, list.page.end);
  const columns = useMemo<MyAssignmentItem[][]>(
    () => (pageItems.length > 0 ? [pageItems, []] : [[], []]),
    [pageItems],
  );
  const hasRows = pageItems.length > 0;
  const pageIndex = Math.floor(list.page.start / PAGE_ITEMS);
  const pageCount = list.pageCount;

  return (
    <section className="tsk-page" aria-label="Việc của tôi">
      {demoMode && (
        <div className="fapp-toolbar">
          <MockBadge />
        </div>
      )}

      <div className="tsk-controls">
        <div className="tsk-filter-row">
          <select
            className="fapp-input"
            aria-label="Lọc theo trạng thái"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "" | AssignmentStatus)}
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <input
            type="search"
            className="fapp-input"
            aria-label="Tìm kiếm theo tên công việc"
            placeholder="Tìm theo tên công việc, workspace, mẫu…"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          {searchText && (
            <button
              type="button"
              className="fapp-btn fapp-btn-ghost fapp-btn-sm"
              onClick={() => setSearchText("")}
            >
              Xóa lọc
            </button>
          )}
          <label className="tsk-overdue-toggle">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => setOverdueOnly(e.target.checked)}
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
                  ? "fapp-btn fapp-btn-secondary fapp-btn-sm"
                  : "fapp-btn fapp-btn-ghost fapp-btn-sm"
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
                  ? "fapp-btn fapp-btn-secondary fapp-btn-sm"
                  : "fapp-btn fapp-btn-ghost fapp-btn-sm"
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
                  ? "fapp-btn fapp-btn-secondary fapp-btn-sm"
                  : "fapp-btn fapp-btn-ghost fapp-btn-sm"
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

      {list.loading && <ListLoading label="Đang tải danh sách công việc…" />}
      {list.settled && !list.error && displayedItems.length === 0 && (
        <p className="tsk-empty-card">Không có công việc nào phù hợp.</p>
      )}

      {hasRows && (
        <TwoColumnList
          columns={columns}
          renderItem={({ task, assignment }: MyAssignmentItem) => (
            <TaskCard key={assignment.id} task={task} assignment={assignment} />
          )}
        />
      )}
    </section>
  );
}
