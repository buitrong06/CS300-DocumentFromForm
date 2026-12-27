import { ArrowRight16Regular, Desk20Regular } from '@fluentui/react-icons';
import { Link, useLocation } from 'react-router-dom';

import { listWorkspaces } from '../../features/workspaces/api';
import { initialOf } from '../../features/workspaces/components/initialOf';
import { roleChip, roleLabel } from '../../features/workspaces/components/labels';
import { usePagedList } from '../../features/workspaces/usePagedList';
import { withTaskTemplate } from '../../features/tasks/templateNavigation';
import { SkeletonList } from '../../shared/ui';
import { readNavBackState, type NavBackState } from '../navigation';

export function AssignTaskScreen() {
  const location = useLocation();
  const backState = readNavBackState(location.state);
  const backTo = backState?.backTo ?? '/app/tasks';
  const backLabel = backState?.backLabel ?? 'Việc của tôi';
  const templateId = new URLSearchParams(location.search).get('templateId');
  const taskFormPath = (workspaceId: number) => {
    const path = `/app/workspaces/${workspaceId}/tasks/new`;
    return templateId ? withTaskTemplate(path, templateId) : path;
  };

  const workspaces = usePagedList(listWorkspaces);
  const eligible =
    workspaces.page?.items.filter((workspace) => workspace.capabilities.can_assign) ?? [];

  const forwardState: NavBackState = {
    backTo: `/app/tasks/assign${location.search}${location.hash}`,
    backLabel: 'Chọn không gian giao việc',
    navSection: backState?.navSection ?? 'tasks',
    backState: location.state,
  };

  return (
    <div className="tsk-page">
      <nav className="app-breadcrumb-bar" aria-label="Đường dẫn điều hướng">
        <Link className="app-back" to={backTo} state={backState?.backState}>
          ← {backLabel}
        </Link>
        <span className="app-breadcrumb-trail">
          <span>{backLabel}</span>
          <span aria-hidden="true">›</span>
          <strong>Giao việc mới (Bước 1/2: Chọn không gian)</strong>
        </span>
      </nav>

      <section className="app-card app-stack" aria-label="Chọn workspace để giao việc">
        <div>
          <h2 className="app-section-title" style={{ marginBottom: 4 }}>
            Chọn không gian làm việc để giao việc
          </h2>
          <p className="app-muted" style={{ margin: 0, fontSize: 13.5 }}>
            Công việc luôn gắn với một không gian làm việc cụ thể để phân quyền thành viên và thảo luận.
          </p>
        </div>

        {workspaces.loading && eligible.length === 0 && (
          <SkeletonList rows={4} label="Đang tải workspace…" />
        )}
        {Boolean(workspaces.error) && (
          <div role="alert">
            <p>
              {workspaces.error instanceof Error
                ? workspaces.error.message
                : 'Không thể tải workspace.'}
            </p>
            <button
              type="button"
              className="app-btn app-btn-secondary"
              onClick={workspaces.reload}
            >
              Tải lại
            </button>
          </div>
        )}
        {workspaces.page && eligible.length === 0 && !workspaces.page.next_cursor && (
          <div className="tsk-empty-card">
            <p style={{ margin: '0 0 10px' }}>
              {workspaces.page.items.length === 0
                ? 'Bạn chưa có không gian làm việc. Hãy tạo không gian và thêm thành viên để giao việc.'
                : 'Bạn chưa có quyền giao việc trong các không gian làm việc hiện có. Hãy liên hệ quản trị viên không gian.'}
            </p>
            <Link to="/app/workspaces" className="app-btn app-btn-primary app-btn-sm">
              <Desk20Regular aria-hidden="true" /> Quản lý không gian làm việc
            </Link>
          </div>
        )}
        {eligible.length > 0 && (
          <ul className="app-row-list">
            {eligible.map((workspace) => (
              <li className="app-row-item" key={workspace.id}>
                <div className="app-row-main">
                  <span className="app-avatar-circle" aria-hidden="true">
                    {initialOf(workspace.name)}
                  </span>
                  <div>
                    <Link
                      className="app-row-title"
                      to={taskFormPath(workspace.id)}
                      state={forwardState}
                    >
                      {workspace.name}
                    </Link>
                    <div className="app-row-sub">
                      Tạo công việc mới và chọn thành viên trong không gian này
                    </div>
                  </div>
                </div>
                <div className="app-toolbar">
                  <span className={roleChip(workspace.membership.role)}>
                    {roleLabel(workspace.membership.role)}
                  </span>
                  <Link
                    className="app-btn app-btn-primary app-btn-sm"
                    to={taskFormPath(workspace.id)}
                    state={forwardState}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <span>Chọn &amp; Giao việc</span>
                    <ArrowRight16Regular aria-hidden="true" />
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
        {workspaces.page?.next_cursor && (
          <button
            type="button"
            className="app-btn app-btn-secondary"
            disabled={workspaces.loadingMore}
            onClick={() => void workspaces.loadMore()}
          >
            Tải thêm
          </button>
        )}
      </section>
    </div>
  );
}
