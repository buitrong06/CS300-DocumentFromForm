import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { listNotifications } from '../../features/apply-inbox/api';
import { useAuth } from '../../features/auth/useAuth';
import { listDrafts } from '../../features/document-filling/api';
import type { DraftSummary } from '../../features/document-filling/types';
import { listMyAssignments } from '../../features/tasks/api';
import type { MyAssignmentItem } from '../../features/tasks/types';
import { listWorkspaces } from '../../features/workspaces/api';
import type { AssignmentStatus, NotificationView, WorkspaceView } from '../../shared/api/contracts';
import { SkeletonList, StatusIndicator } from '../../shared/ui';
import './OverviewScreen.css';

const STATUS_LABEL: Record<AssignmentStatus, string> = {
  assigned: 'Mới giao',
  in_progress: 'Đang làm',
  submitted: 'Đã nộp',
  approved: 'Đã duyệt',
  revision_needed: 'Cần sửa',
  cancelled: 'Đã hủy',
};

const PENDING_STATUSES = new Set<AssignmentStatus>(['assigned', 'in_progress', 'revision_needed']);

function prioritizeAssignments(items: MyAssignmentItem[]): MyAssignmentItem[] {
  return [...items].sort((left, right) => {
    if (left.assignment.overdue !== right.assignment.overdue) {
      return left.assignment.overdue ? -1 : 1;
    }
    const leftPending = PENDING_STATUSES.has(left.assignment.status);
    const rightPending = PENDING_STATUSES.has(right.assignment.status);
    if (leftPending !== rightPending) return leftPending ? -1 : 1;
    return Date.parse(right.assignment.updated_at) - Date.parse(left.assignment.updated_at);
  });
}

function formatDue(dueAt: string | null): string {
  if (!dueAt) return 'Không giới hạn hạn nộp';
  return `Hạn ${new Date(dueAt).toLocaleDateString('vi-VN')}`;
}

export function OverviewScreen() {
  const { user } = useAuth();
  const [assignments, setAssignments] = useState<MyAssignmentItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationView[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceView[]>([]);
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    const [asgnRes, notifRes, wsRes, draftRes] = await Promise.allSettled([
      listMyAssignments({ limit: 8 }),
      listNotifications({ limit: 4 }),
      listWorkspaces(null),
      listDrafts(),
    ]);

    if (asgnRes.status === 'fulfilled') setAssignments(prioritizeAssignments(asgnRes.value.items));
    if (notifRes.status === 'fulfilled') setNotifications(notifRes.value.items);
    if (wsRes.status === 'fulfilled') setWorkspaces(wsRes.value.items.slice(0, 6));
    if (draftRes.status === 'fulfilled') {
      setDrafts(draftRes.value.slice(0, 3));
    }

    const allFailed =
      asgnRes.status === 'rejected' &&
      notifRes.status === 'rejected' &&
      wsRes.status === 'rejected' &&
      draftRes.status === 'rejected';
    setLoadFailed(allFailed);
    setLoading(false);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadDashboard(), 0);
    return () => window.clearTimeout(timer);
  }, [loadDashboard]);

  const pendingCount = assignments.filter((item) => PENDING_STATUSES.has(item.assignment.status)).length;
  const overdueCount = assignments.filter((item) => item.assignment.overdue).length;
  const urgentCount = assignments.filter(
    (item) => item.assignment.overdue || item.assignment.status === 'revision_needed',
  ).length;
  const greetingName = user?.display_name?.trim() || 'bạn';

  return (
    <div className="ov-root">
      <section className="ov-banner" aria-label="Tóm tắt công việc hôm nay">
        <div className="ov-banner-copy">
          <h2 className="ov-headline">Xin chào, {greetingName}</h2>
          <p className="ov-summary">
            {loading
              ? 'Đang tổng hợp công việc và bản nháp của bạn…'
              : overdueCount > 0
                ? `Bạn có ${pendingCount} việc cần xử lý, trong đó ${overdueCount} việc đã quá hạn.`
                : pendingCount > 0
                  ? `Bạn có ${pendingCount} việc được giao đang chờ hoàn thành.`
                  : 'Không có việc quá hạn hay tồn đọng. Bạn có thể tạo biểu mẫu mới hoặc kiểm tra thông báo.'}
          </p>
        </div>
        <div className="ov-banner-actions">
          <Link to="/app/forms/new" className="app-btn app-btn-primary">
            Tạo biểu mẫu mới
          </Link>
          <Link to="/app/tasks/assign" className="app-btn app-btn-secondary">
            Giao việc mới
          </Link>
          <Link to="/app/forms" className="app-btn app-btn-secondary">
            Thư viện mẫu
          </Link>
        </div>
      </section>

      <section className="ov-kpi-grid" aria-label="Số liệu nhanh">
        <div className="ov-kpi-card">
          <div className="ov-kpi-value">{pendingCount}</div>
          <div className="ov-kpi-label">Việc cần xử lý</div>
        </div>
        <div className="ov-kpi-card">
          <div className={`ov-kpi-value${urgentCount > 0 ? ' is-danger' : ''}`}>{urgentCount}</div>
          <div className="ov-kpi-label">Quá hạn / Cần sửa</div>
        </div>
        <div className="ov-kpi-card">
          <div className="ov-kpi-value">{drafts.length}</div>
          <div className="ov-kpi-label">Bản nháp gần đây</div>
        </div>
        <div className="ov-kpi-card">
          <div className="ov-kpi-value">{workspaces.length}</div>
          <div className="ov-kpi-label">Không gian hoạt động</div>
        </div>
      </section>

      {loadFailed && (
        <div className="ov-panel" role="alert">
          <div className="ov-empty">
            <p>Không tải được dữ liệu tổng quan từ máy chủ.</p>
            <button type="button" className="app-btn app-btn-secondary" onClick={() => void loadDashboard()}>
              Thử lại
            </button>
          </div>
        </div>
      )}

      <div className="ov-grid">
        <section className="ov-panel" aria-label="Hàng chờ xử lý">
          <div className="ov-panel-head">
            <h3 className="ov-panel-title">Hàng chờ xử lý</h3>
            <Link to="/app/tasks" className="ov-panel-link">
              Xem tất cả việc
            </Link>
          </div>

          {loading ? (
            <SkeletonList rows={4} label="Đang tải danh sách công việc…" />
          ) : assignments.length === 0 ? (
            <div className="ov-empty">
              <p>Chưa có công việc nào được giao cho bạn.</p>
              <Link to="/app/workspaces" className="ov-panel-link">
                Mở không gian làm việc
              </Link>
            </div>
          ) : (
            <ul className="ov-list">
              {assignments.slice(0, 5).map(({ task, assignment }) => (
                <li key={assignment.id} className="ov-row">
                  <div className="ov-row-main">
                    <Link to={`/app/tasks/${task.id}`} className="ov-row-title">
                      {task.title}
                    </Link>
                    <div className="ov-row-meta">
                      <span>{task.workspace_name}</span>
                      <span>{formatDue(task.due_at)}</span>
                    </div>
                  </div>
                  <div className="ov-row-actions">
                    <StatusIndicator
                      status={assignment.overdue ? 'overdue' : assignment.status}
                      label={assignment.overdue ? 'Quá hạn' : STATUS_LABEL[assignment.status]}
                    />
                    {assignment.draft_id !== null ? (
                      <Link to={`/app/drafts/${assignment.draft_id}`} className="app-btn app-btn-secondary">
                        Điền biểu mẫu
                      </Link>
                    ) : (
                      <Link to={`/app/tasks/${task.id}`} className="app-btn app-btn-secondary">
                        Chi tiết
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside className="ov-rail" aria-label="Thông báo và bản nháp cá nhân">
          <section className="ov-panel" aria-label="Thông báo gần đây">
            <div className="ov-panel-head">
              <h3 className="ov-panel-title">Thông báo gần đây</h3>
              <Link to="/app/inbox" className="ov-panel-link">
                Mở hộp thư
              </Link>
            </div>
            {loading ? (
              <SkeletonList rows={2} label="Đang tải thông báo…" />
            ) : notifications.length === 0 ? (
              <div className="ov-empty">
                <p>Chưa có thông báo mới.</p>
              </div>
            ) : (
              <ul className="ov-list">
                {notifications.map((item) => (
                  <li key={item.id} className="ov-row">
                    <div className="ov-row-main">
                      <Link to={item.href} className="ov-row-title">
                        {item.title}
                      </Link>
                      <div className="ov-row-meta">
                        <time dateTime={item.occurred_at}>
                          {new Date(item.occurred_at).toLocaleString('vi-VN')}
                        </time>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="ov-panel" aria-label="Bản nháp cá nhân">
            <div className="ov-panel-head">
              <h3 className="ov-panel-title">Bản nháp cá nhân</h3>
              <Link to="/app/forms" className="ov-panel-link">
                Quản lý
              </Link>
            </div>
            {loading ? (
              <SkeletonList rows={2} label="Đang tải bản nháp…" />
            ) : drafts.length === 0 ? (
              <div className="ov-empty">
                <p>Chưa có bản nháp cá nhân nào.</p>
              </div>
            ) : (
              <ul className="ov-list">
                {drafts.map((draft) => (
                  <li key={draft.id} className="ov-row">
                    <div className="ov-row-main">
                      <Link to={`/app/drafts/${draft.id}`} className="ov-row-title">
                        {draft.title}
                      </Link>
                      <div className="ov-row-meta">
                        <span>Phiên bản {draft.version}</span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="ov-panel" aria-label="Không gian làm việc">
            <div className="ov-panel-head">
              <h3 className="ov-panel-title">Không gian làm việc</h3>
              <Link to="/app/workspaces" className="ov-panel-link">
                Tất cả
              </Link>
            </div>
            {workspaces.length === 0 && !loading ? (
              <div className="ov-empty">
                <p>Bạn chưa tham gia không gian làm việc nào.</p>
              </div>
            ) : (
              <div className="ov-ws-pills">
                {workspaces.map((ws) => (
                  <Link key={ws.id} to={`/app/workspaces/${ws.id}`} className="ov-ws-pill">
                    {ws.name}
                  </Link>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
