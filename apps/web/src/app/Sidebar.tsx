import { ChevronLeft16Regular, ChevronRight16Regular } from "@fluentui/react-icons";
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../features/auth/useAuth";
import { listMyAssignments } from "../features/tasks/api";
import type { AssignmentStatus } from "../shared/api/contracts";
import { apiJson, getDevPersonaUid, setDevPersonaUid } from "../shared/api/http";
import { useDevPersonaRevision } from "../shared/api/useDevPersonaRevision";
import { setDemoMode, setDevEnabled, useDemoMode } from "./demoMode";
import { readNavBackState, SIDEBAR_NAV_GROUPS, SIDEBAR_NAV_ITEMS } from "./navigation";

const COLLAPSE_STORAGE_KEY = "docfill:sidebar-collapsed";
const PENDING_TASK_STATUSES = new Set<AssignmentStatus>(["assigned", "in_progress", "revision_needed"]);

interface DevPersonaOption {
  id: number;
  firebase_uid: string;
  email: string;
  display_name: string;
}

function readCollapsedState(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function Sidebar() {
  const { pathname, state } = useLocation();
  const navState = readNavBackState(state);
  const { mode } = useAuth();
  const personaRevision = useDevPersonaRevision();
  const demoMode = useDemoMode();
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsedState);
  const [taskCount, setTaskCount] = useState<number>(0);
  const [personas, setPersonas] = useState<DevPersonaOption[]>([]);
  const [selectedUid, setSelectedUid] = useState<string>(
    () => getDevPersonaUid() ?? "dev-user-001",
  );

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    listMyAssignments({ limit: 50 }, controller.signal)
      .then((res) => {
        if (!active) return;
        const pending = res.items.filter((item) =>
          PENDING_TASK_STATUSES.has(item.assignment.status),
        ).length;
        setTaskCount(pending);
      })
      .catch(() => {
        // Ignore when offline or unmocked in unit tests.
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [pathname, personaRevision]);

  useEffect(() => {
    if (mode !== "dev") {
      return undefined;
    }
    let active = true;
    apiJson<DevPersonaOption[]>("/api/auth/dev-personas")
      .then((items) => {
        if (!active) return;
        setDevEnabled(true);
        setPersonas(items);
        if (!getDevPersonaUid() && items.length > 0) {
          setSelectedUid(items[0].firebase_uid);
        }
      })
      .catch(() => {
        // Hidden when the backend is not a development instance or is unreachable.
        if (active) setDevEnabled(false);
      });
    return () => {
      active = false;
    };
  }, [mode]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(COLLAPSE_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  };

  const handlePersonaChange = (nextUid: string) => {
    setSelectedUid(nextUid);
    setDevPersonaUid(nextUid);
  };

  const isActive = (prefixes: string[], id: string) => {
    if (navState?.navSection) {
      return navState.navSection === id;
    }
    if (id === "overview" && (pathname === "/app" || pathname === "/app/")) return true;
    return prefixes.some((p) => pathname.startsWith(p));
  };

  const countFor = (id: string): number => {
    if (id === "tasks") return taskCount;
    return 0;
  };

  return (
    <aside className={`app-sidebar${collapsed ? " is-collapsed" : ""}`}>
      <div className="app-sidebar-top">
        {!collapsed && (
          <div className="app-brand">
            <div className="app-brand-name">DocFill</div>
            <div className="app-brand-sub">Không gian tài liệu</div>
          </div>
        )}
        <button
          type="button"
          className="app-sidebar-toggle"
          onClick={toggleCollapsed}
          aria-label={collapsed ? "Mở rộng thanh điều hướng" : "Thu gọn thanh điều hướng"}
          title={collapsed ? "Mở rộng thanh điều hướng" : "Thu gọn thanh điều hướng"}
        >
          {collapsed ? <ChevronRight16Regular /> : <ChevronLeft16Regular />}
        </button>
      </div>

      <nav className="app-nav-section" aria-label="Điều hướng chính">
        {SIDEBAR_NAV_GROUPS.map((group, groupIndex) => (
          <div key={group.id} className="app-nav-group">
            {collapsed && groupIndex > 0 && <div className="app-nav-divider" aria-hidden="true" />}
            {!collapsed && <div className="app-nav-group-label">{group.label}</div>}
            {SIDEBAR_NAV_ITEMS.filter((item) => item.group === group.id).map(
              ({ id, label, icon: Icon, path, matchPrefixes }) => {
                const count = countFor(id);
                return (
                  <Link
                    key={id}
                    to={path}
                    className={`app-nav-item${isActive(matchPrefixes, id) ? " active" : ""}`}
                    aria-current={isActive(matchPrefixes, id) ? "page" : undefined}
                    title={collapsed ? label : undefined}
                  >
                    <span className="app-nav-icon" aria-hidden="true">
                      <Icon fontSize={20} />
                    </span>
                    {!collapsed && <span className="app-nav-label">{label}</span>}
                    {!collapsed && count > 0 && <span className="app-nav-count">{count}</span>}
                  </Link>
                );
              },
            )}
          </div>
        ))}
      </nav>

      {!collapsed && mode === "dev" && personas.length > 0 && (
        <div className="app-workspace" style={{ marginBottom: 8 }}>
          <label
            htmlFor="dev-persona-select"
            className="app-workspace-note"
            style={{ display: "block", marginBottom: 4 }}
          >
            Dev user
          </label>
          <select
            id="dev-persona-select"
            value={selectedUid}
            onChange={(e) => handlePersonaChange(e.target.value)}
            style={{ width: "100%", fontSize: 13, padding: "4px 6px" }}
          >
            {personas.map((persona) => (
              <option key={persona.firebase_uid} value={persona.firebase_uid}>
                {persona.display_name} ({persona.firebase_uid})
              </option>
            ))}
          </select>

          <label className="app-switch" htmlFor="dev-demo-mode" style={{ marginTop: 8 }}>
            <input
              id="dev-demo-mode"
              type="checkbox"
              checked={demoMode}
              onChange={(e) => setDemoMode(e.target.checked)}
            />
            <span>
              Dữ liệu minh hoạ <span className="app-demo-badge">MOCK_DATA</span>
            </span>
          </label>
        </div>
      )}
    </aside>
  );
}
