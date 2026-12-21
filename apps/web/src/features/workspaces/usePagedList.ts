import { useEffect, useRef, useState } from "react";

import type { Page } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";

type LoadPage<T> = (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>;

interface ListState<T> {
  load: LoadPage<T>;
  revision: number;
  personaRevision: number;
  page: Page<T> | null;
  error: unknown;
  loadingMore: boolean;
}

export function usePagedList<T>(load: LoadPage<T>) {
  const personaRevision = useDevPersonaRevision();
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<ListState<T> | null>(null);
  const requestMore = useRef<AbortController | null>(null);
  const sameFeed = state?.load === load;
  const current =
    sameFeed && state.revision === revision && state.personaRevision === personaRevision
      ? state
      : null;

  useEffect(() => {
    const request = new AbortController();
    void load(null, request.signal).then(
      (page) => {
        if (!request.signal.aborted) {
          setState({
            load,
            revision,
            personaRevision,
            page,
            error: null,
            loadingMore: false,
          });
        }
      },
      (error: unknown) => {
        if (!request.signal.aborted) {
          setState((previous) => ({
            load,
            revision,
            personaRevision,
            page: previous?.load === load ? previous.page : null,
            error,
            loadingMore: false,
          }));
        }
      },
    );
    return () => {
      request.abort();
      requestMore.current?.abort();
      requestMore.current = null;
    };
  }, [load, revision, personaRevision]);

  async function loadMore() {
    const page = current?.page ?? (sameFeed ? state?.page : null);
    if (!page?.next_cursor || requestMore.current) return;
    const request = new AbortController();
    requestMore.current = request;
    setState({
      load,
      revision,
      personaRevision,
      page,
      error: null,
      loadingMore: true,
    });
    try {
      const next = await load(page.next_cursor, request.signal);
      if (!request.signal.aborted) {
        setState({
          load,
          revision,
          personaRevision,
          page: { ...next, items: [...page.items, ...next.items] },
          error: null,
          loadingMore: false,
        });
      }
    } catch (error) {
      if (!request.signal.aborted) {
        const hidden = error instanceof ApiError && [401, 403, 404].includes(error.status);
        setState({
          load,
          revision,
          personaRevision,
          page: hidden ? null : page,
          error,
          loadingMore: false,
        });
      }
    } finally {
      if (requestMore.current === request) requestMore.current = null;
    }
  }

  const shownPage = current?.page ?? (sameFeed ? (state?.page ?? null) : null);

  return {
    page: shownPage,
    error: current?.error ?? (sameFeed && current === null ? undefined : current?.error),
    loading: shownPage === null && current === null,
    loadingMore: current?.loadingMore ?? false,
    loadMore,
    reload: () => setRevision((previous) => previous + 1),
  };
}
