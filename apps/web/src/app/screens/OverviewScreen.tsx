import {
  AlertUrgent20Regular,
  ArrowRight16Regular,
  CheckmarkCircle20Regular,
  ClipboardTaskListLtr20Regular,
  Desk20Regular,
  DocumentAdd20Regular,
  DocumentEdit20Regular,
  DocumentText20Regular,
  Library20Regular,
  MailInbox20Regular,
  Send20Regular,
} from '@fluentui/react-icons';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { listNotifications } from '../../features/apply-inbox/api';
import { eventLabel } from '../../features/apply-inbox/eventLabels';
import { useAuth } from '../../features/auth/useAuth';
import { listDrafts } from '../../features/document-filling/api';
import type { DraftSummary } from '../../features/document-filling/types';
import { listMyAssignments } from '../../features/tasks/api';
import type { MyAssignmentItem } from '../../features/tasks/types';
import { listWorkspaces } from '../../features/workspaces/api';
import { initialOf } from '../../features/workspaces/components/initialOf';
import type { AssignmentStatus, NotificationView, WorkspaceView } from '../../shared/api/contracts';
import { useDevPersonaRevision } from '../../shared/api/useDevPersonaRevision';
import { SkeletonList, StatusIndicator } from '../../shared/ui';
import type { NavBackState } from '../navigation';
import './OverviewScreen.css';

const STATUS_LABEL: Record<AssignmentStatus, string> = {
  assigned: 'Mới giao',
  in_progress: 'Đang làm',
  submitted: 'Đã nộp',
  approved: 'Đã duyệt',
  revision_needed: 'Cần sửa',
  cancelled: 'Đã hủy',
};

const ACTIONABLE_STATUSES = new Set<AssignmentStatus>(['assigned', 'in_progress', 'revision_needed']);
const ACTIVE_QUEUE_STATUSES = new Set<AssignmentStatus>([
  'assigned',
  'in_progress',
  'revision_needed',
  'submitted',
]);

const OVERVIEW_BACK_STATE: NavBackState = {
  backTo: '/app/overview',
  backLabel: 'Tổng quan',
  navSection: 'overview',
};

function prioritizeAssignments(items: MyAssignmentItem[]): MyAssignmentItem[] {
  return [...items].sort((left, right) => {
    if (left.assignment.overdue !== right.assignment.overdue) {
      return left.assignment.overdue ? -1 : 1;
    }
    const leftRevision = left.assignment.status === 'revision_needed';
    const rightRevision = right.assignment.status === 'revision_needed';
    if (leftRevision !== rightRevision) return leftRevision ? -1 : 1;

    const leftActionable = ACTIONABLE_STATUSES.has(left.assignment.status);
    const rightActionable = ACTIONABLE_STATUSES.has(right.assignment.status);
    if (leftActionable !== rightActionable) return leftActionable ? -1 : 1;

    return Date.parse(right.assignment.updated_at) - Date.parse(left.assignment.updated_at);
  });
}

function formatDue(dueAt: string | null): string {
  if (!dueAt) return 'Không giới hạn hạn nộp';
  return `Hạn ${new Date(dueAt).toLocaleDateString('vi-VN')}`;
}

function workspaceRoleTag(ws: WorkspaceView): string {
  if (ws.membership.role === 'admin') return 'Quản trị viên';
  if (ws.capabilities.can_assign) return 'Được giao việc';
  return 'Thành viên';
}

export function OverviewScreen() {
  const { user } = useAuth();
  const personaRevision = useDevPersonaRevision();
  const [assignments, setAssignments] = useState<MyAssignmentItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationView[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceView[]>([]);
  const [totalWorkspaces, setTotalWorkspaces] = useState(0);
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);
  const [totalDrafts, setTotalDrafts] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    const [asgnRes, notifRes, wsRes, draftRes] = await Promise.allSettled([
      listMyAssignments({ limit: 50 }),
      listNotifications({ limit: 4 }),
      listWorkspaces(null),
      listDrafts(),
    ]);

    if (asgnRes.status === 'fulfilled') {
      setAssignments(prioritizeAssignments(asgnRes.value.items));
    }
    if (notifRes.status === 'fulfilled') {
      setNotifications(notifRes.value.items);
    }
    if (wsRes.status === 'fulfilled') {
      setTotalWorkspaces(wsRes.value.items.length);
      setWorkspaces(wsRes.value.items.slice(0, 6));
    }
    if (draftRes.status === 'fulfilled') {
      setTotalDrafts(draftRes.value.length);
      setDrafts(draftRes.value.slice(0, 4));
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
  }, [loadDashboard, personaRevision]);

  const pendingCount = assignments.filter((item) =>
    ACTIONABLE_STATUSES.has(item.assignment.status),
  ).length;
  const overdueCount = assignments.filter((item) => item.assignment.overdue).length;
  const urgentCount = assignments.filter(
    (item) => item.assignment.overdue || item.assignment.status === 'revision_needed',
  ).length;

  const queueItems = assignments.filter(
    (item) =>
      item.task.status !== 'cancelled' && ACTIVE_QUEUE_STATUSES.has(item.assignment.status),
  );
  const hiddenHistoricalCount = assignments.length - queueItems.length;

  const greetingName = user?.display_name?.trim() || 'bạn';
  const bannerTone =
    !loading && urgentCount > 0 ? ' is-urgent' : !loading && pendingCount > 0 ? ' is-active' : '';

  return (
    <div className="ov-root">
      <section className={`ov-banner${bannerTone}`} aria-label="Tóm tắt công việc hôm nay">
        <div className="ov-banner-copy">
          <div className="ov-eyebrow">
            {loading
              ? 'ĐANG TẢI TỔNG QUAN'
              : urgentCount > 0
                ? 'CẦN ƯU TIÊN XỬ LÝ'
                : pendingCount > 0
                  ? 'HÀNG CHỜ HÔM NAY'
                  : 'SẴN SÀNG LÀM VIỆC'}
          </div>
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
          <Link
            to="/app/forms/new"
            className={`app-btn ${!loading && pendingCount === 0 ? 'app-btn-primary' : 'app-btn-secondary'} ov-action-btn`}
          >
            <DocumentAdd20Regular aria-hidden="true" />
            <span>Tạo biểu mẫu mới</span>
          </Link>
          <Link
            to="/app/tasks/assign"
            state={OVERVIEW_BACK_STATE}
            className="app-btn app-btn-secondary ov-action-btn"
          >
            <Send20Regular aria-hidden="true" />
            <span>Giao việc mới</span>
          </Link>
          <Link to="/app/forms" className="app-btn app-btn-secondary ov-action-btn">
            <Library20Regular aria-hidden="true" />
            <span>Thư viện mẫu</span>
          </Link>
        </div>
      </section>

      <section className="ov-kpi-grid" aria-label="Số liệu nhanh">
        <Link to="/app/tasks" className="ov-kpi-card ov-kpi-card--primary">
          <div className="ov-kpi-top">
            <span className="ov-kpi-icon ov-kpi-icon--info" aria-hidden="true">
              <ClipboardTaskListLtr20Regular />
            </span>
            <ArrowRight16Regular className="ov-kpi-arrow" aria-hidden="true" />
          </div>
          <div className="ov-kpi-value">{pendingCount}</div>
          <div className="ov-kpi-label">Việc cần xử lý</div>
        </Link>

        <Link
          to="/app/tasks?overdue=1"
          className={`ov-kpi-card${urgentCount > 0 ? ' ov-kpi-card--danger' : ''}`}
        >
          <div className="ov-kpi-top">
            <span
              className={`ov-kpi-icon ${urgentCount > 0 ? 'ov-kpi-icon--danger' : 'ov-kpi-icon--neutral'}`}
              aria-hidden="true"
            >
              <AlertUrgent20Regular />
            </span>
            <ArrowRight16Regular className="ov-kpi-arrow" aria-hidden="true" />
          </div>
          <div className={`ov-kpi-value${urgentCount > 0 ? ' is-danger' : ''}`}>{urgentCount}</div>
          <div className="ov-kpi-label">Quá hạn / Cần sửa</div>
        </Link>

        <Link to="/app/forms" className="ov-kpi-card">
          <div className="ov-kpi-top">
            <span className="ov-kpi-icon ov-kpi-icon--amber" aria-hidden="true">
              <DocumentEdit20Regular />
            </span>
            <ArrowRight16Regular className="ov-kpi-arrow" aria-hidden="true" />
          </div>
          <div className="ov-kpi-value">{totalDrafts}</div>
          <div className="ov-kpi-label">Bản nháp cá nhân</div>
        </Link>

        <Link to="/app/workspaces" className="ov-kpi-card">
          <div className="ov-kpi-top">
            <span className="ov-kpi-icon ov-kpi-icon--success" aria-hidden="true">
              <Desk20Regular />
            </span>
            <ArrowRight16Regular className="ov-kpi-arrow" aria-hidden="true" />
          </div>
          <div className="ov-kpi-value">{totalWorkspaces}</div>
          <div className="ov-kpi-label">Không gian hoạt động</div>
        </Link>
      </section>

      {loadFailed && (
        <div className="ov-panel" role="alert">
          <div className="ov-empty">
            <p>Không tải được dữ liệu tổng quan từ máy chủ.</p>
            <button
              type="button"
              className="app-btn app-btn-secondary"
              onClick={() => void loadDashboard()}
            >
              Thử lại
            </button>
          </div>
        </div>
      )}

      <div className="ov-grid">
        <section className="ov-panel ov-panel--queue" aria-label="Hàng chờ xử lý">
          <div className="ov-panel-head">
            <div className="ov-panel-title-wrap">
              <span className="ov-panel-icon ov-panel-icon--info" aria-hidden="true">
                <ClipboardTaskListLtr20Regular />
              </span>
              <div>
                <h3 className="ov-panel-title">Hàng chờ xử lý</h3>
                <p className="ov-panel-sub">Các phân công đang cần bạn điền, chỉnh sửa hoặc theo dõi duyệt</p>
              </div>
            </div>
            <Link to="/app/tasks" className="ov-panel-link">
              Xem tất cả việc →
            </Link>
          </div>

          {loading && assignments.length === 0 ? (
            <SkeletonList rows={4} label="Đang tải danh sách công việc…" />
          ) : assignments.length === 0 ? (
            <div className="ov-empty">
              <p>Chưa có công việc nào được giao cho bạn.</p>
              <Link to="/app/workspaces" className="ov-panel-link">
                Mở không gian làm việc →
              </Link>
            </div>
          ) : queueItems.length === 0 ? (
            <div className="ov-empty ov-empty--clear">
              <span className="ov-clear-icon" aria-hidden="true">
                <CheckmarkCircle20Regular />
              </span>
              <div>
                <p className="ov-clear-title">Bạn đã xử lý xong tất cả công việc đang mở.</p>
                <Link to="/app/tasks" className="ov-panel-link">
                  Xem lịch sử {hiddenHistoricalCount} việc đã đóng hoặc đã hủy →
                </Link>
              </div>
            </div>
          ) : (
            <>
              <ul className="ov-list">
                {queueItems.slice(0, 6).map(({ task, assignment }) => {
                  const isUrgent =
                    assignment.overdue || assignment.status === 'revision_needed';
                  const isActionable = ACTIONABLE_STATUSES.has(assignment.status);
                  return (
                    <li
                      key={assignment.id}
                      className={`ov-row${isUrgent ? ' is-urgent' : isActionable ? ' is-actionable' : ''}`}
                    >
                      <div className="ov-row-main">
                        <div className="ov-row-title-line">
                          <Link
                            to={`/app/tasks/${task.id}`}
                            state={OVERVIEW_BACK_STATE}
                            className="ov-row-title"
                          >
                            {task.title}
                          </Link>
                          {task.kind === 'subtask' && (
                            <span className="ov-kind-chip">Việc con</span>
                          )}
                        </div>
                        <div className="ov-row-meta">
                          <span className="ov-meta-strong">{task.workspace_name}</span>
                          <span>·</span>
                          <span>{task.template_name}</span>
                          <span>·</span>
                          <span className={assignment.overdue ? 'ov-due-urgent' : undefined}>
                            {formatDue(task.due_at)}
                          </span>
                        </div>
                      </div>
                      <div className="ov-row-actions">
                        <StatusIndicator
                          status={assignment.overdue ? 'overdue' : assignment.status}
                          label={
                            assignment.overdue ? 'Quá hạn' : STATUS_LABEL[assignment.status]
                          }
                        />
                        {isActionable && assignment.draft_id !== null ? (
                          <Link
                            to={`/app/drafts/${assignment.draft_id}`}
                            state={OVERVIEW_BACK_STATE}
                            className="app-btn app-btn-primary app-btn-sm"
                          >
                            Điền biểu mẫu
                          </Link>
                        ) : (
                          <Link
                            to={`/app/tasks/${task.id}`}
                            state={OVERVIEW_BACK_STATE}
                            className="app-btn app-btn-secondary app-btn-sm"
                          >
                            Chi tiết
                          </Link>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {hiddenHistoricalCount > 0 && (
                <div className="ov-panel-foot">
                  <span>
                    Đã ẩn {hiddenHistoricalCount} việc đã hoàn tất hoặc đã hủy khỏi hàng chờ.
                  </span>
                  <Link to="/app/tasks" className="ov-panel-link">
                    Xem lịch sử
                  </Link>
                </div>
              )}
            </>
          )}
        </section>

        <aside className="ov-rail" aria-label="Thông báo và bản nháp cá nhân">
          <section className="ov-panel" aria-label="Thông báo gần đây">
            <div className="ov-panel-head">
              <div className="ov-panel-title-wrap">
                <span className="ov-panel-icon ov-panel-icon--neutral" aria-hidden="true">
                  <MailInbox20Regular />
                </span>
                <h3 className="ov-panel-title">Thông báo gần đây</h3>
              </div>
              <Link to="/app/inbox" className="ov-panel-link">
                Mở hộp thư
              </Link>
            </div>
            {loading && notifications.length === 0 ? (
              <SkeletonList rows={2} label="Đang tải thông báo…" />
            ) : notifications.length === 0 ? (
              <div className="ov-empty">
                <p>Chưa có thông báo mới.</p>
              </div>
            ) : (
              <ul className="ov-list">
                {notifications.map((item) => (
                  <li key={item.id} className="ov-row ov-row--compact">
                    <div className="ov-row-main">
                      <div className="ov-notif-tag">{eventLabel(item.event_type)}</div>
                      <Link
                        to={item.href}
                        state={OVERVIEW_BACK_STATE}
                        className="ov-row-title"
                      >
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
              <div className="ov-panel-title-wrap">
                <span className="ov-panel-icon ov-panel-icon--amber" aria-hidden="true">
                  <DocumentText20Regular />
                </span>
                <h3 className="ov-panel-title">Bản nháp cá nhân</h3>
              </div>
              <Link to="/app/forms" className="ov-panel-link">
                Quản lý
              </Link>
            </div>
            {loading && drafts.length === 0 ? (
              <SkeletonList rows={2} label="Đang tải bản nháp…" />
            ) : drafts.length === 0 ? (
              <div className="ov-empty">
                <p>Chưa có bản nháp cá nhân nào.</p>
              </div>
            ) : (
              <ul className="ov-list">
                {drafts.map((draft) => (
                  <li key={draft.id} className="ov-row ov-row--compact">
                    <div className="ov-row-main">
                      <Link
                        to={`/app/drafts/${draft.id}`}
                        state={OVERVIEW_BACK_STATE}
                        className="ov-row-title"
                      >
                        {draft.title}
                      </Link>
                      <div className="ov-row-meta">
                        {draft.template_name && <span>{draft.template_name} · </span>}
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
              <div className="ov-panel-title-wrap">
                <span className="ov-panel-icon ov-panel-icon--success" aria-hidden="true">
                  <Desk20Regular />
                </span>
                <h3 className="ov-panel-title">Không gian làm việc</h3>
              </div>
              <Link to="/app/workspaces" className="ov-panel-link">
                Tất cả
              </Link>
            </div>
            {workspaces.length === 0 && !loading ? (
              <div className="ov-empty">
                <p>Bạn chưa tham gia không gian làm việc nào.</p>
              </div>
            ) : (
              <div className="ov-ws-list">
                {workspaces.map((ws) => (
                  <Link
                    key={ws.id}
                    to={`/app/workspaces/${ws.id}`}
                    className="ov-ws-card"
                  >
                    <span className="ov-ws-avatar" aria-hidden="true">
                      {initialOf(ws.name)}
                    </span>
                    <span className="ov-ws-name">{ws.name}</span>
                    <span className="ov-ws-role" aria-hidden="true">
                      {workspaceRoleTag(ws)}
                    </span>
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
