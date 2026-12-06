import { useState } from "react";

import type { EntityId } from "../../shared/api/contracts";
import { MockBadge, MockError, MockLoading, MockNote } from "../../shared/demo/MockBadge";
import { useMockData, type MockEnvelope } from "../../shared/demo/mockData";

export interface MockMemberRow {
  user_id: number;
  display_name: string;
  role: string;
  can_assign: boolean;
  is_active: boolean;
}

export interface MockMembers extends MockEnvelope {
  items: MockMemberRow[];
}

const INVITE_CANDIDATES: MockMemberRow[] = [
  { user_id: 501, display_name: "Nguyễn Minh Anh", role: "member", can_assign: false, is_active: true },
  { user_id: 502, display_name: "Trần Thu Hà", role: "member", can_assign: false, is_active: true },
];

/** Demo body for the Workspace detail members tab (Owner: TV1 in the real slice). */
export function WorkspaceMembersMock({ workspaceId }: { workspaceId: EntityId }) {
  const { data, loading, error } = useMockData<MockMembers>(
    `/api/workspaces/${workspaceId}/members`,
  );
  const [localRows, setLocalRows] = useState<MockMemberRow[] | null>(null);
  const [inviteId, setInviteId] = useState("");
  const [note, setNote] = useState<string | null>(null);

  const rows = localRows ?? data?.items ?? [];

  function toggleCanAssign(userId: number): void {
    setLocalRows(rows.map((row) =>
      row.user_id === userId ? { ...row, can_assign: !row.can_assign } : row,
    ));
  }

  function changeRole(userId: number, role: string): void {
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
      <div className="fapp-toolbar">
        <h3 className="fapp-section-title">Thành viên Workspace #{workspaceId}</h3>
        <MockBadge label={data?.mock_label} />
      </div>
      <MockNote>Thay đổi vai trò và quyền giao việc chỉ áp dụng trên màn hình minh hoạ.</MockNote>

      {loading && <MockLoading />}
      {error && <MockError message={error} />}
      {note && <p role="alert">{note}</p>}

      {!loading && !error && (
        <table className="fapp-table">
          <thead>
            <tr>
              <th scope="col">Thành viên</th>
              <th scope="col">Vai trò</th>
              <th scope="col">Quyền giao việc</th>
              <th scope="col">Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.user_id}>
                <td>{row.display_name}</td>
                <td>
                  <select
                    className="fapp-input"
                    aria-label={`Vai trò của ${row.display_name}`}
                    value={row.role}
                    onChange={(event) => changeRole(row.user_id, event.target.value)}
                  >
                    <option value="member">member</option>
                    <option value="admin">admin</option>
                  </select>
                </td>
                <td>
                  <label className="fapp-switch">
                    <input
                      type="checkbox"
                      checked={row.can_assign}
                      onChange={() => toggleCanAssign(row.user_id)}
                    />
                    <span>{row.can_assign ? "Có" : "Không"}</span>
                  </label>
                </td>
                <td>
                  <span
                    className={
                      row.is_active ? "fapp-chip fapp-chip-green" : "fapp-chip fapp-chip-gray"
                    }
                  >
                    {row.is_active ? "Đang hoạt động" : "Đã khóa"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="fapp-toolbar">
        <select
          className="fapp-input"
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
    </section>
  );
}
