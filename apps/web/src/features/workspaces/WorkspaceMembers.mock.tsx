import { useState } from "react";

import type { EntityId, WorkspaceRole } from "../../shared/api/contracts";
import { MockBadge, MockError, MockLoading, MockNote } from "../../shared/demo/MockBadge";
import { useMockPages } from "../../shared/demo/mockData";
import { MemberAvatar } from "./components/MemberAvatar";
import {
  assignPermissionLabel, hasAssignPermission, memberStatus, roleLabel, toRole,
} from "./components/labels";

export interface MockMemberRow {
  user_id: number;
  display_name: string;
  role: string;
  can_assign: boolean;
  is_active: boolean;
}

export interface MockMembers {
  mock_data: boolean;
  mock_label: string;
  items: MockMemberRow[];
  next_cursor?: string | null;
}

const INVITE_CANDIDATES: MockMemberRow[] = [
  { user_id: 501, display_name: "Nguyễn Minh Anh", role: "member", can_assign: false, is_active: true },
  { user_id: 502, display_name: "Trần Thu Hà", role: "member", can_assign: false, is_active: true },
];

/**
 * "Thành viên" tab of the demo Workspace detail.
 *
 * Same fapp-* rows as `WorkspaceMembersPanel`; only the mock-only role select,
 * assign switch and invite picker are demo specific.
 */
export function WorkspaceMembersMock({ workspaceId }: { workspaceId: EntityId }) {
  const { data, loading, error } = useMockPages<MockMembers>(`/api/workspaces/${workspaceId}/members`);
  const [localRows, setLocalRows] = useState<MockMemberRow[] | null>(null);
  const [inviteId, setInviteId] = useState("");
  const [note, setNote] = useState<string | null>(null);

  const rows = localRows ?? data?.items ?? [];

  function toggleCanAssign(userId: number): void {
    setLocalRows(rows.map((row) =>
      row.user_id === userId ? { ...row, can_assign: !row.can_assign } : row,
    ));
  }

  function changeRole(userId: number, role: WorkspaceRole): void {
    setLocalRows(rows.map((row) => (row.user_id === userId ? { ...row, role } : row)));
  }

  function invite(): void {
    const candidate = INVITE_CANDIDATES.find((item) => String(item.user_id) === inviteId);
    if (!candidate) {
      setNote("Chọn một người để mời vào workspace.");
      return;
    }
    if (rows.some((row) => row.user_id === candidate.user_id)) {
      setNote("Người này đã là thành viên.");
      return;
    }
    setLocalRows([...rows, candidate]);
    setInviteId("");
    setNote(null);
  }

  return (
    <section aria-label="Thành viên workspace">
      <div className="fapp-card">
        <div className="fapp-toolbar-between" style={{ marginBottom: 16 }}>
          <div>
            <div className="fapp-section-title">Thành viên</div>
            <p className="fapp-section-help">
              {rows.length} thành viên · vai trò và quyền giao việc chỉ đổi trên màn hình minh hoạ.
            </p>
          </div>
          <MockBadge label={data?.mock_label} />
        </div>
        <MockNote>Workspace #{workspaceId} · dữ liệu minh hoạ.</MockNote>

        {loading && <MockLoading />}
        {error && <MockError message={error} />}
        {note && <p role="alert">{note}</p>}
        {!loading && !error && rows.length === 0 && <p>Chưa có thành viên.</p>}

        {rows.length > 0 && (
          <ul className="fapp-row-list">
            {rows.map((row) => {
              const role = toRole(row.role);
              const status = memberStatus(row.is_active);
              return (
                <li key={row.user_id} className="fapp-row-item">
                  <div className="fapp-row-main">
                    <MemberAvatar name={row.display_name} />
                    <div>
                      <div className="fapp-row-title">{row.display_name}</div>
                      <div className="fapp-row-sub">
                        {assignPermissionLabel(role, hasAssignPermission(role, row.can_assign))}
                      </div>
                    </div>
                  </div>
                  <div className="fapp-toolbar">
                    <select
                      className="fapp-input"
                      style={{ width: "auto" }}
                      aria-label={`Vai trò của ${row.display_name}`}
                      value={role}
                      onChange={(event) => changeRole(row.user_id, toRole(event.target.value))}
                    >
                      <option value="member">{roleLabel("member")}</option>
                      <option value="admin">{roleLabel("admin")}</option>
                    </select>
                    <label className="fapp-switch">
                      <input
                        type="checkbox"
                        checked={row.can_assign}
                        onChange={() => toggleCanAssign(row.user_id)}
                      />{" "}
                      <span>Quyền giao việc</span>
                    </label>
                    <span className={status.chip}>{status.label}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="fapp-toolbar" style={{ marginTop: 16 }}>
          <select
            className="fapp-input"
            style={{ width: "auto" }}
            aria-label="Chọn người để mời"
            value={inviteId}
            onChange={(event) => setInviteId(event.target.value)}
          >
            <option value="">Chọn người để mời</option>
            {INVITE_CANDIDATES.map((candidate) => (
              <option key={candidate.user_id} value={candidate.user_id}>
                {candidate.display_name}
              </option>
            ))}
          </select>
          <button type="button" className="fapp-btn fapp-btn-primary" onClick={invite}>
            Mời thành viên
          </button>
        </div>
      </div>
    </section>
  );
}
