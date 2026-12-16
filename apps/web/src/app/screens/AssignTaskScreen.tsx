import { Link } from 'react-router-dom';
import { listWorkspaces } from '../../features/workspaces/api';
import { usePagedList } from '../../features/workspaces/usePagedList';

export function AssignTaskScreen() {
  const workspaces = usePagedList(listWorkspaces);
  const eligible = workspaces.page?.items.filter((workspace) => workspace.capabilities.can_assign) ?? [];

  return (
    <section className="app-card app-stack" aria-label="Chọn workspace để giao việc">
      <h2 className="app-section-title">Chọn workspace để giao việc</h2>
      {workspaces.loading && <p role="status">Đang tải workspace…</p>}
      {Boolean(workspaces.error) && (
        <div role="alert">
          <p>{workspaces.error instanceof Error ? workspaces.error.message : 'Không thể tải workspace.'}</p>
          <button type="button" className="app-btn app-btn-secondary" onClick={workspaces.reload}>Tải lại</button>
        </div>
      )}
      {workspaces.page && eligible.length === 0 && !workspaces.page.next_cursor && (
        <p>Bạn chưa có quyền giao việc trong workspace nào. <Link to="/app/workspaces">Quản lý workspace</Link></p>
      )}
      {eligible.length > 0 && (
        <ul className="app-row-list">
          {eligible.map((workspace) => (
            <li className="app-row-item" key={workspace.id}>
              <Link className="app-row-title" to={`/app/workspaces/${workspace.id}/tasks/new`}>{workspace.name}</Link>
            </li>
          ))}
        </ul>
      )}
      {workspaces.page?.next_cursor && (
        <button type="button" className="app-btn app-btn-secondary" disabled={workspaces.loadingMore} onClick={() => void workspaces.loadMore()}>
          Tải thêm
        </button>
      )}
    </section>
  );
}
