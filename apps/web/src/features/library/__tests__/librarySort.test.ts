// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_SORT,
  readAccess,
  recordAccess,
  sortLibraryEntries,
  type SortableEntry,
} from "../librarySort";

function entry(id: number, title: string, createdAt: string): SortableEntry & { id: number } {
  return { id, title, createdAt, updatedAt: createdAt };
}

const entries = [
  entry(1, "Báo cáo", "2026-12-01T10:00:00Z"),
  entry(2, "Kế hoạch", "2026-12-03T10:00:00Z"),
  entry(3, "Đơn xin nghỉ", "2026-12-02T10:00:00Z"),
];

describe("librarySort", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("sorts alphabetically in both directions", () => {
    const asc = sortLibraryEntries(entries, { key: "title", direction: "asc" }, "draft");
    const desc = sortLibraryEntries(entries, { key: "title", direction: "desc" }, "draft");
    expect(asc.map((item) => item.title)).toEqual(
      [...entries].map((e) => e.title).sort((a, b) => a.localeCompare(b, "vi", { sensitivity: "base" })),
    );
    expect(desc.map((item) => item.title)).toEqual([...asc].reverse().map((e) => e.title));
  });

  it("sorts by creation day in both directions", () => {
    const asc = sortLibraryEntries(entries, { key: "created", direction: "asc" }, "draft");
    expect(asc.map((item) => item.id)).toEqual([1, 3, 2]);
    const desc = sortLibraryEntries(entries, { key: "created", direction: "desc" }, "draft");
    expect(desc.map((item) => item.id)).toEqual([2, 3, 1]);
  });

  it("sorts by last accessed, with never-opened entries last", () => {
    recordAccess("draft", 1, 1000);
    recordAccess("draft", 3, 3000);
    // entry 2 was never opened
    const desc = sortLibraryEntries(entries, DEFAULT_SORT, "draft");
    expect(desc.map((item) => item.id)).toEqual([3, 1, 2]);
    const asc = sortLibraryEntries(entries, { key: "accessed", direction: "asc" }, "draft");
    expect(asc.map((item) => item.id)).toEqual([1, 3, 2]);
  });

  it("keeps last-accessed values scoped per kind", () => {
    recordAccess("template", 1, 5000);
    expect(readAccess("template", 1)).toBe(5000);
    expect(readAccess("draft", 1)).toBeNull();
    expect(readAccess("template", 999)).toBeNull();
  });
});
