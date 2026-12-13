import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import type { EntityId, TaskSummary, WorkspaceMemberView, WorkspaceView } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { listWorkspaceTasks } from "../tasks/api";
import { TaskCard } from "../tasks/TaskCard";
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

const WORKSPACE_TABS = [
  { id: "overview", label: "Tổng quan" },
  { id: "tasks", label: "Công việc" },
  { id: "members", label: "Thành viên" },
] as const;

function WorkspaceDetail({ id }: { id: EntityId }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [revision, setRevision] = useState(0);
  const tab = WORKSPACE_TABS.find(({ id }) => id === searchParams.get("tab"))?.id ?? "tasks";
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
    <section className="fapp-stack" aria-label="Chi tiết không gian làm việc">
      <Link className="fapp-back" to="/app/workspaces">← Không gian làm việc</Link>
      {Boolean(failure) && (
        <div role="alert">
          <p>{failure instanceof Error ? failure.message : "Không thể tải không gian làm việc."}</p>
          <button type="button" className="fapp-btn fapp-btn-secondary" onClick={refresh}>Tải lại</button>
        </div>
      )}
      {!workspace && !failure && <p role="status">Đang tải không gian làm việc…</p>}
      {workspace && (
        <>
          <header className="fapp-card fapp-toolbar-between">
            <div className="fapp-row-main">
              <span className="fapp-avatar" aria-hidden="true">{workspace.name.trim().charAt(0).toLocaleUpperCase("vi")}</span>
              <h2 className="fapp-section-title">{workspace.name}</h2>
              <span className={`fapp-chip ${workspace.membership.role === "admin" ? "fapp-chip-violet" : "fapp-chip-gray"}`}>
                {workspace.membership.role === "admin" ? "Quản trị viên" : "Thành viên"}
              </span>
            </div>
            {workspace.capabilities.can_manage_members && tab !== "members" && (
              <Link to="?tab=members" className="fapp-btn fapp-btn-primary">Thêm thành viên</Link>
            )}
          </header>
          <div className="fapp-toolbar" role="tablist" aria-label="Mục Workspace">
            {WORKSPACE_TABS.map(({ id, label }) => (
              <button
                key={id} type="button" role="tab"
                id={`workspace-${id}-tab`} aria-controls="workspace-tab-panel"
                aria-selected={tab === id}
                className={`fapp-btn fapp-btn-sm ${tab === id ? "fapp-btn-primary" : "fapp-btn-secondary"}`}
                onClick={() => setSearchParams({ tab: id })}
              >
                {label}
              </button>
            ))}
          </div>
          <div id="workspace-tab-panel" role="tabpanel" aria-labelledby={`workspace-${tab}-tab`}>
            {tab === "overview" && <WorkspaceOverview workspace={workspace} />}
            {tab === "tasks" && (
              <div className="fapp-card">
                <WorkspaceTasksList workspaceId={id} canAssign={workspace.capabilities.can_assign} />
              </div>
            )}
            {tab === "members" && <WorkspaceMembers workspace={workspace} refreshWorkspace={refresh} />}
          </div>
        </>
      )}
    </section>
  );
}

function WorkspaceOverview({ workspace }: { workspace: WorkspaceView }) {
  const [tasks, setTasks] = useState<TaskSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { id } = workspace;

  useEffect(() => {
    let active = true;
    void listWorkspaceTasks(id, { status: "active", limit: 5 }).then(
      (page) => { if (active) setTasks(page.items); },
      (failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : "Không thể tải công việc.");
      },
    );
    return () => { active = false; };
  }, [id]);

  return (
    <section className="fapp-card fapp-stack" aria-label="Tổng quan Workspace">
      <div className="fapp-toolbar-between">
        <h3 className="fapp-section-title">Công việc đang hoạt động</h3>
        <Link to="?tab=tasks" className="fapp-btn fapp-btn-secondary">Xem tất cả công việc</Link>
      </div>
      {error && <p role="alert">{error}</p>}
      {!tasks && !error && <p role="status">Đang tải công việc…</p>}
      {tasks?.length === 0 && <p>Không có công việc đang hoạt động.</p>}
      {tasks && tasks.length > 0 && (
        <ul className="fapp-task-list">
          {tasks.map((task) => <TaskCard key={task.id} task={task} fromWorkspace />)}
        </ul>
      )}
    </section>
  );
}

function WorkspaceMembers({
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
    <section className="fapp-card fapp-stack" aria-label="Thành viên">
      {canManage && (
        <form className="fapp-inline-form" onSubmit={add}>
          <label className="fapp-field-group">
            <span className="fapp-field-label">Email thành viên</span>
            <input
              className="fapp-input" type="email" required value={email} disabled={pending}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="fapp-switch">
            <input
              type="checkbox" checked={canAssign} disabled={pending}
              onChange={(event) => setCanAssign(event.target.checked)}
            /> Có quyền giao việc
          </label>
          <button type="submit" className="fapp-btn fapp-btn-primary" disabled={pending || !email.trim()}>
            Thêm thành viên
          </button>
        </form>
      )}
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
      {list.loading && <p role="status">Đang tải thành viên…</p>}
      {Boolean(list.error) && (
        <div role="alert">
          <p>{list.error instanceof Error ? list.error.message : "Không thể tải thành viên."}</p>
          <button type="button" className="fapp-btn fapp-btn-secondary" onClick={() => { list.reload(); refreshWorkspace(); }}>Tải lại</button>
        </div>
      )}
      {list.page?.items.length === 0 && <p>Chưa có thành viên.</p>}
      {Boolean(list.page?.items.length) && (
        <ul className="fapp-row-list">
          {list.page?.items.map((member) => (
            <li key={member.user_id} className="fapp-row-item">
              <div className="fapp-row-main">
                <span className="fapp-avatar" aria-hidden="true">{member.display_name.trim().charAt(0).toLocaleUpperCase("vi")}</span>
                <strong>{member.display_name}</strong>
              </div>
              <div className="fapp-toolbar">
                <span className={`fapp-chip ${member.role === "admin" ? "fapp-chip-violet" : "fapp-chip-gray"}`}>
                  {member.role === "admin" ? "Quản trị viên" : "Thành viên"}
                </span>
                {!member.is_active && <span>Đã vô hiệu hóa tài khoản</span>}
                {member.role === "admin" ? (
                  <span>Có quyền giao việc theo vai trò quản trị viên</span>
                ) : canManage ? (
                  <label className="fapp-switch">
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
                  <button type="button" className="fapp-btn fapp-btn-danger fapp-btn-sm"
                    disabled={pending} aria-label={`Gỡ ${member.display_name}`}
                    onClick={() => setRemoval(member)}
                  >
                    Gỡ
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.page?.next_cursor && (
        <button type="button" className="fapp-btn fapp-btn-secondary" disabled={list.loadingMore || pending} onClick={() => void list.loadMore()}>Tải thêm</button>
      )}
      {canManage && removal && (
        <div className="fapp-card fapp-stack" role="group" aria-label="Xác nhận gỡ thành viên">
          <p>Gỡ {removal.display_name} khỏi không gian làm việc?</p>
          <div className="fapp-toolbar">
            <button type="button" className="fapp-btn fapp-btn-secondary" disabled={pending} onClick={() => setRemoval(null)}>Hủy</button>
            <button type="button"
              className="fapp-btn fapp-btn-danger" disabled={pending}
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
