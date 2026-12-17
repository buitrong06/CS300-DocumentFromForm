import { ArrowDownRegular, ArrowUpRegular } from "@fluentui/react-icons";

import type { LibrarySortDirection, LibrarySortKey, LibrarySortState } from "./librarySort";

const SORT_OPTIONS: { key: LibrarySortKey; label: string; title: string }[] = [
  { key: "accessed", label: "Truy cập gần nhất", title: "Sắp xếp theo lần truy cập gần nhất" },
  { key: "title", label: "Tên", title: "Sắp xếp theo tên (A–Z)" },
  { key: "created", label: "Ngày tạo", title: "Sắp xếp theo ngày tạo" },
];

interface SortControlsProps {
  /** Names the list these controls belong to, e.g. "Bản nháp cá nhân". */
  listLabel: string;
  value: LibrarySortState;
  onChange: (next: LibrarySortState) => void;
}

/**
 * Sort buttons for one Library list: pick the field, then the direction.
 * Clicking the active field flips the direction; the arrow button flips it directly.
 */
export function SortControls({ listLabel, value, onChange }: SortControlsProps) {
  const directionLabel =
    value.direction === "asc" ? "Tăng dần" : "Giảm dần";

  function choose(key: LibrarySortKey) {
    if (key === value.key) {
      onChange({ key, direction: flip(value.direction) });
    } else {
      onChange({ key, direction: "asc" });
    }
  }

  function flip(direction: LibrarySortDirection): LibrarySortDirection {
    return direction === "asc" ? "desc" : "asc";
  }

  return (
    <div className="lib-sort" role="group" aria-label={`Sắp xếp ${listLabel}`}>
      <span className="lib-sort-caption">Sắp xếp</span>
      {SORT_OPTIONS.map((option) => {
        const active = option.key === value.key;
        return (
          <button
            key={option.key}
            type="button"
            className={`lib-sort-button${active ? " is-active" : ""}`}
            aria-pressed={active}
            title={option.title}
            onClick={() => choose(option.key)}
          >
            {option.label}
          </button>
        );
      })}
      <button
        type="button"
        className="lib-sort-button lib-sort-direction"
        aria-label={`Đổi chiều sắp xếp ${listLabel} (hiện ${directionLabel})`}
        title={`Chiều: ${directionLabel}. Bấm để đổi.`}
        onClick={() => onChange({ ...value, direction: flip(value.direction) })}
      >
        {value.direction === "asc" ? (
          <ArrowUpRegular aria-hidden="true" />
        ) : (
          <ArrowDownRegular aria-hidden="true" />
        )}
        {directionLabel}
      </button>
    </div>
  );
}
