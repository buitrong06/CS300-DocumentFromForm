import { useEffect, useRef, useState } from "react";

import type { Page } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";

type LoadPage<T> = (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>;

interface ListState<T> {
  load: LoadPage<T>;
  revision: number;
  page: Page<T> | null;
  error: unknown;
  loadingMore: boolean;
}

export function usePagedList<T>(load: LoadPage<T>) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<ListState<T> | null>(null);
  const requestMore = useRef<AbortController | null>(null);
  const current = state?.load === load && state.revision === revision ? state : null;

  useEffect(() => {
    const request = new AbortController();
    void load(null, request.signal).then(
      (page) => {
        if (!request.signal.aborted) {
          setState({ load, revision, page, error: null, loadingMore: false });
        }
      },
      (error: unknown) => {
        if (!request.signal.aborted) {
          setState({ load, revision, page: null, error, loadingMore: false });
        }
      },
    );
    return () => {
      request.abort();
      requestMore.current?.abort();
      requestMore.current = null;
    };
  }, [load, revision]);

  async function loadMore() {
    const page = current?.page;
    if (!page?.next_cursor || requestMore.current) return;
    const request = new AbortController();
    requestMore.current = request;
    setState({ load, revision, page, error: null, loadingMore: true });
    try {
      const next = await load(page.next_cursor, request.signal);
      if (!request.signal.aborted) {
        setState({
          load, revision, page: { ...next, items: [...page.items, ...next.items] },
          error: null, loadingMore: false,
        });
      }
    } catch (error) {
      if (!request.signal.aborted) {
        const hidden = error instanceof ApiError && [401, 403, 404].includes(error.status);
        setState({ load, revision, page: hidden ? null : page, error, loadingMore: false });
      }
    } finally {
      if (requestMore.current === request) requestMore.current = null;
    }
  }

  return {
    page: current?.page ?? null,
    error: current?.error,
    loading: current === null,
    loadingMore: current?.loadingMore ?? false,
    loadMore,
    reload: () => setRevision((previous) => previous + 1),
  };
}
