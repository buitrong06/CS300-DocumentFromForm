/**
 * Cursor-following list loader that keeps a fixed window of pages buffered.
 *
 * Lists built on this engine never scroll in place: each screen renders exactly
 * one page of `COLUMN_SIZE` columns holding `PAGE_SIZE` rows, and the pager is
 * the only way forward. To keep that page swap instant, the engine silently
 * prefetches `PREFETCH_PAGES_AHEAD` pages past the page being shown; a screen
 * only shows its loading state when that pipe runs dry.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Page } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";

/** Columns a page is laid out in. */
export const COLUMN_SIZE = 2;
/** Rows per column; a page therefore holds `PAGE_ITEMS` rows. */
export const PAGE_SIZE = 5;
/** Items mounted at once: two columns of `PAGE_SIZE`. */
export const PAGE_ITEMS = COLUMN_SIZE * PAGE_SIZE;
/** Pages kept buffered past the visible one. */
export const PREFETCH_PAGES_AHEAD = 2;
/** Safety stop for a backend that keeps handing out fresh cursors. */
const MAX_PAGES = 200;

export type LoadPage<T> = (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>;

interface Buffer<T> {
  /** Every item fetched so far, in feed order. */
  items: T[];
  /** True once the feed returned its last page. */
  exhausted: boolean;
  /** A page fetch is in flight. */
  loading: boolean;
  error: Error | null;
}

const EMPTY: Buffer<never> = { items: [], exhausted: false, loading: true, error: null };

/** Message for a prefetch failure, or `fallback` for a non-Error rejection. */
export function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export interface PrefetchList<T> {
  items: T[];
  /** `[start, end)` of the visible page inside `items`. */
  page: { start: number; end: number };
  /** Items for at least the visible page: false means "prefetch did not catch up". */
  pageReady: boolean;
  /** The first fetch has finished (or failed): an empty list is then really empty. */
  settled: boolean;
  /** `null` while the real total is still unknown. */
  pageCount: number | null;
  loading: boolean;
  error: Error | null;
  /** Move the window; the engine tops the prefetch buffer up behind it. */
  goTo: (pageIndex: number) => void;
  reload: () => void;
}

/**
 * Loads `load` page by page, following `next_cursor` until the visible page and
 * its prefetch window are covered. Requests are serialized (a cursor chain has
 * to be walked in order) and cancelled when the loader identity changes.
 */
export function usePrefetchList<T>(load: LoadPage<T>): PrefetchList<T> {
  const personaRevision = useDevPersonaRevision();
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<Buffer<T>>({ ...EMPTY });
  const [pageIndex, setPageIndex] = useState(0);

  // The async chain outlives renders, so everything it reads lives in refs and
  // always targets the page the reader is on right now.
  const pageIndexRef = useRef(0);
  const bufferRef = useRef<Buffer<T>>({ ...EMPTY });
  const cursorRef = useRef<string | null>(null);
  const runRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const fillingRef = useRef(false);
  const erroredRef = useRef(false);

  /** Fetches pages until the visible page plus the prefetch window is covered. */
  const fill = useCallback(() => {
    if (fillingRef.current || erroredRef.current) return;
    const current = bufferRef.current;
    if (current.exhausted) return;
    const wanted = () => (pageIndexRef.current + 1 + PREFETCH_PAGES_AHEAD) * PAGE_ITEMS;
    if (current.items.length >= wanted()) return;

    const controller = new AbortController();
    controllerRef.current = controller;
    fillingRef.current = true;
    const run = runRef.current;
    const live = () => !controller.signal.aborted && runRef.current === run;

    void (async () => {
      let items = current.items;
      let cursor = cursorRef.current;
      let exhausted = false;
      for (let pages = 0; pages < MAX_PAGES && !exhausted; pages += 1) {
        if (!live()) return;
        let fetched: Page<T>;
        try {
          fetched = await load(cursor, controller.signal);
        } catch (error: unknown) {
          if (!live()) return;
          const hidden = error instanceof ApiError && [401, 403, 404].includes(error.status);
          erroredRef.current = true;
          const failure = error instanceof Error ? error : new Error("Không thể tải danh sách.");
          const next = { items: hidden ? [] : items, exhausted: false, loading: false, error: failure };
          bufferRef.current = next;
          setState(next);
          return;
        }
        if (!live()) return;
        items = items.concat(fetched.items);
        const next: string | null = fetched.next_cursor ?? null;
        exhausted = next === null || next === "" || next === cursor;
        cursor = exhausted ? null : next;
        cursorRef.current = cursor;
        // Publish per page: the visible page never waits on the prefetch tail.
        const published = { items, exhausted, loading: !exhausted, error: null };
        bufferRef.current = published;
        setState(published);
        // The reader may have paged forward while this request was in flight.
        if (items.length >= wanted()) break;
      }
      if (!live()) return;
      const done = { items, exhausted, loading: false, error: null };
      bufferRef.current = done;
      setState(done);
    })().finally(() => {
      if (runRef.current === run) {
        fillingRef.current = false;
        controllerRef.current = null;
      }
    });
  }, [load]);

  // A new loader (workspace or filter) restarts the feed from page one. The
  // buffer is reset while rendering (React's "adjust state when a prop changes"
  // pattern), so the effect below only starts the fetch.
  const [feedKey, setFeedKey] = useState({ load, revision, personaRevision });
  const loadChanged = feedKey.load !== load;
  const restarting =
    loadChanged || feedKey.revision !== revision || feedKey.personaRevision !== personaRevision;
  const previousLoadRef = useRef(load);
  if (restarting) {
    setFeedKey({ load, revision, personaRevision });
    if (loadChanged) {
      setState({ ...EMPTY });
      setPageIndex(0);
    }
  }

  useEffect(() => {
    const loaderChanged = previousLoadRef.current !== load;
    previousLoadRef.current = load;
    runRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    fillingRef.current = false;
    erroredRef.current = false;
    cursorRef.current = null;
    if (loaderChanged) {
      pageIndexRef.current = 0;
      bufferRef.current = { ...EMPTY };
    } else {
      // Keep the currently painted rows, but restart the cursor chain.
      bufferRef.current = { items: [], exhausted: false, loading: true, error: null };
    }
    fill();
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
      fillingRef.current = false;
    };
  }, [fill, load, revision, personaRevision]);

  const goTo = useCallback((next: number) => {
    if (next < 0) return;
    pageIndexRef.current = next;
    setPageIndex(next);
    // Keep the prefetch window ahead of the page the reader just moved to.
    fill();
  }, [fill]);

  const { items: loaded, exhausted, loading: fetching, error } = state;
  // The previous feed's rows must not flash for one render after a filter change.
  const items = useMemo(
    () => (loadChanged && restarting ? [] : loaded),
    [loadChanged, restarting, loaded],
  );
  const start = pageIndex * PAGE_ITEMS;
  const end = start + PAGE_ITEMS;
  const pageReady = items.length >= end;
  const settled = !restarting && !fetching && (items.length > 0 || exhausted || error !== null);
  // Showing progress is only meaningful while the visible page is incomplete.
  const loading = fetching && !pageReady;

  return useMemo(
    () => ({
      items,
      page: { start, end },
      pageReady,
      settled,
      pageCount: exhausted ? Math.max(1, Math.ceil(items.length / PAGE_ITEMS)) : null,
      loading,
      error,
      goTo,
      reload: () => setRevision((previous) => previous + 1),
    }),
    [items, start, end, pageReady, settled, exhausted, loading, error, goTo],
  );
}

/** Splits one page of the window into its equal-width columns (column-wise). */
export function columnsOf<T>(items: T[], page: { start: number; end: number }): T[][] {
  const columns: T[][] = [];
  for (let index = 0; index < COLUMN_SIZE; index += 1) {
    columns.push(items.slice(
      page.start + index * PAGE_SIZE,
      page.start + (index + 1) * PAGE_SIZE,
    ));
  }
  return columns;
}
