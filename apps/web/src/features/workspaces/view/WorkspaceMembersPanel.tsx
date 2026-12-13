import { type FormEvent, useCallback, useState } from "react";

import type { WorkspaceMemberView } from "../../../shared/api/contracts";
import { ApiError } from "../../../shared/api/http";
import { WorkspaceSignIn } from "../WorkspaceSignIn";
import { MemberAvatar } from "../components/MemberAvatar";
import {
  assignPermissionLabel, hasAssignPermission, memberStatus, roleLabel,
} from "../components/labels";
import {
  addWorkspaceMember, listWorkspaceMembers, removeWorkspaceMember, updateWorkspaceMember,
} from "../api";
import { usePagedList } from "../usePagedList";
import type { Workspace } from "./types";

/** "Thành viên" tab against the real membership endpoints (owner: TV1 / UC-B01). */
export function WorkspaceMembersPanel({
  workspace, onChanged,
}: { workspace: Workspace; onChanged: () => void }) {
  const { id } = workspace;
  const load = useCallback(
    (cursor: string | null, signal: AbortSignal) => listWorkspaceMembers(id, cursor, signal),
    [id],
  );
  const list = usePagedList(load);
  const [email, setEmail] = useState("");
  const [canAssign, setCanAssign] = useState(false);
  const [pending, setPending] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [removal, setRemoval] = useState<WorkspaceMemberView | null>(null);
  const canManage = workspace.capabilities.can_manage_members;

  async function mutate(action: () => Promise<unknown>, success: string, onSuccess?: () => void) {
    if (pending || !canManage) return;
    setPending(true);
    setFeedback(null);
    try {
      await action();
      onSuccess?.();
      setFeedback({ error: false, text: success });
      list.reload();
      onChanged();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setSignIn(true);
      setFeedback({
        error: true, text: error instanceof Error ? error.message : "Không thể cập nhật thành viên.",
      });
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) {
        list.reload();
        onChanged();
        setRemoval(null);
      }
    } finally {
      setPending(false);
    }
  }

  if (signIn || (list.error instanceof ApiError && list.error.status === 401)) return <WorkspaceSignIn />;

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim()) return;
    void mutate(() => addWorkspaceMember(id, email, canAssign), "Đã thêm thành viên.", () => {
      setEmail("");
      setCanAssign(false);
    });
  }

  const members = list.page?.items ?? [];

  return (
    <section aria-label="Thành viên">
      <div className="fapp-card" style={{ marginBottom: 16 }}>
        <div className="fapp-toolbar-between" style={{ marginBottom: 10 }}>
          <div>
            <div className="fapp-section-title">Thành viên</div>
            <p className="fapp-section-help">
              Quản trị viên luôn có quyền giao việc; thành viên chỉ khi được cấp.
            </p>
          </div>
        </div>

        {canManage && (
          <form className="fapp-inline-form" aria-label="Thêm thành viên" onSubmit={add}>
            <label className="fapp-field-group">
              <span className="fapp-field-label">Email thành viên</span>
              <input
                className="fapp-input"
                type="email"
                required
                placeholder="thanhvien@example.org"
                value={email}
                disabled={pending}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label className="fapp-switch">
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
              className="fapp-btn fapp-btn-primary"
              disabled={pending || !email.trim()}
            >
              {pending ? "Đang lưu…" : "Thêm thành viên"}
            </button>
          </form>
        )}
        {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}

        {list.loading && <p role="status">Đang tải thành viên…</p>}
        {Boolean(list.error) && (
          <div role="alert">
            <p>{list.error instanceof Error ? list.error.message : "Không thể tải thành viên."}</p>
            <button
              type="button"
              className="fapp-btn fapp-btn-secondary"
              onClick={() => { list.reload(); onChanged(); }}
            >
              Tải lại
            </button>
          </div>
        )}
        {!list.loading && !list.error && members.length === 0 && <p>Chưa có thành viên.</p>}

        {members.length > 0 && (
          <ul className="fapp-row-list">
            {members.map((member) => {
              const role = member.role === "admin" ? "admin" : "member";
              const status = memberStatus(member.is_active, "Đã vô hiệu hóa tài khoản");
              return (
                <li key={member.user_id} className="fapp-row-item">
                  <div className="fapp-row-main">
                    <MemberAvatar name={member.display_name} />
                    <div>
                      <div className="fapp-row-title">{member.display_name}</div>
                      <div className="fapp-row-sub">
                        {assignPermissionLabel(role, hasAssignPermission(role, member.can_assign))}
                      </div>
                    </div>
                  </div>
                  <div className="fapp-toolbar">
                    <span className={role === "admin" ? "fapp-chip fapp-chip-violet" : "fapp-chip fapp-chip-gray"}>
                      {roleLabel(role)}
                    </span>
                    {!member.is_active && <span className={status.chip}>{status.label}</span>}
                    {role !== "admin" && canManage ? (
                      <label className="fapp-switch">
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
                    ) : role !== "admin" && member.can_assign ? (
                      <span className="fapp-chip fapp-chip-green">Có quyền giao việc</span>
                    ) : null}
                    {canManage && (
                      <button
                        type="button"
                        className="fapp-btn fapp-btn-sm fapp-btn-danger"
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
            })}
          </ul>
        )}

        {list.page?.next_cursor && (
          <div className="fapp-toolbar" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="fapp-btn fapp-btn-secondary"
              disabled={list.loadingMore || pending}
              onClick={() => void list.loadMore()}
            >
              {list.loadingMore ? "Đang tải thêm…" : "Tải thêm"}
            </button>
          </div>
        )}
      </div>

      {canManage && removal && (
        <div
          className="fapp-card"
          role="group"
          aria-label="Xác nhận gỡ thành viên"
          style={{ borderColor: "#fecaca" }}
        >
          <p>Gỡ {removal.display_name} khỏi không gian làm việc?</p>
          <div className="fapp-toolbar">
            <button type="button" className="fapp-btn fapp-btn-secondary" disabled={pending} onClick={() => setRemoval(null)}>
              Hủy
            </button>
            <button
              type="button"
              className="fapp-btn fapp-btn-primary"
              disabled={pending}
              onClick={() => void mutate(
                () => removeWorkspaceMember(id, removal.user_id), "Đã gỡ thành viên.",
                () => setRemoval(null),
              )}
            >
              Xác nhận gỡ
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
