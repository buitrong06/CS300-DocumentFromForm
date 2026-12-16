import { useState } from "react";

import type { EntityId, WorkspaceRole } from "../../shared/api/contracts";
import { MockBadge, MockError, MockLoading, MockNote } from "../../shared/demo/MockBadge";
import { useMockPages } from "../../shared/demo/mockData";
import { columnsOf, PAGE_ITEMS } from "../tasks/prefetchList";
import { ListPager, TwoColumnList } from "../tasks/twoColumnList";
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

/** Synthetic email for a demo candidate (the mock feed carries no address). */
function mockEmail(row: { user_id: number; display_name: string }): string {
  const slug = row.display_name
    .toLocaleLowerCase("vi")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "");
  return `${slug || `user${row.user_id}`}@example.org`;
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
  const [inviteQuery, setInviteQuery] = useState("");

  const rows = localRows ?? data?.items ?? [];

  // Same two-column page window as the real panel so demo and real match.
  const [pageIndex, setPageIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_ITEMS));
  // Stay in range when the demo rows shrink (an invite changes the list).
  const current = Math.min(pageIndex, pageCount - 1);
  const columnsForPage = columnsOf(rows, {
    start: current * PAGE_ITEMS,
    end: (current + 1) * PAGE_ITEMS,
  });

  function toggleCanAssign(userId: number): void {
    setLocalRows(rows.map((row) =>
      row.user_id === userId ? { ...row, can_assign: !row.can_assign } : row,
    ));
  }

  function changeRole(userId: number, role: WorkspaceRole): void {
    setLocalRows(rows.map((row) => (row.user_id === userId ? { ...row, role } : row)));
  }

  // The invite card searches candidates by email only.
  // TODO(name-search): search by display name once a user-directory endpoint exists.
  const inviteMatches = inviteQuery.trim() === ""
    ? []
    : INVITE_CANDIDATES.filter(
      (candidate) => mockEmail(candidate).toLocaleLowerCase("vi")
        .includes(inviteQuery.trim().toLocaleLowerCase("vi")),
    );

  return (
    <section aria-label="Thành viên workspace">
      <div className="fapp-card" style={{ marginBottom: 16 }}>
        <div style={{ marginBottom: 10 }}>
          <div className="fapp-section-title">Thêm thành viên</div>
          <p className="fapp-section-help">Nhập email để tìm người dùng đã có tài khoản.</p>
        </div>
        <div className="fapp-inline-form">
          <label className="fapp-field-group">
            <span className="fapp-field-label">Email thành viên</span>
            <input
              className="fapp-input"
              type="email"
              placeholder="thanhvien@example.org"
              aria-label="Email người dùng cần mời"
              value={inviteQuery}
              onChange={(event) => setInviteQuery(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="fapp-btn fapp-btn-primary"
            // Invitations are not implemented yet, so the action stays unavailable.
            disabled
            title="Chức năng mời chưa được hỗ trợ"
          >
            Mời
          </button>
        </div>
        {inviteMatches.length > 0 && (
          <ul className="fapp-user-results" aria-label="Kết quả tìm người dùng">
            {inviteMatches.map((candidate) => (
              <li key={candidate.user_id} className="fapp-user-result">
                <div className="fapp-row-main">
                  <MemberAvatar name={candidate.display_name} small />
                  <div>
                    <div className="fapp-row-title">{candidate.display_name}</div>
                    <div className="fapp-row-sub">{mockEmail(candidate)}</div>
                  </div>
                </div>
                <span className="fapp-chip fapp-chip-gray">Chưa tham gia</span>
              </li>
            ))}
          </ul>
        )}
        {inviteQuery.trim() !== "" && inviteMatches.length === 0 && (
          <p>Không tìm thấy người dùng với email này.</p>
        )}
      </div>

      <div className="fapp-card">
        <div className="fapp-toolbar-between" style={{ marginBottom: 16 }}>
          <div>
            <div className="fapp-section-title">Thành viên trong nhóm</div>
            <p className="fapp-section-help">
              {rows.length} thành viên · vai trò và quyền giao việc chỉ đổi trên màn hình minh hoạ.
            </p>
          </div>
          <MockBadge label={data?.mock_label} />
        </div>
        <MockNote>Workspace #{workspaceId} · dữ liệu minh hoạ.</MockNote>

        {loading && <MockLoading />}
        {error && <MockError message={error} />}
        {!loading && !error && rows.length === 0 && <p>Chưa có thành viên.</p>}

        {rows.length > 1 && (
          <div className="fapp-list-header" style={{ marginTop: 12 }}>
            <ListPager
              pageIndex={current}
              pageCount={pageCount}
              onPrevious={() => setPageIndex(Math.max(0, current - 1))}
              onNext={() => setPageIndex(Math.min(pageCount - 1, current + 1))}
            />
          </div>
        )}

        {rows.length > 0 && (
          <TwoColumnList
            columns={columnsForPage}
            renderItem={(row) => {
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
            }}
          />
        )}
      </div>
    </section>
  );
}
