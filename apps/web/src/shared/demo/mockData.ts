/** Data helpers for the Group B demo screens (Owner: TV2; delete with the mocks). */
import { useEffect, useState } from "react";

import { apiJson } from "../api/http";
import { demoPath } from "../../figma-app/demoMode";

export interface MockEnvelope {
  mock_data: boolean;
  mock_label: string;
}

export const MOCK_LABEL = "MOCK_DATA";

/** Fetch `<path>/mock` while demo mode is on, `<path>` otherwise. */
export async function loadMock<T>(path: string, signal?: AbortSignal): Promise<T> {
  return apiJson<T>(demoPath(path), signal ? { signal } : undefined);
}

export interface MockDataState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
}

export function useMockData<T>(path: string): MockDataState<T> {
  const [state, setState] = useState<MockDataState<T>>({
    data: null,
    loading: true,
    error: null,
  });

  useEffect(() => {
    let active = true;
    loadMock<T>(path)
      .then((data) => {
        if (active) setState({ data, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setState({
          data: null,
          loading: false,
          error: error instanceof Error ? error.message : "Không tải được dữ liệu minh hoạ.",
        });
      });
    return () => {
      active = false;
    };
  }, [path]);

  return state;
}

/**
 * Demo list that pages like the real endpoint.
 *
 * `path` is fetched, then each `next_cursor` is followed until the feed ends
 * (`maxPages` guards against a looping cursor). Everything is flattened into one
 * list so local filtering and counts see the whole demo set.
 */
export function useMockPages<T>(path: string, maxPages = 20): MockDataState<T> {
  const [state, setState] = useState<MockDataState<T>>({
    data: null,
    loading: true,
    error: null,
  });

  useEffect(() => {
    const request = new AbortController();
    let active = true;
    loadAllPages<T>(path, maxPages, request.signal)
      .then((data) => {
        if (active) setState({ data, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (!active || request.signal.aborted) return;
        setState({
          data: null,
          loading: false,
          error: error instanceof Error ? error.message : "Không tải được dữ liệu minh hoạ.",
        });
      });
    return () => {
      active = false;
      request.abort();
    };
  }, [path, maxPages]);

  return state;
}

/** Merges every page of a demo list: only the first page's envelope survives. */
export async function loadAllPages<T>(path: string, maxPages = 20, signal?: AbortSignal): Promise<T> {
  const first = await loadMock<T & { items?: unknown; next_cursor?: unknown }>(path, signal);
  const merged = Array.isArray(first.items) ? [...first.items] : [];
  let cursor = nextCursorOf(first);
  for (let page = 0; cursor && page < maxPages; page += 1) {
    if (signal?.aborted) break;
    const another: { items?: unknown; next_cursor?: unknown } =
      await loadMock(demoPathWithCursor(path, cursor), signal);
    if (Array.isArray(another.items)) merged.push(...another.items);
    cursor = nextCursorOf(another);
  }
  return { ...first, items: merged, next_cursor: null } as T;
}

function nextCursorOf(page: { next_cursor?: unknown }): string | null {
  return typeof page.next_cursor === "string" && page.next_cursor !== "" ? page.next_cursor : null;
}

function demoPathWithCursor(path: string, cursor: string): string {
  const [base, query] = path.split("?", 2);
  const params = new URLSearchParams(query ?? "");
  params.set("cursor", cursor);
  return `${base}?${params.toString()}`;
}
