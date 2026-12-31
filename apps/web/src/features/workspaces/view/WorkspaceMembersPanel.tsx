import { useCallback, useState } from "react";

import type { WorkspaceMemberView } from "../../../shared/api/contracts";
import { ApiError } from "../../../shared/api/http";
import { useAppToast } from "../../../shared/ui";
import { WorkspaceSignIn } from "../WorkspaceSignIn";
import { MemberAvatar } from "../components/MemberAvatar";
import {
  assignPermissionLabel,
  hasAssignPermission,
  memberStatus,
  roleLabel,
} from "../components/labels";
import {
  addWorkspaceMember,
  listWorkspaceMembers,
  removeWorkspaceMember,
  updateWorkspaceMember,
} from "../api";
import { columnsOf, PAGE_ITEMS, usePrefetchList } from "../../tasks/prefetchList";
import { ListLoading, ListPager, TwoColumnList } from "../../tasks/twoColumnList";
import type { Workspace } from "./types";

function inviteErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "MEMBER_NOT_ELIGIBLE") {
      return "Không tìm thấy tài khoản đang hoạt động với email này.";
    }
    if (error.code === "MEMBER_ALREADY_EXISTS") {
      return "Người dùng này đã là thành viên của không gian làm việc.";
    }
  }
  return error instanceof Error ? error.message : "Không thể thêm thành viên.";
}

/** "Thành viên" tab against the real membership endpoints (owner: TV1 / UC-B01). */
export function WorkspaceMembersPanel({
  workspace,
  onChanged,
}: {
  workspace: Workspace;
  onChanged: () => void;
}) {
  const { id } = workspace;
  const load = useCallback(
    (cursor: string | null, signal: AbortSignal) => listWorkspaceMembers(id, cursor, signal),
    [id],
  );
  const list = usePrefetchList(load);
  const [email, setEmail] = useState("");
  const [canAssign, setCanAssign] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const { showToast } = useAppToast();
  const [removal, setRemoval] = useState<WorkspaceMemberView | null>(null);
  const canManage = workspace.capabilities.can_manage_members;

  async function mutate(
    action: () => Promise<unknown>,
    success: string,
    onSuccess?: () => void,
    onError?: (error: unknown) => void,
  ) {
    if (pending || !canManage) return;
    setPending(true);
    try {
      await action();
      onSuccess?.();
      showToast(success, undefined, "success");
      list.reload();
      onChanged();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setSignIn(true);
      onError?.(error);
      showToast(
        "Không thể cập nhật thành viên.",
        inviteErrorMessage(error),
        "error",
      );
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) {
        list.reload();
        onChanged();
        setRemoval(null);
      }
    } finally {
      setPending(false);
    }
  }

  function handleInviteSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || pending || !canManage) return;
    setInviteError(null);
    void mutate(
      () => addWorkspaceMember(id, trimmed, canAssign),
      "Đã thêm thành viên vào không gian làm việc.",
      () => {
        setEmail("");
        setCanAssign(false);
        setInviteError(null);
      },
      (error) => {
        setInviteError(inviteErrorMessage(error));
      },
    );
  }

  if (signIn || (list.error instanceof ApiError && list.error.status === 401))
    return <WorkspaceSignIn />;

  const members = list.items;
  const columns = columnsOf(members, list.page);
  const pageIndex = Math.floor(list.page.start / PAGE_ITEMS);
  const pageCount = list.pageCount;

  return (
    <section className="ws-members-panel" aria-label="Thành viên">
      {canManage && (
        <div className="app-card" style={{ marginBottom: 16 }}>
          <div style={{ marginBottom: 10 }}>
            <div className="app-section-title">Thêm thành viên</div>
          </div>

          <form
            id="workspace-invite-form"
            className="app-inline-form"
            aria-label="Thêm thành viên"
            onSubmit={handleInviteSubmit}
          >
            <label className="app-field-group">
              <span className="app-field-label">Email thành viên</span>
              <input
                className="app-input"
                type="email"
                required
                placeholder="thanhvien@example.org"
                value={email}
                disabled={pending}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (inviteError) setInviteError(null);
                }}
              />
            </label>
            <label className="app-switch">
              <input
                type="checkbox"
                checked={canAssign}
                disabled={pending}
                onChange={(event) => setCanAssign(event.target.checked)}
              />{" "}
              <span>Có quyền giao việc</span>
            </label>
            <button
              type="submit"
              className="app-btn app-btn-primary"
              disabled={pending || email.trim() === ""}
            >
              Mời
            </button>
          </form>

          {inviteError && (
            <p role="alert" style={{ color: "var(--danger, #dc2626)", marginTop: 8, marginBottom: 0 }}>
              {inviteError}
            </p>
          )}
        </div>
      )}

      <div className="app-card" style={{ marginBottom: 16 }}>
        <div className="app-toolbar-between" style={{ marginBottom: 10 }}>
          <div className="app-section-title" style={{ margin: 0 }}>
            Thành viên trong nhóm
          </div>
          {members.length > 0 && (
            <ListPager
              pageIndex={pageIndex}
              pageCount={pageCount}
              onPrevious={() => list.goTo(Math.max(0, pageIndex - 1))}
              onNext={() => list.goTo(pageIndex + 1)}
            />
          )}
        </div>

        {list.loading && list.items.length === 0 && (
          <ListLoading label="Đang tải thành viên…" />
        )}
        {Boolean(list.error) && (
          <div role="alert">
            <p>{list.error instanceof Error ? list.error.message : "Không thể tải thành viên."}</p>
            <button
              type="button"
              className="app-btn app-btn-secondary"
              onClick={() => {
                list.reload();
                onChanged();
              }}
            >
              Tải lại
            </button>
          </div>
        )}
        {list.settled && !list.error && members.length === 0 && <p>Chưa có thành viên.</p>}

        {members.length > 0 && (
          <TwoColumnList
            columns={columns}
            renderItem={(member) => {
              const role = member.role === "admin" ? "admin" : "member";
              const status = memberStatus(member.is_active, "Đã vô hiệu hóa tài khoản");
              return (
                <li key={member.user_id} className="app-row-item">
                  <div className="app-row-main">
                    <MemberAvatar name={member.display_name} />
                    <div>
                      <div className="app-row-title">{member.display_name}</div>
                      <div className="app-row-sub">
                        {assignPermissionLabel(role, hasAssignPermission(role, member.can_assign))}
                      </div>
                    </div>
                  </div>
                  <div className="app-toolbar">
                    <span
                      className={
                        role === "admin" ? "app-chip app-chip-violet" : "app-chip app-chip-gray"
                      }
                    >
                      {roleLabel(role)}
                    </span>
                    {!member.is_active && <span className={status.chip}>{status.label}</span>}
                    {role !== "admin" && canManage ? (
                      <label className="app-switch">
                        <input
                          type="checkbox"
                          checked={member.can_assign}
                          disabled={pending}
                          aria-label={`Quyền giao việc của ${member.display_name}`}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            void mutate(
                              () => updateWorkspaceMember(id, member.user_id, checked),
                              "Đã cập nhật quyền giao việc.",
                            );
                          }}
                        />{" "}
                        <span>Quyền giao việc</span>
                      </label>
                    ) : null}
                    {canManage && (
                      <button
                        type="button"
                        className="app-btn app-btn-sm app-btn-danger"
                        disabled={pending}
                        aria-label={`Gỡ ${member.display_name}`}
                        onClick={() => setRemoval(member)}
                      >
                        Gỡ
                      </button>
                    )}
                  </div>
                </li>
              );
            }}
          />
        )}
      </div>

      {canManage && removal && (
        <div
          className="app-card"
          role="group"
          aria-label="Xác nhận gỡ thành viên"
          style={{ borderColor: "#fecaca" }}
        >
          <p>Gỡ {removal.display_name} khỏi không gian làm việc?</p>
          <div className="app-toolbar">
            <button
              type="button"
              className="app-btn app-btn-secondary"
              disabled={pending}
              onClick={() => setRemoval(null)}
            >
              Hủy
            </button>
            <button
              type="button"
              className="app-btn app-btn-primary"
              disabled={pending}
              onClick={() =>
                void mutate(
                  () => removeWorkspaceMember(id, removal.user_id),
                  "Đã gỡ thành viên.",
                  () => setRemoval(null),
                )
              }
            >
              Xác nhận gỡ
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
