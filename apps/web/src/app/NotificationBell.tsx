import { Alert20Regular } from "@fluentui/react-icons";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { listNotifications } from "../features/apply-inbox/api";
import { eventLabel } from "../features/apply-inbox/eventLabels";
import { useAuth } from "../features/auth/useAuth";
import type { NotificationView } from "../shared/api/contracts";
import { SkeletonList } from "../shared/ui";
import type { NavBackState, SidebarNavItem } from "./navigation";

const PREVIEW_LIMIT = 8;

function lastSeenStorageKey(userId: number | undefined): string {
  return `docfill:last-seen-notif:${userId ?? "anon"}`;
}

function readLastSeenId(userId: number | undefined): number {
  try {
    const raw = window.localStorage.getItem(lastSeenStorageKey(userId));
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeLastSeenId(userId: number | undefined, lastSeenId: number): void {
  try {
    window.localStorage.setItem(lastSeenStorageKey(userId), String(lastSeenId));
  } catch {
    // Ignore storage errors; the badge still clears for this session.
  }
}

function navSectionForPath(pathname: string): SidebarNavItem["id"] | undefined {
  if (pathname.startsWith("/app/tasks")) return "tasks";
  if (pathname.startsWith("/app/workspaces")) return "workspaces";
  if (pathname.startsWith("/app/forms") || pathname.startsWith("/app/drafts/")) return "forms";
  if (pathname.startsWith("/app/presets")) return "presets";
  if (pathname.startsWith("/app/overview") || pathname === "/app" || pathname === "/app/") {
    return "overview";
  }
  return undefined;
}

export function NotificationBell({ currentTitle }: { currentTitle: string }) {
  const { user } = useAuth();
  const { pathname, search } = useLocation();
  const inInbox = /^\/app\/inbox\/?$/.test(pathname);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastSeenId, setLastSeenId] = useState(() => readLastSeenId(user?.id));
  const [reloadToken, setReloadToken] = useState(0);
  const openRef = useRef(false);

  function markSeen(nextItems: NotificationView[]) {
    const currentSeen = readLastSeenId(user?.id);
    const maxId = nextItems.reduce((max, item) => Math.max(max, item.id), currentSeen);
    writeLastSeenId(user?.id, maxId);
    setLastSeenId(maxId);
  }

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      void listNotifications({ limit: 20 })
        .then((page) => {
          if (!active) return;
          setItems(page.items);
          if (openRef.current) markSeen(page.items);
        })
        .catch((cause: unknown) => {
          if (!active) return;
          setError(cause instanceof Error ? cause.message : "Không thể tải thông báo.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // markSeen closes over user id; reload when the route or refresh token changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, reloadToken, user?.id]);

  useEffect(() => {
    openRef.current = open;
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const newCount = items.filter((item) => item.id > lastSeenId).length;
  const previewItems = items.slice(0, PREVIEW_LIMIT);
  const backState: NavBackState = {
    backTo: `${pathname}${search}`,
    backLabel: currentTitle,
    navSection: navSectionForPath(pathname),
  };

  function toggleOpen() {
    setOpen((current) => {
      const next = !current;
      if (next) markSeen(items);
      return next;
    });
  }

  return (
    <div className="app-notif">
      <button
        type="button"
        className="app-notif-bell"
        aria-label="Thông báo"
        aria-current={inInbox ? "page" : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggleOpen}
      >
        <Alert20Regular aria-hidden="true" />
        {newCount > 0 && <span className="app-notif-badge">{newCount}</span>}
      </button>

      {open && (
        <>
          <div
            className="app-profile-backdrop"
            aria-hidden="true"
            onMouseDown={(event) => {
              event.preventDefault();
              setOpen(false);
            }}
          />
          <div
            className="app-notif-popover"
            role="dialog"
            aria-label="Thông báo"
            style={{ width: "min(400px, calc(100vw - 32px))" }}
          >
            <header className="app-notif-header">
              <h2>Thông báo</h2>
              <button
                type="button"
                className="app-btn app-btn-secondary app-btn-sm"
                onClick={() => setReloadToken((token) => token + 1)}
              >
                Làm mới
              </button>
            </header>

            {loading && items.length === 0 && (
              <SkeletonList rows={3} label="Đang tải thông báo…" />
            )}
            {error && (
              <p className="app-muted" role="alert">
                {error}
              </p>
            )}
            {!error && previewItems.length === 0 && !loading && (
              <p className="app-muted">Chưa có thông báo mới.</p>
            )}
            {previewItems.length > 0 && (
              <ul className="app-notif-list">
                {previewItems.map((item) => (
                  <li key={item.id}>
                    <Link
                      className="app-notif-item"
                      to={item.href}
                      state={backState}
                      onClick={() => setOpen(false)}
                    >
                      <span className="app-notif-chip">{eventLabel(item.event_type)}</span>
                      <span className="app-notif-title">{item.title}</span>
                      <time dateTime={item.occurred_at}>
                        {new Date(item.occurred_at).toLocaleString("vi-VN")}
                      </time>
                    </Link>
                  </li>
                ))}
              </ul>
            )}

            <footer className="app-notif-footer">
              <Link to="/app/inbox" aria-current={inInbox ? "page" : undefined} onClick={() => setOpen(false)}>
                Xem tất cả lịch sử thông báo →
              </Link>
            </footer>
          </div>
        </>
      )}
    </div>
  );
}
