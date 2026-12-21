import { ArrowRight16Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import type { NavBackState } from "../../app/navigation";
import type { NotificationView } from "../../shared/api/contracts";
import { useDemoMode } from "../../app/demoMode";
import { InboxPageMock } from "./InboxPage.mock";
import { SkeletonList } from "../../shared/ui";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { listNotifications } from "./api";
import { eventLabel } from "./eventLabels";

const PAGE_SIZE = 25;

const INBOX_BACK_STATE: NavBackState = {
  backTo: "/app/inbox",
  backLabel: "Thông báo",
  navSection: "inbox",
};

function errorText(cause: unknown): string {
  return cause instanceof Error && cause.message ? cause.message : "Không thể tải thông báo.";
}

/** Owner: TV5 (GET /api/me/notifications in-app Inbox feed). No read/unread state in the MVP. */
export function InboxPage() {
  if (useDemoMode()) return <InboxPageMock />;

  return <InboxPageReal />;
}

function InboxPageReal() {
  const personaRevision = useDevPersonaRevision();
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
  }, [loadFirstPage, personaRevision]);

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
    <section className="ai-inbox app-card app-stack" aria-label="Thông báo">
      <header className="ai-inbox-header">
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>Thông báo gần đây</h2>
          <p className="app-muted" style={{ marginTop: 2 }}>
            Bấm vào từng mục để mở trực tiếp công việc hoặc bài nộp liên quan
          </p>
        </div>
        <button
          type="button"
          className="app-btn app-btn-secondary app-btn-sm"
          onClick={() => void loadFirstPage()}
        >
          Làm mới
        </button>
      </header>

      {error && (
        <p className="tsk-alert-notice" role="alert">
          {error}
        </p>
      )}
      {items === null && !error && <SkeletonList rows={5} label="Đang tải thông báo…" />}
      {items?.length === 0 && !error && (
        <p className="app-muted">Chưa có thông báo nào dành cho bạn.</p>
      )}

      {items && items.length > 0 && (
        <ul className="ai-inbox-list">
          {items.map((item) => (
            <li key={item.id}>
              <Link className="ai-inbox-item" to={item.href} state={INBOX_BACK_STATE}>
                <span className="ai-inbox-badge">{eventLabel(item.event_type)}</span>
                <span className="ai-inbox-title">{item.title}</span>
                <time className="ai-inbox-time" dateTime={item.occurred_at}>
                  {new Date(item.occurred_at).toLocaleString("vi-VN")}
                </time>
                <ArrowRight16Regular aria-hidden="true" style={{ color: "var(--text-muted)" }} />
              </Link>
            </li>
          ))}
        </ul>
      )}

      {nextCursor && (
        <button
          type="button"
          className="app-btn app-btn-secondary app-btn-sm"
          disabled={loadingMore}
          onClick={() => void loadMore()}
        >
          {loadingMore ? "Đang tải…" : "Tải thêm"}
        </button>
      )}
    </section>
  );
}
