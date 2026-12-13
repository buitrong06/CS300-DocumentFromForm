import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import type { WorkspaceRole } from "../../../shared/api/contracts";
import { MemberAvatar } from "./MemberAvatar";
import { roleChip, roleLabel } from "./labels";

export interface WorkspaceRowView {
  id: number | string;
  name: string;
  role: WorkspaceRole;
  /** Secondary line under the name, e.g. "5 thành viên" or "Tạo ngày 06/12/2026". */
  sub: string;
  /** Extra chip rendered after the role chip (demo badge, etc.). */
  trailing?: ReactNode;
}

/**
 * One Workspace in the Workspaces list. The whole row links to the detail page,
 * so the real and demo list pages render exactly this markup.
 */
export function WorkspaceRow({ workspace }: { workspace: WorkspaceRowView }) {
  const to = `/app/workspaces/${workspace.id}`;
  // Same two columns as the `.fapp-double-column-header` above the list.
  return (
    <li className="fapp-row-item fapp-row-grid">
      <div className="fapp-row-main">
        <MemberAvatar name={workspace.name} />
        <div>
          <Link to={to} className="fapp-row-title">{workspace.name}</Link>
          {workspace.sub && <div className="fapp-row-sub">{workspace.sub}</div>}
        </div>
      </div>
      <div className="fapp-toolbar" style={{ justifyContent: "flex-end" }}>
        {workspace.trailing}
        <span className={roleChip(workspace.role)}>{roleLabel(workspace.role)}</span>
      </div>
    </li>
  );
}
