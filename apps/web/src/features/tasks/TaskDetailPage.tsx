import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";

import { useDemoMode } from "../../app/demoMode";
import { readNavBackState, type NavBackState } from "../../app/navigation";
import { useAuth } from "../auth/useAuth";
import { MockBadge, MockNote } from "../../shared/demo/MockBadge";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { SkeletonDetail } from "../../shared/ui";

import type {
  AssignmentStatus,
  EntityId,
  TaskDetail,
  WorkspaceMemberView,
} from "../../shared/api/contracts";
import { ApplyTab } from "../apply-inbox/ApplyTab";
import { revisionSubmissionHref, submissionLinkState } from "../submissions/assignmentLinks";
import { SubmissionsTab } from "../submissions/SubmissionsTab";
import { SubtasksTab } from "../subtasks/SubtasksTab";
import { TaskDiscussion } from "../workspaces/TaskDiscussion";
import {
  cancelAssignment,
  cancelTask,
  getTaskDetail,
  getTaskProgress,
  listWorkspaceMembersForTask,
  reassignAssignment,
} from "./api";
import type { TaskProgressResponse } from "./types";
import "./taskScreens.css";

const ASSIGNMENT_STATUS_LABEL: Record<AssignmentStatus, string> = {
  assigned: "Mới giao",
  in_progress: "Đang làm",
  submitted: "Đã nộp",
  approved: "Đã duyệt",
  revision_needed: "Cần sửa",
  cancelled: "Đã hủy",
};

function statusToneClass(status: AssignmentStatus, overdue = false): string {
  if (overdue || status === "revision_needed" || status === "cancelled") {
    return "app-status app-status-red";
  }
  if (status === "approved") return "app-status app-status-green";
  return "app-status app-status-gray";
}

type TaskTab = "overview" | "submissions" | "subtasks" | "apply" | "discussion";

const TABS: Array<{ id: TaskTab; label: string }> = [
  { id: "overview", label: "Tổng quan" },
  { id: "submissions", label: "Bài nộp" },
  { id: "subtasks", label: "Việc con" },
  { id: "apply", label: "Tích hợp kết quả" },
  { id: "discussion", label: "Thảo luận" },
];

/** Owner: TV2 (TaskDetail shell, progress/cancel/reassign). Hosts tabs from TV1, TV3, TV4, TV5. */
export function TaskDetailPage() {
  const { taskId } = useParams();
  const { user } = useAuth();
  const personaRevision = useDevPersonaRevision();
  const demoMode = useDemoMode();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const parsedTaskId = Number(taskId);
  const backState = readNavBackState(location.state);
  const currentNavSection = backState?.navSection ?? "tasks";

  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [progress, setProgress] = useState<TaskProgressResponse | null>(null);
  const [members, setMembers] = useState<WorkspaceMemberView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const [reassignTargetId, setReassignTargetId] = useState<EntityId | null>(null);
  const [newAssigneeId, setNewAssigneeId] = useState<string>("");
  const [confirmCancel, setConfirmCancel] = useState<
    { kind: "task" } | { kind: "assignment"; assignmentId: EntityId } | null
  >(null);

  // Tabs follow the capability payload so non-participating admins only see Overview.
  const allowedTabs = TABS.filter((tab) => {
    if (tab.id === "overview") return true;
    if (!detail) return false;
    if (tab.id === "submissions") return detail.capabilities.can_view_submissions;
    if (tab.id === "subtasks") return detail.capabilities.can_create_subtask;
    if (tab.id === "apply") return detail.capabilities.can_apply;
    return detail.capabilities.can_view_discussion;
  });
  const activeTab: TaskTab = allowedTabs.some((item) => item.id === rawTab)
    ? (rawTab as TaskTab)
    : "overview";

  const loadData = useCallback(async () => {
    if (!Number.isInteger(parsedTaskId) || parsedTaskId <= 0) return;
    setError(null);
    try {
      const taskDetail = await getTaskDetail(parsedTaskId);
      setDetail(taskDetail);
      if (taskDetail.capabilities.can_view_progress) {
        const [prog, memberPage] = await Promise.all([
          getTaskProgress(parsedTaskId),
          listWorkspaceMembersForTask(taskDetail.task.workspace_id).catch(() => ({
            items: [],
            next_cursor: null,
          })),
        ]);
        setProgress(prog);
        setMembers(memberPage.items.filter((m) => m.is_active));
      } else {
        setProgress(null);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Không thể tải chi tiết công việc.");
    } finally {
      setLoading(false);
    }
  }, [parsedTaskId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadData(), 0);
    return () => window.clearTimeout(timer);
  }, [loadData, personaRevision]);

  const backToMyTasks = (
    <Link className="app-back" to={backState?.backTo ?? "/app/tasks"}>
      ← {backState?.backLabel ?? "Việc của tôi"}
    </Link>
  );

  if (!Number.isInteger(parsedTaskId) || parsedTaskId <= 0) {
    return (
      <section aria-label="Chi tiết công việc">
        {backToMyTasks}
        <p>Mã công việc không hợp lệ.</p>
      </section>
    );
  }

  if (loading && !detail) {
    return (
      <section aria-label="Chi tiết công việc">
        {backToMyTasks}
        <SkeletonDetail label="Đang tải chi tiết công việc…" />
      </section>
    );
  }

  if (error || !detail) {
    return (
      <section aria-label="Chi tiết công việc">
        {backToMyTasks}
        <p role="alert">{error ?? "Không tìm thấy công việc."}</p>
      </section>
    );
  }

  const handleCancelTask = async () => {
    setBusyAction(true);
    setActionError(null);
    try {
      await cancelTask(detail.task.id);
      setConfirmCancel(null);
      await loadData();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Không thể hủy công việc.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancelAssignment = async (assignmentId: EntityId) => {
    setBusyAction(true);
    setActionError(null);
    try {
      await cancelAssignment(assignmentId);
      setConfirmCancel(null);
      await loadData();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Không thể hủy phân công.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleReassignSubmit = async () => {
    if (!reassignTargetId || !newAssigneeId) return;
    setBusyAction(true);
    setActionError(null);
    try {
      await reassignAssignment(reassignTargetId, Number(newAssigneeId));
      setReassignTargetId(null);
      setNewAssigneeId("");
      await loadData();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Không thể giao lại phân công.");
    } finally {
      setBusyAction(false);
    }
  };

  const switchTab = (nextTab: TaskTab, extraParams?: Record<string, string>) => {
    const nextSearch: Record<string, string> = nextTab === "overview" ? {} : { tab: nextTab };
    if (extraParams) {
      Object.assign(nextSearch, extraParams);
    }
    setSearchParams(nextSearch, { state: location.state });
  };

  const taskReturnState: NavBackState = {
    backTo: `/app/tasks/${detail.task.id}`,
    backLabel: detail.task.title,
    navSection: currentNavSection,
    backState: location.state,
  };
  const revisionHref = detail.capabilities.can_view_submissions && detail.my_assignment
    ? revisionSubmissionHref(detail.my_assignment)
    : null;

  const roleSummary = (() => {
    const roles: string[] = [];
    if (detail.my_assignment) roles.push("Người thực hiện");
    if (detail.capabilities.can_cancel && detail.capabilities.can_view_submissions) {
      roles.push("Người giao / Điều phối");
    } else if (detail.capabilities.can_view_progress && !detail.my_assignment) {
      roles.push("Quản trị viên không gian");
    }
    return roles.join(" · ") || "Thành viên liên quan";
  })();

  return (
    <section className="tsk-detail-shell" aria-label="Chi tiết công việc">
      <nav className="app-breadcrumb-bar" aria-label="Đường dẫn điều hướng">
        {backToMyTasks}
        <span className="app-breadcrumb-trail">
          <Link to="/app/workspaces">Không gian làm việc</Link>
          <span aria-hidden="true">›</span>
          <Link to={`/app/workspaces/${detail.task.workspace_id}?tab=tasks`}>
            {detail.task.workspace_name}
          </Link>
          <span aria-hidden="true">›</span>
          <strong>
            {detail.task.kind === "subtask" ? `Việc con: ${detail.task.title}` : detail.task.title}
          </strong>
        </span>
      </nav>

      <div className="tsk-context-strip" aria-label="Ngữ cảnh vai trò và quy trình">
        <div className="tsk-context-badges">
          <span className="tsk-role-badge">Vai trò: {roleSummary}</span>
          <span className="tsk-kind-chip">
            {detail.task.kind === "subtask" ? "Việc con được chia" : "Công việc gốc"}
          </span>
        </div>
        <div className="tsk-workflow-hints">
          <span>Luồng thao tác:</span>
          {detail.my_assignment && detail.my_assignment.draft_id !== null && detail.task.status === "active" && detail.my_assignment.status !== "cancelled" && (
            <Link
              to={`/app/drafts/${detail.my_assignment.draft_id}`}
              state={taskReturnState}
              className="tsk-step-link"
            >
              1. Điền nháp &amp; Nộp
            </Link>
          )}
          {detail.capabilities.can_create_subtask && (
            <button
              type="button"
              className="tsk-step-btn"
              onClick={() => switchTab("subtasks")}
            >
              Chia việc con
            </button>
          )}
          {detail.capabilities.can_view_submissions && (
            <button
              type="button"
              className="tsk-step-btn"
              onClick={() => switchTab("submissions")}
            >
              Xem bài nộp
            </button>
          )}
          {detail.capabilities.can_apply && (
            <button
              type="button"
              className="tsk-step-btn"
              onClick={() => switchTab("apply")}
            >
              Tích hợp kết quả
            </button>
          )}
          {detail.capabilities.can_view_discussion && (
            <button
              type="button"
              className="tsk-step-btn"
              onClick={() => switchTab("discussion")}
            >
              Thảo luận
            </button>
          )}
        </div>
      </div>

      <div role="tablist" aria-label="Mục công việc" className="app-toolbar tsk-tabs">
        {allowedTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={
              activeTab === tab.id
                ? "app-btn app-btn-primary app-btn-sm"
                : "app-btn app-btn-ghost app-btn-sm"
            }
            onClick={() => switchTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {actionError && <p role="alert">{actionError}</p>}
      {demoMode && (
        <MockNote>
          Hủy việc và giao lại cần máy chủ thật, nên bị khóa trong chế độ dữ liệu minh hoạ.
        </MockNote>
      )}

      {activeTab === "overview" && (
        <div className="tsk-page">
          <div className="tsk-header-card">
            <div className="tsk-header-top">
              <div className="tsk-title-group">
                <h2>{detail.task.title}</h2>
                <span
                  className={
                    detail.task.status === "active"
                      ? "app-status app-status-green"
                      : "app-status app-status-red"
                  }
                >
                  {detail.task.status === "active" ? "Đang hoạt động" : "Đã hủy"}
                </span>
                {demoMode && <MockBadge />}
              </div>
              {detail.capabilities.can_cancel && (
                <button
                  type="button"
                  className="app-btn app-btn-danger-outline"
                  disabled={busyAction || demoMode}
                  onClick={() => setConfirmCancel({ kind: "task" })}
                >
                  Hủy công việc
                </button>
              )}
            </div>

            <dl className="tsk-meta-grid">
              <div className="tsk-meta-item">
                <dt>Không gian</dt>
                <dd>
                  <Link
                    to={`/app/workspaces/${detail.task.workspace_id}?tab=tasks`}
                    className="tsk-ws-link"
                  >
                    {detail.task.workspace_name}
                  </Link>
                </dd>
              </div>
              <div className="tsk-meta-item">
                <dt>Biểu mẫu</dt>
                <dd>{detail.task.template_name}</dd>
              </div>
              <div className="tsk-meta-item">
                <dt>Người giao</dt>
                <dd>{detail.assigner_display_name}</dd>
              </div>
              <div className="tsk-meta-item">
                <dt>Hạn hoàn thành</dt>
                <dd>
                  {detail.task.due_at
                    ? new Date(detail.task.due_at).toLocaleString("vi-VN")
                    : "Không giới hạn"}
                </dd>
              </div>
            </dl>

            {detail.instructions && (
              <p className="tsk-instructions">
                <strong>Hướng dẫn:</strong> {detail.instructions}
              </p>
            )}
          </div>

          {detail.my_assignment && (
            <div className={`tsk-my-card${detail.my_assignment.overdue ? " is-overdue" : ""}`}>
              <div>
                <h3>Phân công của tôi</h3>
                <div className="tsk-recipient-info">
                  <span
                    className={statusToneClass(
                      detail.my_assignment.status,
                      detail.my_assignment.overdue,
                    )}
                  >
                    {ASSIGNMENT_STATUS_LABEL[detail.my_assignment.status]}
                  </span>
                  {detail.my_assignment.overdue && (
                    <span className="app-status app-status-red">Quá hạn</span>
                  )}
                </div>
                {revisionHref && (
                  <Link className="app-btn app-btn-secondary app-btn-sm" to={revisionHref} state={submissionLinkState(taskReturnState)}>
                    Xem yêu cầu sửa
                  </Link>
                )}
              </div>
              {detail.my_assignment.draft_id !== null &&
                detail.task.status === "active" &&
                detail.my_assignment.status !== "cancelled" && (
                  <div className="app-toolbar">
                    {detail.capabilities.can_view_discussion &&
                      user?.id !== detail.assigner_id && (
                      <button
                        type="button"
                        className="app-btn app-btn-secondary"
                        onClick={() =>
                          switchTab("discussion", {
                            assignmentId: String(detail.my_assignment!.id),
                          })
                        }
                      >
                        Trao đổi riêng
                      </button>
                    )}
                    <Link
                      className="app-btn app-btn-primary"
                      to={`/app/drafts/${detail.my_assignment.draft_id}`}
                      state={taskReturnState}
                    >
                      Mở bản nháp
                    </Link>
                  </div>
                )}
            </div>
          )}

          {progress && (
            <div className="tsk-progress-card">
              <h3>Tiến độ thực hiện</h3>
              <div className="tsk-stat-line">
                <span className="tsk-stat-chip">
                  <strong>{progress.counts_by_status.assigned}</strong> Mới giao
                </span>
                <span className="tsk-stat-chip">
                  <strong>{progress.counts_by_status.in_progress}</strong> Đang làm
                </span>
                <span className="tsk-stat-chip">
                  <strong>{progress.counts_by_status.submitted}</strong> Đã nộp
                </span>
                <span className="tsk-stat-chip">
                  <strong>{progress.counts_by_status.approved}</strong> Đã duyệt
                </span>
                <span className="tsk-stat-chip">
                  <strong>{progress.counts_by_status.revision_needed}</strong> Cần sửa
                </span>
                <span className="tsk-stat-chip">
                  <strong>{progress.counts_by_status.cancelled}</strong> Đã hủy
                </span>
                <span
                  className={`tsk-stat-chip${progress.overdue_count > 0 ? " is-overdue" : ""}`}
                >
                  <strong>{progress.overdue_count}</strong> Quá hạn
                </span>
              </div>

              <ul className="app-row-list">
                {progress.assignments.map((item) => {
                  const canMutateRow =
                    detail.capabilities.can_cancel &&
                    item.status !== "approved" &&
                    item.status !== "cancelled";
                  return (
                    <li key={item.id} className="app-row-item">
                      <div className="tsk-recipient-row">
                        <div className="tsk-recipient-info">
                          <strong>{item.assignee_display_name}</strong>
                          <span className={statusToneClass(item.status, item.overdue)}>
                            {ASSIGNMENT_STATUS_LABEL[item.status]}
                          </span>
                          {item.overdue && (
                            <span className="app-status app-status-red">Quá hạn</span>
                          )}
                        </div>
                        <span className="app-toolbar">
                          {detail.capabilities.can_view_submissions &&
                            item.latest_submission_id !== null && (
                              <Link
                                className="app-btn app-btn-primary app-btn-sm"
                                to={`/app/tasks/${detail.task.id}/submissions/${item.latest_submission_id}`}
                                state={location.state}
                              >
                                {user?.id === detail.assigner_id && item.status === "submitted" && detail.task.status === "active"
                                  ? "Duyệt bài nộp"
                                  : "Xem bài nộp"}
                              </Link>
                            )}
                          {detail.capabilities.can_view_discussion &&
                            !(user?.id === item.assignee_id && user?.id === detail.assigner_id) && (
                            <button
                              type="button"
                              className="app-btn app-btn-ghost app-btn-sm"
                              onClick={() =>
                                switchTab("discussion", { assignmentId: String(item.id) })
                              }
                            >
                              Kênh riêng
                            </button>
                          )}
                          {canMutateRow && (
                            <>
                              <button
                                type="button"
                                className="app-btn app-btn-danger-outline app-btn-sm"
                                disabled={busyAction || demoMode}
                                onClick={() =>
                                  setConfirmCancel({ kind: "assignment", assignmentId: item.id })
                                }
                              >
                                Hủy phân công
                              </button>
                              <button
                                type="button"
                                className="app-btn app-btn-secondary app-btn-sm"
                                disabled={busyAction || demoMode}
                                onClick={() => {
                                  setReassignTargetId(item.id);
                                  setNewAssigneeId("");
                                }}
                              >
                                Giao lại
                              </button>
                            </>
                          )}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {reassignTargetId !== null && (
                <div className="tsk-reassign-box">
                  <h4>Giao lại phân công #{reassignTargetId}</h4>
                  <select
                    className="app-input"
                    aria-label="Chọn người nhận mới"
                    value={newAssigneeId}
                    onChange={(e) => setNewAssigneeId(e.target.value)}
                  >
                    <option value="">Chọn thành viên</option>
                    {members.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.display_name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="app-btn app-btn-primary app-btn-sm"
                    disabled={busyAction || demoMode || !newAssigneeId}
                    onClick={() => void handleReassignSubmit()}
                  >
                    Xác nhận giao lại
                  </button>
                  <button
                    type="button"
                    className="app-btn app-btn-ghost app-btn-sm"
                    onClick={() => setReassignTargetId(null)}
                  >
                    Đóng
                  </button>
                </div>
              )}

              {progress.subtasks.length > 0 && (
                <div>
                  <h4>Việc con liên quan</h4>
                  <ul>
                    {progress.subtasks.map((sub) => (
                      <li key={sub.task_id}>
                        <Link
                          to={`/app/tasks/${sub.task_id}`}
                          state={{
                            backTo: `/app/tasks/${detail.task.id}`,
                            backLabel: `Việc cha: ${detail.task.title}`,
                            navSection: currentNavSection,
                          }}
                        >
                          Việc con #{sub.task_id}
                        </Link>{" "}
                        — Đã duyệt: {sub.counts_by_status.approved}, Quá hạn: {sub.overdue_count}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === "submissions" && (
        <SubmissionsTab
          taskId={parsedTaskId}
          assignments={progress?.assignments}
          myAssignmentId={detail?.my_assignment?.id ?? null}
        />
      )}
      {activeTab === "subtasks" && (
        <SubtasksTab
          taskId={parsedTaskId}
          parentTaskTitle={detail.task.title}
          navSection={currentNavSection}
          parentAssignmentId={detail?.my_assignment?.id ?? null}
          canCreate={detail?.capabilities.can_create_subtask ?? false}
        />
      )}
      {activeTab === "apply" && <ApplyTab taskId={parsedTaskId} />}
      {activeTab === "discussion" && (
        <TaskDiscussion
          taskId={parsedTaskId}
          myAssignmentId={detail?.my_assignment?.id ?? null}
          assignments={progress?.assignments ?? []}
          myDraftId={detail?.my_assignment?.draft_id ?? null}
          canViewDiscussion={detail?.capabilities.can_view_discussion ?? false}
          canComment={detail?.capabilities.can_comment ?? false}
        />
      )}

      {confirmCancel && (
        <div className="tsk-confirm-backdrop">
          <div
            className="tsk-confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="tsk-confirm-title"
            aria-describedby="tsk-confirm-desc"
          >
            <h2 id="tsk-confirm-title">
              {confirmCancel.kind === "task" ? "Hủy công việc?" : "Hủy phân công?"}
            </h2>
            <p id="tsk-confirm-desc">
              {confirmCancel.kind === "task"
                ? "Hủy công việc sẽ hủy các việc con đang hoạt động. Bản nháp và bài nộp lịch sử vẫn được giữ lại."
                : "Hủy phân công sẽ dừng phần việc của người nhận này. Bản nháp và bài nộp lịch sử vẫn được giữ lại."}
            </p>
            <div className="tsk-confirm-actions">
              <button
                type="button"
                className="app-btn app-btn-secondary"
                disabled={busyAction}
                onClick={() => setConfirmCancel(null)}
              >
                Giữ lại
              </button>
              <button
                type="button"
                className="app-btn app-btn-danger-fill"
                disabled={busyAction || demoMode}
                onClick={() => {
                  if (confirmCancel.kind === "task") void handleCancelTask();
                  else void handleCancelAssignment(confirmCancel.assignmentId);
                }}
              >
                {confirmCancel.kind === "task" ? "Hủy công việc" : "Hủy phân công"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
