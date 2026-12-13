import { useMemo, useState, type FormEvent, type ReactNode } from "react";

import type { WorkspaceRole } from "../../../shared/api/contracts";
import { roleLabel } from "../components/labels";
import { WorkspaceRow, type WorkspaceRowView } from "../components/WorkspaceRow";
import { ListPager } from "../../tasks/twoColumnList";

export interface WorkspacesListViewProps {
  /** Rows to render; the demo badge, if any, rides along in `trailing`. */
  items: WorkspaceRowView[];
  loading: boolean;
  /** Human-readable load failure; render it inside the list card. */
  error: string | null;
  loadingMore: boolean;
  hasMore: boolean;
  onRetry: () => void;
  onLoadMore: () => void;
  /** Shown above the form while demo data is on (mock note). */
  notice?: ReactNode;
  create: {
    value: string;
    onChange: (value: string) => void;
    onSubmit: () => void;
    pending: boolean;
    error: string | null;
  };
}

/** Rows per page: the list keeps a fixed height and never scrolls in place. */
export const PAGE_SIZE = 5;

/** Role filter choices on the workspace selection screen. */
const ROLE_FILTERS: ReadonlyArray<{ value: "" | WorkspaceRole; label: string }> = [
  { value: "", label: "Tất cả vai trò" },
  { value: "admin", label: roleLabel("admin") },
  { value: "member", label: roleLabel("member") },
];

/** Case-insensitive, whitespace-trimmed match on the Workspace name. */
function matchesFilter(name: string, filter: string): boolean {
  const needle = filter.trim().toLocaleLowerCase("vi");
  return needle === "" || name.toLocaleLowerCase("vi").includes(needle);
}

/**
 * `/app/workspaces` body shared by the real and demo data sources: the page
 * header comes from FigmaApp, this renders the create card, the searchable
 * workspace card and the workspace rows.
 */
export function WorkspacesListView({
  items,
  loading,
  error,
  loadingMore,
  hasMore,
  onRetry,
  onLoadMore,
  notice,
  create,
}: WorkspacesListViewProps) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.onSubmit();
  };

  const [filter, setFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState<"" | WorkspaceRole>("");
  const visible = useMemo(
    () => items.filter(
      (workspace) => matchesFilter(workspace.name, filter)
        && (roleFilter === "" || workspace.role === roleFilter),
    ),
    [items, filter, roleFilter],
  );

  // The list is a rigid page window: it never scrolls, showing PAGE_SIZE rows at
  // most, and the pager steps through the rest.
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const [pageIndex, setPageIndex] = useState(0);
  const searching = filter.trim() !== "" || roleFilter !== "";

  // A new search text or role starts on the first page. Reset during render
  // (React's "adjust state when a prop changes" pattern) instead of in an effect.
  const resetKey = `${filter}\u0000${roleFilter}`;
  const [pageResetKey, setPageResetKey] = useState(resetKey);
  if (pageResetKey !== resetKey) {
    setPageResetKey(resetKey);
    setPageIndex(0);
  }

  // Stay in range when rows disappear (last row on a page removed, etc.).
  const current = Math.min(pageIndex, pageCount - 1);
  const pageRows = visible.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const updateIndex = (step: number) => {
    setPageIndex((previous) => Math.min(Math.max(previous + step, 0), pageCount - 1));
  };

  return (
    <section aria-label="Quản lí không gian làm việc" className="fapp-page-body ws-page">
      {notice}

      <div className="fapp-card">
        <div className="fapp-section-title" style={{ marginBottom: 10 }}>
          Tạo không gian làm việc mới
        </div>
        <form className="fapp-inline-form" aria-label="Tạo không gian làm việc" onSubmit={submit}>
          <label className="fapp-field-group">
            <input
              className="fapp-input"
              required
              maxLength={255}
              aria-label="Tên không gian làm việc mới"
              placeholder="Tên không gian mới. Ví dụ: Phòng hành chính"
              value={create.value}
              disabled={create.pending}
              onChange={(event) => create.onChange(event.target.value)}
            />
          </label>
          <button
            type="submit"
            className="fapp-btn fapp-btn-primary"
            disabled={create.pending || !create.value.trim()}
          >
            {create.pending ? "Đang tạo…" : "Tạo"}
          </button>
        </form>
        {create.error && <p role="alert">{create.error}</p>}
      </div>

      <div className="fapp-card">
        <div className="fapp-list-header">
          <div className="fapp-section-title">Các không gian đang có</div>
        </div>
        <div className="fapp-toolbar" style={{ marginTop: 12, flexWrap: "wrap" }}>
          <input
            className="fapp-input"
            type="search"
            maxLength={255}
            aria-label="Tìm không gian làm việc"
            placeholder="Tìm không gian"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            style={{ flex: "10 1 220px" }}
          />
          <select
            className="fapp-input"
            aria-label="Lọc theo vai trò của bạn"
            value={roleFilter}
            onChange={(event) => setRoleFilter(event.target.value as "" | WorkspaceRole)}
            style={{ flex: "2 1 170px" }}
          >
            {ROLE_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.value === "" ? option.label : `Vai trò: ${option.label}`}
              </option>
            ))}
          </select>
        </div>

        {loading && <p role="status">Đang tải không gian làm việc…</p>}
        {Boolean(error) && (
          <div role="alert">
            <p>{error}</p>
            <button type="button" className="fapp-btn fapp-btn-secondary" onClick={onRetry}>
              Tải lại
            </button>
          </div>
        )}
        {!loading && !error && items.length === 0 && (
          <p>Bạn chưa tham gia không gian làm việc nào.</p>
        )}

        {pageRows.length > 0 && (
          <div className="fapp-list-header" style={{ marginTop: 12 }}>
            <ListPager
              pageIndex={current}
              pageCount={pageCount}
              onPrevious={() => updateIndex(-1)}
              onNext={() => updateIndex(1)}
            />
          </div>
        )}

        {pageRows.length > 0 && (
          <>
            <div className="fapp-double-column-header">
              <div>Tên</div>
              <div>Vai trò của bạn</div>
            </div>
            <ul className="fapp-row-list">
              {pageRows.map((workspace) => (
                <WorkspaceRow key={workspace.id} workspace={workspace} />
              ))}
            </ul>
          </>
        )}
        {!loading && !error && items.length > 0 && visible.length === 0 && searching && (
          <p>
            {filter.trim()
              ? `Không có không gian nào khớp “${filter.trim()}”.`
              : "Bạn không có không gian nào với vai trò này."}
          </p>
        )}

        {/* Rows are paged above; this only pulls more pages into the search window. */}
        {hasMore && searching && (
          <div className="fapp-toolbar" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="fapp-btn fapp-btn-secondary fapp-btn-sm"
              disabled={loadingMore}
              onClick={onLoadMore}
            >
              {loadingMore ? "Đang tải thêm…" : "Tải thêm để tìm"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
