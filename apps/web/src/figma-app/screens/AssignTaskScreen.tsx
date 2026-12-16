import { Link } from 'react-router-dom';
import { listWorkspaces } from '../../features/workspaces/api';
import { usePagedList } from '../../features/workspaces/usePagedList';

export function AssignTaskScreen() {
  const workspaces = usePagedList(listWorkspaces);
  const eligible = workspaces.page?.items.filter((workspace) => workspace.capabilities.can_assign) ?? [];

  return (
    <section className="fapp-card fapp-stack" aria-label="Chọn workspace để giao việc">
      <h2 className="fapp-section-title">Chọn workspace để giao việc</h2>
      {workspaces.loading && <p role="status">Đang tải workspace…</p>}
      {Boolean(workspaces.error) && (
        <div role="alert">
          <p>{workspaces.error instanceof Error ? workspaces.error.message : 'Không thể tải workspace.'}</p>
          <button type="button" className="fapp-btn fapp-btn-secondary" onClick={workspaces.reload}>Tải lại</button>
        </div>
      )}
      {workspaces.page && eligible.length === 0 && !workspaces.page.next_cursor && (
        <p>Bạn chưa có quyền giao việc trong workspace nào. <Link to="/app/workspaces">Quản lý workspace</Link></p>
      )}
      {eligible.length > 0 && (
        <ul className="fapp-row-list">
          {eligible.map((workspace) => (
            <li className="fapp-row-item" key={workspace.id}>
              <Link className="fapp-row-title" to={`/app/workspaces/${workspace.id}/tasks/new`}>{workspace.name}</Link>
            </li>
          ))}
        </ul>
      )}
      {workspaces.page?.next_cursor && (
        <button type="button" className="fapp-btn fapp-btn-secondary" disabled={workspaces.loadingMore} onClick={() => void workspaces.loadMore()}>
          Tải thêm
        </button>
      )}
    </section>
  );
}
