import { describe, expect, it } from "vitest";

import type { Page } from "../../../shared/api/contracts";
import {
  COLUMN_SIZE,
  columnsOf,
  PAGE_ITEMS,
  PAGE_SIZE,
  PREFETCH_PAGES_AHEAD,
} from "../prefetchList";

describe("two-column page window constants", () => {
  it("lays out two columns of five rows per page", () => {
    expect(COLUMN_SIZE).toBe(2);
    expect(PAGE_SIZE).toBe(5);
    expect(PAGE_ITEMS).toBe(10);
    expect(PREFETCH_PAGES_AHEAD).toBe(2);
  });
});

describe("columnsOf", () => {
  const items = Array.from({ length: 30 }, (_, index) => index + 1);

  it("fills each column top-to-bottom (column-wise order)", () => {
    const [left, right] = columnsOf(items, { start: 0, end: 10 });

    // Page 1 holds items 1–5 down the left column and 6–10 down the right.
    expect(left).toEqual([1, 2, 3, 4, 5]);
    expect(right).toEqual([6, 7, 8, 9, 10]);
  });

  it("moves the window in whole pages", () => {
    const [left, right] = columnsOf(items, { start: 10, end: 20 });

    expect(left).toEqual([11, 12, 13, 14, 15]);
    expect(right).toEqual([16, 17, 18, 19, 20]);
  });

  it("leaves the tail column short instead of padding it", () => {
    const [left, right] = columnsOf(items.slice(0, 12), { start: 10, end: 20 });

    expect(left).toEqual([11, 12]);
    expect(right).toEqual([]);
  });

  it("never returns more than five rows per column", () => {
    for (const column of columnsOf(items, { start: 0, end: 10 })) {
      expect(column.length).toBeLessThanOrEqual(PAGE_SIZE);
    }
  });
});

/** A page source that hands out `total` items in pages of `size`. */
function paged(total: number, size: number) {
  const calls: Array<string | null> = [];
  const load = async (cursor: string | null): Promise<Page<number>> => {
    calls.push(cursor);
    const offset = cursor === null ? 0 : Number(cursor);
    const items = Array.from(
      { length: Math.max(0, Math.min(size, total - offset)) },
      (_, index) => offset + index + 1,
    );
    const nextOffset = offset + items.length;
    return { items, next_cursor: nextOffset < total ? String(nextOffset) : null };
  };
  return { load, calls };
}

describe("load page contract", () => {
  it("walks cursors in order and stops at the feed end", async () => {
    const { load, calls } = paged(10, 10);
    const first = await load(null);
    expect(first.items).toHaveLength(10);

    const { load: small } = paged(25, 10);
    const one = await small(null);
    const two = await small(one.next_cursor);
    const three = await small(two.next_cursor);
    expect([one.items.length, two.items.length, three.items.length]).toEqual([10, 10, 5]);
    expect(three.next_cursor).toBeNull();
    expect(calls).toEqual([null]);
  });
});
