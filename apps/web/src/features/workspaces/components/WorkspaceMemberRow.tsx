import type { ReactNode } from "react";

import type { WorkspaceRole } from "../../../shared/api/contracts";
import { MemberAvatar } from "./MemberAvatar";
import { assignPermissionLabel, hasAssignPermission, memberStatus, roleChip, roleLabel } from "./labels";

export interface WorkspaceMemberRowView {
  userId: number | string;
  displayName: string;
  role: WorkspaceRole;
  canAssign: boolean;
  isActive: boolean;
}

export interface WorkspaceMemberRowProps {
  member: WorkspaceMemberRowView;
  /** Optional action slot (invite/remove controls); omitted on the read-only overview. */
  actions?: ReactNode;
}

/**
 * One member row: avatar initial, display name, role, assign permission and
 * active/locked status. Shared by the overview summary and the members tab.
 */
export function WorkspaceMemberRow({ member, actions }: WorkspaceMemberRowProps) {
  const status = memberStatus(member.isActive);
  return (
    <li className="fapp-row-item">
      <div className="fapp-row-main">
        <MemberAvatar name={member.displayName} />
        <div>
          <div className="fapp-row-title">{member.displayName}</div>
          <div className="fapp-row-sub">{roleLabel(member.role)}</div>
          <div className="fapp-row-sub">
            {assignPermissionLabel(member.role, hasAssignPermission(member.role, member.canAssign))}
          </div>
        </div>
      </div>
      <div className="fapp-toolbar">
        <span className={roleChip(member.role)}>{roleLabel(member.role)}</span>
        <span className={status.chip}>{status.label}</span>
        {actions}
      </div>
    </li>
  );
}
