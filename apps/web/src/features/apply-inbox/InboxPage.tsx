import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import type { NotificationView } from "../../shared/api/contracts";
import { useDemoMode } from "../../figma-app/demoMode";
import { InboxPageMock } from "./InboxPage.mock";
import { listNotifications } from "./api";
import { eventLabel } from "./eventLabels";

const PAGE_SIZE = 25;

function errorText(cause: unknown): string {
  return cause instanceof Error && cause.message ? cause.message : "Không thể tải thông báo.";
}

/** Owner: TV5 (GET /api/me/notifications in-app Inbox feed). No read/unread state in the MVP. */
export function InboxPage() {
  if (useDemoMode()) return <InboxPageMock />;

  return <InboxPageReal />;
}

function InboxPageReal() {
  const [items, setItems] = useState<NotificationView[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadFirstPage = useCallback(async () => {
    setError(null);
    try {
      const page = await listNotifications({ limit: PAGE_SIZE });
      setItems(page.items);
      setNextCursor(page.next_cursor);
    } catch (cause) {
      setError(errorText(cause));
      setItems((current) => current ?? []);
    }
  }, []);

  useEffect(() => {
    // Load once on mount; state updates happen after the awaited request.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadFirstPage();
  }, [loadFirstPage]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await listNotifications({ cursor: nextCursor, limit: PAGE_SIZE });
      setItems((current) => [...(current ?? []), ...page.items]);
      setNextCursor(page.next_cursor);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section className="ai-inbox" aria-label="Thông báo">
      <header className="ai-inbox-header">
        <h2>Thông báo gần đây</h2>
        <button type="button" className="fapp-btn fapp-btn-secondary fapp-btn-sm" onClick={() => void loadFirstPage()}>
          Làm mới
        </button>
      </header>

      {error && (
        <p className="tsk-alert-notice" role="alert">
          {error}
        </p>
      )}
      {items === null && !error && <p className="fapp-section-help">Đang tải thông báo…</p>}
      {items?.length === 0 && !error && (
        <p className="fapp-section-help">Chưa có thông báo nào dành cho bạn.</p>
      )}

      {items && items.length > 0 && (
        <ul className="ai-inbox-list">
          {items.map((item) => (
            <li key={item.id}>
              <Link className="ai-inbox-item" to={item.href}>
                <span className="ai-inbox-badge">{eventLabel(item.event_type)}</span>
                <span className="ai-inbox-title">{item.title}</span>
                <time className="ai-inbox-time" dateTime={item.occurred_at}>
                  {new Date(item.occurred_at).toLocaleString("vi-VN")}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {nextCursor && (
        <button
          type="button"
          className="fapp-btn fapp-btn-secondary fapp-btn-sm"
          disabled={loadingMore}
          onClick={() => void loadMore()}
        >
          {loadingMore ? "Đang tải…" : "Tải thêm"}
        </button>
      )}
    </section>
  );
}
