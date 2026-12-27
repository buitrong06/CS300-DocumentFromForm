import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { initialOf } from "../components/initialOf";
import { memberCountText, roleChip, roleLabel } from "../components/labels";
import { WORKSPACE_TABS, workspaceTabHref, type Workspace, type WorkspaceTab } from "./types";

export interface WorkspaceDetailViewProps {
  workspace: Workspace;
  activeTab: WorkspaceTab;
  memberCount: number | null;
  /** Demo note shown under the header. */
  notice?: ReactNode;
  children: ReactNode;
}

/**
 * `/app/workspaces/:id` shell: back link, the TeamScreen-style workspace header
 * (name, member-count chip, role chip, invite action) and the Overview / Tasks /
 * Members tabs. The active panel arrives as `children`.
 */
export function WorkspaceDetailView({
  workspace, activeTab, memberCount, notice, children,
}: WorkspaceDetailViewProps) {
  const canInvite = workspace.capabilities.can_manage_members && activeTab !== "members";
  const canAssign = workspace.capabilities.can_assign;
  const inviteFirst = canInvite && (!canAssign || (memberCount !== null && memberCount <= 1));
  const assignFirst = canAssign && !inviteFirst && activeTab !== "members";
  return (
    <section aria-label="Không gian làm việc" className="ws-page">
      <nav className="app-breadcrumb-bar" aria-label="Đường dẫn điều hướng">
        <Link to="/app/workspaces" className="app-back">← Không gian làm việc</Link>
        <span className="app-breadcrumb-trail">
          <Link to="/app/workspaces">Không gian làm việc</Link>
          <span aria-hidden="true">›</span>
          <strong>{workspace.name}</strong>
        </span>
      </nav>

      <div className="app-card" style={{ marginBottom: 16 }}>
        <div className="app-toolbar-between">
          <div className="app-row-main">
            <div className="app-avatar" aria-hidden="true">{initialOf(workspace.name)}</div>
            <div>
              <div className="app-section-title" style={{ margin: 0 }}>{workspace.name}</div>
            </div>
            {memberCount !== null && (
              <span className="app-chip app-chip-gray">{memberCountText(memberCount)}</span>
            )}
            <span className={roleChip(workspace.role)}>{roleLabel(workspace.role)}</span>
          </div>
          <div className="app-toolbar">
            {workspace.capabilities.can_assign && (
              <Link
                to={`/app/workspaces/${workspace.id}/tasks/new`}
                state={{
                  backTo: workspaceTabHref(workspace.id, activeTab),
                  backLabel: workspace.name,
                  navSection: "workspaces",
                }}
                className={`app-btn ${assignFirst ? "app-btn-primary" : "app-btn-secondary"}`}
              >
                + Giao việc mới
              </Link>
            )}
            {canInvite && (
              <Link
                to={workspaceTabHref(workspace.id, "members")}
                className={`app-btn ${inviteFirst ? "app-btn-primary" : "app-btn-secondary"}`}
              >
                + Mời thành viên
              </Link>
            )}
          </div>
        </div>
        {notice}
      </div>

      <div className="app-toolbar" role="tablist" aria-label="Mục không gian làm việc">
        {WORKSPACE_TABS.map((tab) => (
          <Link
            key={tab.id}
            id={`workspace-${tab.id}-tab`}
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls="workspace-tab-panel"
            to={workspaceTabHref(workspace.id, tab.id)}
            className={`app-btn app-btn-sm ${activeTab === tab.id ? "app-btn-primary" : "app-btn-secondary"}`}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      <div
        id="workspace-tab-panel"
        role="tabpanel"
        aria-labelledby={`workspace-${activeTab}-tab`}
        style={{ marginTop: 14 }}
      >
        {children}
      </div>
    </section>
  );
}
