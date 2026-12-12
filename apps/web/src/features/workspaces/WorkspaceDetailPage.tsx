import { Button } from "@fluentui/react-components";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import type { EntityId, WorkspaceMemberView, WorkspaceView } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { useDemoMode } from "../../figma-app/demoMode";
import { WorkspaceMembersMock } from "./WorkspaceMembers.mock";
import { WorkspaceTasksList } from "../tasks/WorkspaceTasksList";
import { WorkspaceSignIn } from "./WorkspaceSignIn";
import {
  addWorkspaceMember, getWorkspace, listWorkspaceMembers, removeWorkspaceMember, updateWorkspaceMember,
} from "./api";
import { usePagedList } from "./usePagedList";
import "./workspaces.css";

export function WorkspaceDetailPage() {
  const { workspaceId } = useParams();
  const id = Number(workspaceId);
  if (!Number.isSafeInteger(id) || id <= 0) return <p>Mã Workspace không hợp lệ.</p>;
  return <WorkspaceDetail key={id} id={id} />;
}

function WorkspaceDetail({ id }: { id: EntityId }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [revision, setRevision] = useState(0);
  const tab = searchParams.get("tab") === "members" ? "members" : "tasks";
  const refresh = () => setRevision((current) => current + 1);

  useEffect(() => {
    const request = new AbortController();
    void getWorkspace(id, request.signal).then(
      (value) => {
        if (request.signal.aborted) return;
        setFailure(null);
        setWorkspace(value);
      },
      (error: unknown) => {
        if (request.signal.aborted) return;
        setFailure(error);
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) setWorkspace(null);
      },
    );
    return () => request.abort();
  }, [id, revision]);

  if (failure instanceof ApiError && failure.status === 401) return <WorkspaceSignIn />;

  return (
    <section className="workspace-flow" aria-label="Chi tiết không gian làm việc">
      <Link to="/app/workspaces">Không gian làm việc</Link>
      {Boolean(failure) && (
        <div role="alert">
          <p>{failure instanceof Error ? failure.message : "Không thể tải không gian làm việc."}</p>
          <Button onClick={refresh}>Tải lại</Button>
        </div>
      )}
      {!workspace && !failure && <p role="status">Đang tải không gian làm việc…</p>}
      {workspace && (
        <>
          <h2>{workspace.name}</h2>
          <div className="workspace-actions" role="tablist" aria-label="Mục Workspace">
            <Button
              id="workspace-tasks-tab" aria-controls="workspace-tab-panel" role="tab"
              aria-selected={tab === "tasks"} appearance={tab === "tasks" ? "primary" : "secondary"}
              onClick={() => setSearchParams({ tab: "tasks" })}
            >
              Công việc
            </Button>
            <Button
              id="workspace-members-tab" aria-controls="workspace-tab-panel" role="tab"
              aria-selected={tab === "members"} appearance={tab === "members" ? "primary" : "secondary"}
              onClick={() => setSearchParams({ tab: "members" })}
            >
              Thành viên
            </Button>
          </div>
          <div id="workspace-tab-panel" role="tabpanel" aria-labelledby={`workspace-${tab}-tab`}>
            {tab === "tasks"
              ? <WorkspaceTasksList workspaceId={id} />
              : <WorkspaceMembers workspace={workspace} refreshWorkspace={refresh} />}
          </div>
        </>
      )}
    </section>
  );
}

function WorkspaceMembers({
  workspace, refreshWorkspace,
}: { workspace: WorkspaceView; refreshWorkspace: () => void }) {
  const demoMode = useDemoMode();
  if (demoMode) return <WorkspaceMembersMock workspaceId={workspace.id} />;

  return <WorkspaceMembersReal workspace={workspace} refreshWorkspace={refreshWorkspace} />;
}

function WorkspaceMembersReal({
  workspace, refreshWorkspace,
}: { workspace: WorkspaceView; refreshWorkspace: () => void }) {
  const { id } = workspace;
  const load = useCallback(
    (cursor: string | null, signal: AbortSignal) => listWorkspaceMembers(id, cursor, signal), [id],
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
      refreshWorkspace();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setSignIn(true);
      setFeedback({
        error: true, text: error instanceof Error ? error.message : "Không thể cập nhật thành viên.",
      });
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) {
        list.reload();
        refreshWorkspace();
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

  return (
    <section className="workspace-flow" aria-label="Thành viên">
      {canManage && (
        <form className="workspace-actions" onSubmit={add}>
          <label className="workspace-field">
            Email thành viên
            <input
              type="email" required value={email} disabled={pending}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            <input
              type="checkbox" checked={canAssign} disabled={pending}
              onChange={(event) => setCanAssign(event.target.checked)}
            /> Có quyền giao việc
          </label>
          <Button type="submit" appearance="primary" disabled={pending || !email.trim()}>
            Thêm thành viên
          </Button>
        </form>
      )}
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
      {list.loading && <p role="status">Đang tải thành viên…</p>}
      {Boolean(list.error) && (
        <div role="alert">
          <p>{list.error instanceof Error ? list.error.message : "Không thể tải thành viên."}</p>
          <Button onClick={() => { list.reload(); refreshWorkspace(); }}>Tải lại</Button>
        </div>
      )}
      {list.page?.items.length === 0 && <p>Chưa có thành viên.</p>}
      {Boolean(list.page?.items.length) && (
        <ul className="workspace-list">
          {list.page?.items.map((member) => (
            <li key={member.user_id} className="workspace-actions">
              <strong>{member.display_name}</strong>
              <span>{member.role === "admin" ? "Quản trị viên" : "Thành viên"}</span>
              {!member.is_active && <span>Đã vô hiệu hóa tài khoản</span>}
              {member.role === "admin" ? (
                <span>Có quyền giao việc theo vai trò quản trị viên</span>
              ) : canManage ? (
                <label>
                  <input
                    type="checkbox" checked={member.can_assign} disabled={pending}
                    aria-label={`Quyền giao việc của ${member.display_name}`}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      void mutate(
                        () => updateWorkspaceMember(id, member.user_id, checked),
                        "Đã cập nhật quyền giao việc.",
                      );
                    }}
                  /> Quyền giao việc
                </label>
              ) : member.can_assign && <span>Có quyền giao việc</span>}
              {canManage && (
                <Button
                  disabled={pending} aria-label={`Gỡ ${member.display_name}`}
                  onClick={() => setRemoval(member)}
                >
                  Gỡ
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {list.page?.next_cursor && (
        <Button disabled={list.loadingMore || pending} onClick={() => void list.loadMore()}>Tải thêm</Button>
      )}
      {canManage && removal && (
        <div className="workspace-panel workspace-flow" role="group" aria-label="Xác nhận gỡ thành viên">
          <p>Gỡ {removal.display_name} khỏi không gian làm việc?</p>
          <div className="workspace-actions">
            <Button disabled={pending} onClick={() => setRemoval(null)}>Hủy</Button>
            <Button
              appearance="primary" disabled={pending}
              onClick={() => void mutate(
                () => removeWorkspaceMember(id, removal.user_id), "Đã gỡ thành viên.",
                () => setRemoval(null),
              )}
            >
              Xác nhận gỡ
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
