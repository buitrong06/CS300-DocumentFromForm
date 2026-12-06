import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { useDemoMode } from "../../figma-app/demoMode";
import type { AssignmentStatus } from "../../shared/api/contracts";
import { MockBadge } from "../../shared/demo/MockBadge";
import { listMyAssignments } from "./api";
import type { MyAssignmentItem } from "./types";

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
  const [items, setItems] = useState<MyAssignmentItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<"" | AssignmentStatus>("");
  const [overdueOnly, setOverdueOnly] = useState(false);

  // Client-side string-matching filter & sort controls per plan
  const [searchText, setSearchText] = useState("");
  const [sortField, setSortField] = useState<SortField>("assigned_at");
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");

  const fetchAssignments = useCallback(
    async (cursor?: string | null) => {
      const isLoadMore = Boolean(cursor);
      if (isLoadMore) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const page = await listMyAssignments({
          status: statusFilter || undefined,
          overdue: overdueOnly ? true : undefined,
          cursor: cursor ?? undefined,
        });
        setItems((prev) => (isLoadMore ? [...prev, ...page.items] : page.items));
        setNextCursor(page.next_cursor);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Không thể tải danh sách công việc.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [statusFilter, overdueOnly],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void fetchAssignments(null), 0);
    return () => window.clearTimeout(timer);
  }, [fetchAssignments]);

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
    const filtered = query
      ? items.filter(
          (item) =>
            item.task.title.toLowerCase().includes(query) ||
            item.task.workspace_name.toLowerCase().includes(query) ||
            item.task.template_name.toLowerCase().includes(query),
        )
      : [...items];

    filtered.sort((a, b) => {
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
    return filtered;
  }, [items, searchText, sortField, sortOrder]);

  return (
    <section aria-label="Việc của tôi">
      <div className="fapp-toolbar">
        <h2>Việc của tôi</h2>
        {demoMode && <MockBadge />}
      </div>

      <div className="fapp-toolbar">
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

        <label>
          <input
            type="checkbox"
            checked={overdueOnly}
            onChange={(e) => setOverdueOnly(e.target.checked)}
          />{" "}
          Chỉ quá hạn
        </label>

        <input
          type="search"
          className="fapp-input"
          aria-label="Tìm kiếm theo tên công việc"
          placeholder="Tìm theo tên công việc, workspace, mẫu…"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
        />
        {searchText && (
          <button type="button" className="fapp-btn fapp-btn-ghost fapp-btn-sm" onClick={() => setSearchText("")}>
            Xóa lọc
          </button>
        )}
      </div>

      <div className="fapp-toolbar" role="group" aria-label="Sắp xếp">
        <button type="button" className="fapp-btn fapp-btn-ghost fapp-btn-sm" onClick={() => handleSortClick("name")}>
          Sắp xếp theo tên {sortField === "name" ? (sortOrder === "asc" ? "↑" : "↓") : ""}
        </button>
        <button type="button" className="fapp-btn fapp-btn-ghost fapp-btn-sm" onClick={() => handleSortClick("due_at")}>
          Sắp xếp theo hạn {sortField === "due_at" ? (sortOrder === "asc" ? "↑" : "↓") : ""}
        </button>
        <button type="button" className="fapp-btn fapp-btn-ghost fapp-btn-sm" onClick={() => handleSortClick("assigned_at")}>
          Sắp xếp theo ngày giao {sortField === "assigned_at" ? (sortOrder === "asc" ? "↑" : "↓") : ""}
        </button>
      </div>

      {error && <p role="alert">{error}</p>}

      {loading ? (
        <p>Đang tải danh sách công việc…</p>
      ) : displayedItems.length === 0 ? (
        <p>Không có công việc nào phù hợp.</p>
      ) : (
        <ul className="fapp-row-list">
          {displayedItems.map(({ task, assignment }) => (
            <li key={assignment.id} className="fapp-row-item">
              <div className="fapp-toolbar">
                <div>
                  <Link to={`/app/tasks/${task.id}`}>
                    <strong>{task.title}</strong>
                  </Link>
                  <div>
                    <small>
                      {task.workspace_name} · {task.template_name} · Trạng thái: {assignment.status}
                      {assignment.overdue ? " · Quá hạn" : ""}
                    </small>
                  </div>
                  {task.due_at && (
                    <div>
                      <small>Hạn: {new Date(task.due_at).toLocaleString("vi-VN")}</small>
                    </div>
                  )}
                </div>
                <div className="fapp-toolbar">
                  <Link to={`/app/tasks/${task.id}`}>Chi tiết</Link>
                  {assignment.draft_id !== null && (
                    <Link to={`/app/drafts/${assignment.draft_id}`}>Điền biểu mẫu</Link>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {nextCursor && (
        <button
          type="button"
          disabled={loadingMore}
          onClick={() => void fetchAssignments(nextCursor)}
          className="fapp-btn fapp-btn-secondary"
        >
          {loadingMore ? "Đang tải thêm…" : "Tải thêm"}
        </button>
      )}
    </section>
  );
}
