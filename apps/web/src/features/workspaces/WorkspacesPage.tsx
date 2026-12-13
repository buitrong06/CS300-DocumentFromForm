import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { ApiError } from "../../shared/api/http";
import { WorkspaceSignIn } from "./WorkspaceSignIn";
import { createWorkspace, listWorkspaces } from "./api";
import { usePagedList } from "./usePagedList";
import "./workspaces.css";

export function WorkspacesPage() {
  const navigate = useNavigate();
  const list = usePagedList(listWorkspaces);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating || !name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const workspace = await createWorkspace(name);
      void navigate(`/app/workspaces/${workspace.id}`);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) setSignIn(true);
      setError(failure instanceof Error ? failure.message : "Không thể tạo không gian làm việc.");
    } finally {
      setCreating(false);
    }
  }

  if (signIn || (list.error instanceof ApiError && list.error.status === 401)) return <WorkspaceSignIn />;

  return (
    <section className="fapp-stack" aria-label="Không gian làm việc">
      <div className="fapp-card fapp-stack">
        <h2 className="fapp-section-title">Tạo không gian làm việc mới</h2>
        <form className="fapp-inline-form" onSubmit={(event) => void create(event)}>
          <label className="fapp-field-group">
            <span className="fapp-field-label">Tên không gian làm việc</span>
            <input className="fapp-input"
              required maxLength={255} value={name} disabled={creating}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <button type="submit" className="fapp-btn fapp-btn-primary" disabled={creating || !name.trim()}>
            {creating ? "Đang tạo…" : "Tạo không gian làm việc"}
          </button>
        </form>
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="fapp-card fapp-stack">
        <h2 className="fapp-section-title">Các không gian đang có</h2>
        {list.loading && <p role="status">Đang tải không gian làm việc…</p>}
        {Boolean(list.error) && (
          <div role="alert">
            <p>{list.error instanceof Error ? list.error.message : "Không thể tải danh sách."}</p>
            <button type="button" className="fapp-btn fapp-btn-secondary" onClick={list.reload}>Tải lại</button>
          </div>
        )}
        {list.page?.items.length === 0 && <p>Bạn chưa tham gia không gian làm việc nào.</p>}
        {Boolean(list.page?.items.length) && (
          <ul className="fapp-row-list">
            {list.page?.items.map((workspace) => (
              <li key={workspace.id} className="fapp-row-item">
                <Link className="fapp-row-title" to={`/app/workspaces/${workspace.id}`}>{workspace.name}</Link>
                <span className={`fapp-chip ${workspace.membership.role === "admin" ? "fapp-chip-violet" : "fapp-chip-gray"}`}>
                  {workspace.membership.role === "admin" ? "Quản trị viên" : "Thành viên"}
                </span>
              </li>
            ))}
          </ul>
        )}
        {list.page?.next_cursor && (
          <button type="button" className="fapp-btn fapp-btn-secondary" disabled={list.loadingMore} onClick={() => void list.loadMore()}>Tải thêm</button>
        )}
      </div>
    </section>
  );
}
