import { useCallback, useEffect, useState } from "react";

import type { WorkspaceMemberView } from "../../../shared/api/contracts";
import { ApiError } from "../../../shared/api/http";
import { WorkspaceSignIn } from "../WorkspaceSignIn";
import { MemberAvatar } from "../components/MemberAvatar";
import {
  assignPermissionLabel, hasAssignPermission, memberStatus, roleLabel,
} from "../components/labels";
import { listWorkspaceMembers, removeWorkspaceMember, updateWorkspaceMember } from "../api";
import { columnsOf, PAGE_ITEMS, usePrefetchList } from "../../tasks/prefetchList";
import { ListLoading, ListPager, TwoColumnList } from "../../tasks/twoColumnList";
import type { Workspace } from "./types";

/**
 * A user shown in the invite card's result list. `email` is optional because the
 * members endpoint does not return it yet.
 */
type MemberLookup = WorkspaceMemberView & { email?: string | null };

/**
 * `WorkspaceMemberView` carries no email, so the invite card matches against the
 * display name as a stand-in until the user directory exists.
 * TODO(name-search): replace with a real email/name search endpoint.
 */
function memberMatchesEmail(member: WorkspaceMemberView, needle: string): boolean {
  const email = (member as { email?: string | null }).email;
  if (typeof email === "string" && email.length > 0) {
    return email.toLocaleLowerCase("vi").includes(needle);
  }
  return member.display_name.toLocaleLowerCase("vi").includes(needle);
}

/** "Thành viên" tab against the real membership endpoints (owner: TV1 / UC-B01). */
export function WorkspaceMembersPanel({
  workspace, onChanged,
}: { workspace: Workspace; onChanged: () => void }) {
  const { id } = workspace;
  const load = useCallback(
    (cursor: string | null, signal: AbortSignal) => listWorkspaceMembers(id, cursor, signal),
    [id],
  );
  const list = usePrefetchList(load);
  const [email, setEmail] = useState("");
  const [canAssign, setCanAssign] = useState(false);
  // Email → user lookup for the "Thêm thành viên" card.
  const [lookup, setLookup] = useState<{ items: MemberLookup[]; settled: boolean; error: string | null }>({
    items: [], settled: false, error: null,
  });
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

  const query = email.trim();

  // TODO(name-search): the invite card searches by email only. Searching by
  // display name needs a user-directory endpoint (ILIKE over name OR email);
  // none exists yet, so the lookup below matches the loaded member feed.
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      if (query === "") {
        setLookup({ items: [], settled: false, error: null });
        return;
      }
      listWorkspaceMembers(id, null, controller.signal).then(
        (page) => {
          if (controller.signal.aborted) return;
          const needle = query.toLocaleLowerCase("vi");
          const items = (page.items as WorkspaceMemberView[])
            .filter((member) => memberMatchesEmail(member, needle));
          setLookup({ items, settled: true, error: null });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setLookup({
            items: [], settled: true,
            error: error instanceof Error ? error.message : "Không thể tìm người dùng.",
          });
        },
      );
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [id, query]);

  if (signIn || (list.error instanceof ApiError && list.error.status === 401)) return <WorkspaceSignIn />;

  const members = list.items;
  const columns = columnsOf(members, list.page);
  const pageIndex = Math.floor(list.page.start / PAGE_ITEMS);
  const pageCount = list.pageCount;

  const invitePending = query !== "" && !lookup.settled;
  const inviteError = lookup.error;
  const inviteResults = lookup.items;
  const inviteSettled = lookup.settled;
  const alreadyMember = (userId: number | string) =>
    members.some((member) => member.user_id === userId);

  return (
    <section aria-label="Thành viên">
      {canManage && (
        <div className="fapp-card" style={{ marginBottom: 16 }}>
          <div style={{ marginBottom: 10 }}>
            <div className="fapp-section-title">Thêm thành viên</div>
            <p className="fapp-section-help">
              Nhập email của người dùng đã có tài khoản để tìm.
            </p>
          </div>

          <form
            id="workspace-invite-form"
            className="fapp-inline-form"
            aria-label="Thêm thành viên"
            onSubmit={(event) => event.preventDefault()}
          >
            <label className="fapp-field-group">
              <span className="fapp-field-label">Email thành viên</span>
              <input
                className="fapp-input"
                type="email"
                placeholder="thanhvien@example.org"
                value={email}
                disabled={invitePending}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label className="fapp-switch">
              <input
                type="checkbox"
                checked={canAssign}
                disabled={invitePending}
                onChange={(event) => setCanAssign(event.target.checked)}
              />{" "}
              <span>Có quyền giao việc</span>
            </label>
            <button
              type="submit"
              className="fapp-btn fapp-btn-primary"
              // Invitations are not implemented yet, so the action stays unavailable.
              disabled
              title="Chức năng mời chưa được hỗ trợ"
            >
              Mời
            </button>
          </form>

          {invitePending && <p role="status">Đang tìm người dùng…</p>}
          {inviteError && <p role="alert">{inviteError}</p>}
          {inviteResults.length > 0 && (
            <ul className="fapp-user-results" aria-label="Kết quả tìm người dùng">
              {inviteResults.map((user) => (
                <li key={user.user_id} className="fapp-user-result">
                  <div className="fapp-row-main">
                    <MemberAvatar name={user.display_name} small />
                    <div>
                      <div className="fapp-row-title">{user.display_name}</div>
                      <div className="fapp-row-sub">{user.email ?? user.display_name}</div>
                    </div>
                  </div>
                  {alreadyMember(user.user_id) ? (
                    <span className="fapp-chip fapp-chip-green">Đã là thành viên</span>
                  ) : (
                    <span className="fapp-chip fapp-chip-gray">Chưa tham gia</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {inviteSettled && inviteResults.length === 0 && query !== "" && (
            <p>Không tìm thấy người dùng với email này.</p>
          )}
        </div>
      )}

      <div className="fapp-card" style={{ marginBottom: 16 }}>
        <div className="fapp-toolbar-between" style={{ marginBottom: 10 }}>
          <div>
            <div className="fapp-section-title">Thành viên trong nhóm</div>
          </div>
        </div>

        {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}

        {list.loading && <ListLoading label="Đang tải thành viên…" />}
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
        {list.settled && !list.error && members.length === 0 && <p>Chưa có thành viên.</p>}

        {members.length > 0 && (
          <div className="fapp-list-header" style={{ marginTop: 12 }}>
            <ListPager
              pageIndex={pageIndex}
              pageCount={pageCount}
              onPrevious={() => list.goTo(Math.max(0, pageIndex - 1))}
              onNext={() => list.goTo(pageIndex + 1)}
            />
          </div>
        )}

        {members.length > 0 && (
          <TwoColumnList
            columns={columns}
            renderItem={(member) => {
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
            }}
          />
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
