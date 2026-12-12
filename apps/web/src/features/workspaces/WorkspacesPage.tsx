import { Button } from "@fluentui/react-components";
import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { ApiError } from "../../shared/api/http";
import { useDemoMode } from "../../figma-app/demoMode";
import { WorkspaceSignIn } from "./WorkspaceSignIn";
import { WorkspacesPageMock } from "./WorkspacesPage.mock";
import { createWorkspace, listWorkspaces } from "./api";
import { usePagedList } from "./usePagedList";
import "./workspaces.css";

export function WorkspacesPage() {
  if (useDemoMode()) return <WorkspacesPageMock />;

  return <WorkspacesPageReal />;
}

function WorkspacesPageReal() {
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
    <section className="workspace-flow" aria-label="Không gian làm việc">
      <h2>Không gian làm việc</h2>
      <form className="workspace-actions" onSubmit={(event) => void create(event)}>
        <label className="workspace-field">
          Tên không gian làm việc
          <input
            required maxLength={255} value={name} disabled={creating}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <Button type="submit" appearance="primary" disabled={creating || !name.trim()}>
          {creating ? "Đang tạo…" : "Tạo không gian làm việc"}
        </Button>
      </form>
      {error && <p role="alert">{error}</p>}
      {list.loading && <p role="status">Đang tải không gian làm việc…</p>}
      {Boolean(list.error) && (
        <div role="alert">
          <p>{list.error instanceof Error ? list.error.message : "Không thể tải danh sách."}</p>
          <Button onClick={list.reload}>Tải lại</Button>
        </div>
      )}
      {list.page?.items.length === 0 && <p>Bạn chưa tham gia không gian làm việc nào.</p>}
      {Boolean(list.page?.items.length) && (
        <ul className="workspace-list">
          {list.page?.items.map((workspace) => (
            <li key={workspace.id}>
              <Link to={`/app/workspaces/${workspace.id}`}>{workspace.name}</Link>
              {workspace.membership.role === "admin" ? " · Quản trị viên" : " · Thành viên"}
            </li>
          ))}
        </ul>
      )}
      {list.page?.next_cursor && (
        <Button disabled={list.loadingMore} onClick={() => void list.loadMore()}>Tải thêm</Button>
      )}
    </section>
  );
}
