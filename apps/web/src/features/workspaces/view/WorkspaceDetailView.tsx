import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { initialOf } from "../components/initialOf";
import { memberCountText, roleChip, roleLabel } from "../components/labels";
import { WORKSPACE_TABS, workspaceTabHref, type Workspace, type WorkspaceTab } from "./types";

export interface WorkspaceDetailViewProps {
  workspace: Workspace;
  activeTab: WorkspaceTab;
  memberCount: number | null;
  /** Rendered at the right of the header when the viewer may manage members. */
  inviteAction?: ReactNode;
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
  workspace, activeTab, memberCount, inviteAction, notice, children,
}: WorkspaceDetailViewProps) {
  return (
    <section aria-label="Không gian làm việc" className="ws-page">
      <Link to="/app/workspaces" className="fapp-back">← Không gian làm việc</Link>

      <div className="fapp-card" style={{ marginBottom: 16 }}>
        <div className="fapp-toolbar-between">
          <div className="fapp-row-main">
            <div className="fapp-avatar" aria-hidden="true">{initialOf(workspace.name)}</div>
            <div>
              <div className="fapp-section-title" style={{ margin: 0 }}>{workspace.name}</div>
              <div className="fapp-row-sub">
                {workspace.capabilities.can_manage_members
                  ? "Bạn có thể quản lý thành viên của không gian này."
                  : "Bạn là thành viên của không gian này."}
              </div>
            </div>
            {memberCount !== null && (
              <span className="fapp-chip fapp-chip-gray">{memberCountText(memberCount)}</span>
            )}
            <span className={roleChip(workspace.role)}>{roleLabel(workspace.role)}</span>
          </div>
          {inviteAction}
        </div>
        {notice}
      </div>

      <div className="fapp-toolbar" role="tablist" aria-label="Mục không gian làm việc">
        {WORKSPACE_TABS.map((tab) => (
          <Link
            key={tab.id}
            id={`workspace-${tab.id}-tab`}
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls="workspace-tab-panel"
            to={workspaceTabHref(workspace.id, tab.id)}
            className={`fapp-btn fapp-btn-sm ${activeTab === tab.id ? "fapp-btn-primary" : "fapp-btn-secondary"}`}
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
