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
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { listNotifications } from '../../features/apply-inbox/api';
import { eventLabel } from '../../features/apply-inbox/eventLabels';
import { useAuth } from '../../features/auth/useAuth';
import { listDrafts } from '../../features/document-filling/api';
import { listPendingPersonalImports } from '../../features/library/api';
import { listTemplates } from '../../features/template-authoring/api';
import { revisionSubmissionHref, submissionLinkState } from '../../features/submissions/assignmentLinks';
import type { DraftSummary } from '../../features/document-filling/types';
import { listMyAssignments } from '../../features/tasks/api';
import type { MyAssignmentItem } from '../../features/tasks/types';
import { listWorkspaces } from '../../features/workspaces/api';
import { initialOf } from '../../features/workspaces/components/initialOf';
import type { AssignmentStatus, NotificationView, Page, WorkspaceView } from '../../shared/api/contracts';
import { useDevPersonaRevision } from '../../shared/api/useDevPersonaRevision';
import { SkeletonList, StatusIndicator } from '../../shared/ui';
import type { NavBackState } from '../navigation';
import { PERSONAL_DOCUMENT_ENTRY, WORKSPACE_CREATE_ENTRY } from '../entryFragments';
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
const ASSIGNMENT_LIMIT = 50;

interface AssignmentLoad {
  personaRevision: number;
  page: Page<MyAssignmentItem> | null;
  status: 'loading' | 'ready' | 'error';
}

interface DashboardLoad {
  personaRevision: number;
  revision: number;
  notifications: Page<NotificationView> | null;
  workspaces: Page<WorkspaceView> | null;
  drafts: DraftSummary[] | null;
}

interface TemplateCheck {
  personaRevision: number;
  revision: number;
  status: 'empty' | 'has-content' | 'error';
}

function resultValue<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === 'fulfilled' ? result.value : null;
}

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
  const [assignmentLoad, setAssignmentLoad] = useState<AssignmentLoad | null>(null);
  const [assignmentRetry, setAssignmentRetry] = useState(0);
  const [dashboardRetry, setDashboardRetry] = useState(0);
  const [dashboard, setDashboard] = useState<DashboardLoad | null>(null);
  const [templateCheck, setTemplateCheck] = useState<TemplateCheck | null>(null);

  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      setAssignmentLoad((previous) => ({
        personaRevision,
        page: previous?.personaRevision === personaRevision ? previous.page : null,
        status: 'loading',
      }));
      void listMyAssignments({ limit: ASSIGNMENT_LIMIT }, request.signal)
        .then((page) => {
          if (request.signal.aborted) return;
          setAssignmentLoad({
            personaRevision,
            page: { ...page, items: prioritizeAssignments(page.items) },
            status: 'ready',
          });
        })
        .catch(() => {
          if (request.signal.aborted) return;
          setAssignmentLoad((previous) => ({
            personaRevision,
            page: previous?.personaRevision === personaRevision ? previous.page : null,
            status: 'error',
          }));
        });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [assignmentRetry, personaRevision]);

  useEffect(() => {
    const request = new AbortController();
    void Promise.allSettled([
      listNotifications({ limit: 4 }),
      listWorkspaces(null, request.signal),
      listDrafts(request.signal),
    ]).then(([notifications, workspaces, drafts]) => {
      if (request.signal.aborted) return;
      setDashboard({
        personaRevision,
        revision: dashboardRetry,
        notifications: resultValue(notifications),
        workspaces: resultValue(workspaces),
        drafts: resultValue(drafts),
      });
    });
    return () => request.abort();
  }, [dashboardRetry, personaRevision]);

  const currentDashboard = dashboard?.personaRevision === personaRevision && dashboard.revision === dashboardRetry
    ? dashboard : null;
  const loading = currentDashboard === null;
  const notifications = currentDashboard?.notifications?.items ?? [];
  const workspaces = currentDashboard?.workspaces?.items ?? [];
  const drafts = currentDashboard?.drafts ?? [];
  const dashboardError = currentDashboard !== null &&
    (!currentDashboard.notifications || !currentDashboard.workspaces || !currentDashboard.drafts);

  const currentAssignmentLoad = assignmentLoad?.personaRevision === personaRevision ? assignmentLoad : null;
  const assignmentPage = currentAssignmentLoad?.page ?? null;
  const assignmentLoading = !currentAssignmentLoad || currentAssignmentLoad.status === 'loading';
  const assignmentError = currentAssignmentLoad?.status === 'error';
  const assignments = assignmentPage?.items ?? [];
  const hasMoreAssignments = Boolean(assignmentPage?.next_cursor);

  const canCheckTemplates = currentAssignmentLoad?.status === 'ready' && !hasMoreAssignments &&
    assignments.length === 0 && currentDashboard?.notifications?.next_cursor === null &&
    notifications.length === 0 && currentDashboard.workspaces?.next_cursor === null &&
    workspaces.length === 0 && currentDashboard.drafts?.length === 0;

  useEffect(() => {
    if (!canCheckTemplates) return;
    const request = new AbortController();
    void Promise.all([listTemplates(request.signal), listPendingPersonalImports(request.signal)])
      .then(([templates, personalImports]) => {
        if (request.signal.aborted) return;
        setTemplateCheck({
          personaRevision, revision: dashboardRetry,
          status: templates.length || personalImports.length ? 'has-content' : 'empty',
        });
      })
      .catch(() => {
        if (!request.signal.aborted) {
          setTemplateCheck({ personaRevision, revision: dashboardRetry, status: 'error' });
        }
      });
    return () => request.abort();
  }, [canCheckTemplates, dashboardRetry, personaRevision]);

  const templateStatus = canCheckTemplates && templateCheck?.personaRevision === personaRevision &&
    templateCheck.revision === dashboardRetry ? templateCheck.status : null;
  const showGettingStarted = templateStatus === 'empty';

  const pendingCount = assignments.filter((item) =>
    ACTIONABLE_STATUSES.has(item.assignment.status),
  ).length;
  const overdueCount = assignments.filter((item) => item.assignment.overdue).length;
  const revisionCount = assignments.filter((item) => item.assignment.status === 'revision_needed').length;
  const hasUrgentAssignments = overdueCount > 0 || revisionCount > 0;

  const queueItems = assignments.filter(
    (item) =>
      item.task.status !== 'cancelled' && ACTIVE_QUEUE_STATUSES.has(item.assignment.status),
  );
  const hiddenHistoricalCount = assignments.length - queueItems.length;

  const greetingName = user?.display_name?.trim() || 'bạn';
  const canShowEmptyQueue = currentAssignmentLoad?.status === 'ready' && !hasMoreAssignments;
  const bannerTone =
    !assignmentError && hasUrgentAssignments ? ' is-urgent' : !assignmentError && pendingCount > 0 ? ' is-active' : '';
  const summary = showGettingStarted
    ? 'Bạn muốn bắt đầu bằng tài liệu cá nhân, mẫu biểu dùng lại hay công việc nhóm?'
    : assignmentLoading
      ? 'Đang tải danh sách công việc của bạn…'
      : assignmentError
        ? 'Chưa cập nhật được công việc. Bạn có thể thử lại ở hàng chờ.'
        : hasMoreAssignments
          ? 'Tổng quan hiển thị một phần công việc. Mở Việc của tôi để xem đầy đủ.'
          : hasUrgentAssignments
            ? `Bạn có ${overdueCount} việc quá hạn và ${revisionCount} việc cần sửa.`
            : pendingCount > 0
              ? `Bạn có ${pendingCount} việc được giao đang chờ hoàn thành.`
              : 'Không có việc quá hạn hay tồn đọng. Bạn có thể tạo biểu mẫu mới hoặc kiểm tra thông báo.';

  return (
    <div className="ov-root">
      <section className={`ov-banner${bannerTone}`} aria-label="Tóm tắt công việc hôm nay">
        <div className="ov-banner-copy">
          {!showGettingStarted && (
            <div className="ov-eyebrow">
              {assignmentLoading
                ? 'ĐANG TẢI CÔNG VIỆC'
                : assignmentError
                  ? 'CÔNG VIỆC CHƯA CẬP NHẬT'
                  : hasUrgentAssignments
                    ? 'CẦN ƯU TIÊN XỬ LÝ'
                    : pendingCount > 0 ? 'HÀNG CHỜ HÔM NAY' : 'SẴN SÀNG LÀM VIỆC'}
            </div>
          )}
          <h2 className="ov-headline">Xin chào, {greetingName}</h2>
          <p className="ov-summary">{summary}</p>
        </div>
        {showGettingStarted ? (
          <nav className="ov-banner-actions" aria-label="Bắt đầu với DocFill">
            <Link to={`/app/forms#${PERSONAL_DOCUMENT_ENTRY}`} className="app-btn app-btn-primary ov-action-btn">
              <DocumentEdit20Regular aria-hidden="true" />
              Soạn văn bản cá nhân
            </Link>
            <Link to="/app/forms/new" state={OVERVIEW_BACK_STATE} className="app-btn app-btn-secondary ov-action-btn">
              <DocumentAdd20Regular aria-hidden="true" />
              Tạo Mẫu biểu
            </Link>
            <Link to={`/app/workspaces#${WORKSPACE_CREATE_ENTRY}`} className="app-btn app-btn-secondary ov-action-btn">
              <Desk20Regular aria-hidden="true" />
              Lập Không gian làm việc
            </Link>
          </nav>
        ) : (
          <div className="ov-banner-actions">
            <Link
              to="/app/forms/new"
              className={`app-btn ${canShowEmptyQueue && !dashboardError && templateStatus !== 'error' && pendingCount === 0 && !hasUrgentAssignments ? 'app-btn-primary' : 'app-btn-secondary'} ov-action-btn`}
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
        )}
      </section>

      <section className="ov-kpi-grid" aria-label="Số liệu nhanh" aria-describedby={hasMoreAssignments || assignmentError ? 'ov-assignment-kpi-note' : undefined}>
        <Link to="/app/tasks" className="ov-kpi-card ov-kpi-card--primary">
          <div className="ov-kpi-top">
            <span className="ov-kpi-icon ov-kpi-icon--info" aria-hidden="true">
              <ClipboardTaskListLtr20Regular />
            </span>
            <ArrowRight16Regular className="ov-kpi-arrow" aria-hidden="true" />
          </div>
          <div className="ov-kpi-value">{assignmentPage ? pendingCount : '—'}</div>
          <div className="ov-kpi-label">Việc cần xử lý</div>
        </Link>

        <Link
          to="/app/tasks?overdue=1"
          className={`ov-kpi-card${overdueCount > 0 ? ' ov-kpi-card--danger' : ''}`}
        >
          <div className="ov-kpi-top">
            <span
              className={`ov-kpi-icon ${overdueCount > 0 ? 'ov-kpi-icon--danger' : 'ov-kpi-icon--neutral'}`}
              aria-hidden="true"
            >
              <AlertUrgent20Regular />
            </span>
            <ArrowRight16Regular className="ov-kpi-arrow" aria-hidden="true" />
          </div>
          <div className={`ov-kpi-value${overdueCount > 0 ? ' is-danger' : ''}`}>{assignmentPage ? overdueCount : '—'}</div>
          <div className="ov-kpi-label">Quá hạn</div>
        </Link>

        <Link
          to="/app/tasks?status=revision_needed"
          className={`ov-kpi-card${revisionCount > 0 ? ' ov-kpi-card--danger' : ''}`}
        >
          <div className="ov-kpi-top">
            <span className={`ov-kpi-icon ${revisionCount > 0 ? 'ov-kpi-icon--danger' : 'ov-kpi-icon--neutral'}`} aria-hidden="true">
              <DocumentEdit20Regular />
            </span>
            <ArrowRight16Regular className="ov-kpi-arrow" aria-hidden="true" />
          </div>
          <div className={`ov-kpi-value${revisionCount > 0 ? ' is-danger' : ''}`}>{assignmentPage ? revisionCount : '—'}</div>
          <div className="ov-kpi-label">Cần sửa</div>
        </Link>

        <Link to="/app/forms" className="ov-kpi-card">
          <div className="ov-kpi-top">
            <span className="ov-kpi-icon ov-kpi-icon--amber" aria-hidden="true">
              <DocumentEdit20Regular />
            </span>
            <ArrowRight16Regular className="ov-kpi-arrow" aria-hidden="true" />
          </div>
          <div className="ov-kpi-value">{currentDashboard?.drafts ? drafts.length : '—'}</div>
          <div className="ov-kpi-label">Bản nháp cá nhân</div>
        </Link>

        <Link to="/app/workspaces" className="ov-kpi-card">
          <div className="ov-kpi-top">
            <span className="ov-kpi-icon ov-kpi-icon--success" aria-hidden="true">
              <Desk20Regular />
            </span>
            <ArrowRight16Regular className="ov-kpi-arrow" aria-hidden="true" />
          </div>
          <div className="ov-kpi-value">{currentDashboard?.workspaces ? `${workspaces.length}${currentDashboard.workspaces.next_cursor ? '+' : ''}` : '—'}</div>
          <div className="ov-kpi-label">Không gian hoạt động</div>
        </Link>
      </section>
      {(hasMoreAssignments || assignmentError) && (
        <p className="ov-summary" id="ov-assignment-kpi-note">
          {assignmentError && (assignmentPage ? 'Đang hiển thị số liệu công việc từ lần tải trước. ' : 'Chưa có số liệu công việc. ')}
          {hasMoreAssignments && `Số liệu công việc tính trên ${assignments.length} mục đã tải. Còn trang tiếp theo trong Việc của tôi.`}
        </p>
      )}

      {(dashboardError || templateStatus === 'error') && (
        <div className="ov-panel" role="alert">
          <div className="ov-empty">
            <p>{dashboardError ? 'Chưa tải được một phần dữ liệu Tổng quan.' : 'Chưa kiểm tra được các mẫu biểu và tài liệu đang chuẩn bị.'}</p>
            <button
              type="button"
              className="app-btn app-btn-secondary"
              onClick={() => {
                setDashboardRetry((count) => count + 1);
                if (!assignmentError) setAssignmentRetry((count) => count + 1);
              }}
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

          {assignmentError && (
            <div className="ov-empty" role="alert">
              <p>Chưa tải được công việc của bạn.{assignmentPage ? ' Số liệu đang hiển thị là từ lần tải trước.' : ''}</p>
              <button
                type="button"
                className="app-btn app-btn-secondary app-btn-sm"
                onClick={() => setAssignmentRetry((count) => count + 1)}
              >
                Thử lại
              </button>
            </div>
          )}
          {assignmentLoading && assignments.length === 0 ? (
            <SkeletonList rows={4} label="Đang tải danh sách công việc…" />
          ) : queueItems.length === 0 && (assignmentError || assignmentLoading) ? null
          : hasMoreAssignments && queueItems.length === 0 ? (
            <div className="ov-empty">
              <p>Chưa thấy việc đang mở trong các mục đã tải.</p>
              <Link to="/app/tasks" className="ov-panel-link">Xem tất cả việc →</Link>
            </div>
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
                  const revisionHref = revisionSubmissionHref(assignment);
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
                        {revisionHref && (
                          <Link className="app-btn app-btn-secondary app-btn-sm" to={revisionHref} state={submissionLinkState(OVERVIEW_BACK_STATE)}>
                            Xem yêu cầu sửa
                          </Link>
                        )}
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
            {loading ? (
              <SkeletonList rows={2} label="Đang tải thông báo…" />
            ) : !currentDashboard?.notifications ? (
              <p className="ov-empty">Chưa tải được thông báo.</p>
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
            {loading ? (
              <SkeletonList rows={2} label="Đang tải bản nháp…" />
            ) : !currentDashboard?.drafts ? (
              <p className="ov-empty">Chưa tải được bản nháp cá nhân.</p>
            ) : drafts.length === 0 ? (
              <div className="ov-empty">
                <p>Chưa có bản nháp cá nhân nào.</p>
              </div>
            ) : (
              <ul className="ov-list">
                {drafts.slice(0, 4).map((draft) => (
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
            {loading ? (
              <SkeletonList rows={2} label="Đang tải không gian làm việc…" />
            ) : !currentDashboard?.workspaces ? (
              <p className="ov-empty">Chưa tải được không gian làm việc.</p>
            ) : workspaces.length === 0 ? (
              <div className="ov-empty">
                <p>{currentDashboard.workspaces.next_cursor
                  ? 'Chưa thấy không gian làm việc trong trang đã tải.'
                  : 'Bạn chưa tham gia không gian làm việc nào.'}</p>
              </div>
            ) : (
              <div className="ov-ws-list">
                {workspaces.slice(0, 6).map((ws) => (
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
