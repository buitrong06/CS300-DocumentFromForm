import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import { createWorkspace, listWorkspaces } from "./api";
import type { Workspace } from "./api";

export function WorkspaceListPage() {
  const navigate = useNavigate();
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let active = true;
    listWorkspaces()
      .then((items) => { if (active) setWorkspaces(items); })
      .catch((cause: Error) => { if (active) setLoadError(cause.message); });
    return () => { active = false; };
  }, []);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setCreating(true);
    setCreateError("");
    try {
      const workspace = await createWorkspace(String(data.get("name")));
      await navigate(`/app/workspaces/${workspace.id}`);
    } catch (cause) {
      setCreateError(cause instanceof Error ? cause.message : "Không thể tạo Workspace.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <header className="fapp-page-header"><h1 className="fapp-heading">Workspace</h1></header>
      <section className="fapp-card">
        <h2 className="fapp-section-title">Workspace của tôi</h2>
        {loadError && <p role="alert">{loadError}</p>}
        {!workspaces && !loadError && <p role="status">Đang tải…</p>}
        {workspaces?.length === 0 && <p>Chưa tham gia Workspace nào.</p>}
        <ul className="workspace-list">
          {workspaces?.map((space) => (
            <li key={space.id}>
              <Link to={`/app/workspaces/${space.id}`}>{space.name}</Link>
              <span>{space.role === "admin" ? "Quản trị viên" : "Thành viên"}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="fapp-card">
        <h2 className="fapp-section-title">Tạo Workspace</h2>
        <form className="workspace-form" onSubmit={(event) => void create(event)}>
          <label>Tên Workspace<input name="name" required maxLength={160} /></label>
          {createError && <p role="alert">{createError}</p>}
          <button className="fapp-btn fapp-btn-primary" disabled={creating}>
            {creating ? "Đang tạo…" : "Tạo Workspace"}
          </button>
        </form>
      </section>
    </>
  );
}
