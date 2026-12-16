import type { ReactNode } from "react";

export interface ListPagerProps {
  pageIndex: number;
  /** `null` while the feed is still prefetching and the total is unknown. */
  pageCount: number | null;
  onPrevious: () => void;
  onNext: () => void;
}

/**
 * Prev / `n/N` / next control for a fixed page window. There is no "load more"
 * button on these lists: pages are prefetched, this only moves the window.
 */
export function ListPager({ pageIndex, pageCount, onPrevious, onNext }: ListPagerProps) {
  const atLast = pageCount !== null && pageIndex >= pageCount - 1;
  return (
    <div className="fapp-pager" role="group" aria-label="Chuyển trang danh sách">
      <button
        type="button"
        className="fapp-btn fapp-btn-ghost fapp-btn-sm"
        disabled={pageIndex === 0}
        onClick={onPrevious}
      >
        Trang trước
      </button>
      <span className="fapp-pager-label" aria-live="polite">
        {/* "…" until the end of the feed is known, then the real count. */}
        {pageIndex + 1}/{pageCount ?? "…"}
      </span>
      <button
        type="button"
        className="fapp-btn fapp-btn-ghost fapp-btn-sm"
        disabled={atLast}
        onClick={onNext}
      >
        Trang sau
      </button>
    </div>
  );
}

export interface TwoColumnListProps<T> {
  /** One item per row, already split into `COLUMN_SIZE` columns. */
  columns: T[][];
  /**
   * Renders one row, including its own `<li>`: rows keep the shared
   * `fapp-row-item` / card markup and stay list items inside their column.
   */
  renderItem: (item: T) => ReactNode;
}

/**
 * Fixed two-column page window with equal-width columns. It is a plain grid:
 * no `max-height` and no `overflow`, so it can never become a scrolling list.
 */
export function TwoColumnList<T>({ columns, renderItem }: TwoColumnListProps<T>) {
  return (
    <div className="fapp-two-column-list">
      {columns.map((column, index) => (
        <ul
          key={index}
          className="fapp-column"
          // Each column is independently a list; the grid keeps them aligned.
          aria-label={`Cột ${index + 1}`}
        >
          {column.map((item) => renderItem(item))}
        </ul>
      ))}
    </div>
  );
}

/** Page-level status line: only shown when the prefetch did not catch up. */
export function ListLoading({ label }: { label: string }) {
  return <p role="status">{label}</p>;
}
