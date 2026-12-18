/**
 * Shared ordering for the Library lists (personal documents and Forms).
 *
 * "Last accessed" is tracked client-side: the Library records the moment an entry
 * is opened, because the API only knows creation/modification times.
 */

export type LibrarySortKey = "accessed" | "title" | "created";
export type LibrarySortDirection = "asc" | "desc";

export interface LibrarySortState {
  key: LibrarySortKey;
  direction: LibrarySortDirection;
}

export interface SortableEntry {
  id: number;
  title: string;
  /** Creation date (Template or Draft creation timestamp, ISO string). */
  createdAt: string;
  /** Last modification timestamp used for display; never the sort key here. */
  updatedAt: string;
}

export const DEFAULT_SORT: LibrarySortState = { key: "accessed", direction: "desc" };

const ACCESS_KEY_PREFIX = "docfill.library.lastAccessed.";

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Remember when a Template / Draft was last opened (epoch millis, per item). */
export function recordAccess(kind: "template" | "draft", id: number, at: number = Date.now()): void {
  try {
    storage()?.setItem(`${ACCESS_KEY_PREFIX}${kind}.${id}`, String(at));
  } catch {
    // Ignore storage failures (private mode, quota).
  }
}

export function readAccess(kind: "template" | "draft", id: number): number | null {
  try {
    const raw = storage()?.getItem(`${ACCESS_KEY_PREFIX}${kind}.${id}`);
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Sort entries by the chosen key. Ties fall back to creation day, then title, so
 * the order stays stable between renders. Entries never opened sort last under
 * "last accessed" (their opening time is unknown, not zero).
 */
export function sortLibraryEntries<T extends SortableEntry>(
  entries: T[],
  sort: LibrarySortState,
  kind: "template" | "draft",
): T[] {
  const direction = sort.direction === "asc" ? 1 : -1;
  const compare = (a: T, b: T): number => {
    if (sort.key === "title") {
      const order = a.title.localeCompare(b.title, "vi", { sensitivity: "base" });
      return order !== 0 ? order * direction : 0;
    }
    if (sort.key === "created") {
      const order = timeOf(a.createdAt) - timeOf(b.createdAt);
      return order !== 0 ? order * direction : 0;
    }
    const accessA = readAccess(kind, a.id);
    const accessB = readAccess(kind, b.id);
    if (accessA === null && accessB === null) return 0;
    if (accessA === null) return 1; // never opened goes after opened entries
    if (accessB === null) return -1;
    return (accessA - accessB) * direction;
  };
  return [...entries].sort((a, b) => {
    const primary = compare(a, b);
    if (primary !== 0) return primary;
    const created = timeOf(a.createdAt) - timeOf(b.createdAt);
    if (created !== 0) return created;
    return a.title.localeCompare(b.title, "vi", { sensitivity: "base" });
  });
}

function timeOf(value: string): number {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}
