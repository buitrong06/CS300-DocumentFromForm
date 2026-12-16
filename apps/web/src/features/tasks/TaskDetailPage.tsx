import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";

import { useDemoMode } from "../../figma-app/demoMode";
import { MockBadge, MockNote } from "../../shared/demo/MockBadge";

import type {
  AssignmentStatus,
  EntityId,
  TaskDetail,
  WorkspaceMemberView,
} from "../../shared/api/contracts";
import { ApplyTab } from "../apply-inbox/ApplyTab";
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
    return "fapp-status fapp-status-red";
  }
  if (status === "approved") return "fapp-status fapp-status-green";
  return "fapp-status fapp-status-gray";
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
  const demoMode = useDemoMode();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const parsedTaskId = Number(taskId);
  const backState = (location.state as { backTo?: string; backLabel?: string } | null) ?? null;

  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [progress, setProgress] = useState<TaskProgressResponse | null>(null);
  const [members, setMembers] = useState<WorkspaceMemberView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const [reassignTargetId, setReassignTargetId] = useState<EntityId | null>(null);
  const [newAssigneeId, setNewAssigneeId] = useState<string>("");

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
    setLoading(true);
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
  }, [loadData]);

  const backToMyTasks = (
    <Link className="fapp-back" to={backState?.backTo ?? "/app/tasks"}>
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

  if (loading) {
    return (
      <section aria-label="Chi tiết công việc">
        {backToMyTasks}
        <p>Đang tải chi tiết công việc…</p>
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
    if (!window.confirm("Bạn có chắc muốn hủy toàn bộ công việc này và các việc con đang hoạt động?")) {
      return;
    }
    setBusyAction(true);
    setActionError(null);
    try {
      await cancelTask(detail.task.id);
      await loadData();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Không thể hủy công việc.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancelAssignment = async (assignmentId: EntityId) => {
    if (!window.confirm("Bạn có chắc muốn hủy phân công này?")) return;
    setBusyAction(true);
    setActionError(null);
    try {
      await cancelAssignment(assignmentId);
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

  return (
    <section className="tsk-detail-shell" aria-label="Chi tiết công việc">
      {backToMyTasks}
      <div role="tablist" aria-label="Mục công việc" className="fapp-toolbar tsk-tabs">
        {allowedTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={
              activeTab === tab.id
                ? "fapp-btn fapp-btn-primary fapp-btn-sm"
                : "fapp-btn fapp-btn-ghost fapp-btn-sm"
            }
            onClick={() =>
              setSearchParams(tab.id === "overview" ? {} : { tab: tab.id }, { state: location.state })
            }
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
                      ? "fapp-status fapp-status-green"
                      : "fapp-status fapp-status-red"
                  }
                >
                  {detail.task.status === "active" ? "Đang hoạt động" : "Đã hủy"}
                </span>
                {demoMode && <MockBadge />}
              </div>
              {detail.capabilities.can_cancel && (
                <button
                  type="button"
                  className="fapp-btn fapp-btn-danger"
                  disabled={busyAction || demoMode}
                  onClick={() => void handleCancelTask()}
                >
                  Hủy công việc
                </button>
              )}
            </div>

            <dl className="tsk-meta-grid">
              <div className="tsk-meta-item">
                <dt>Không gian</dt>
                <dd>{detail.task.workspace_name}</dd>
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
                    <span className="fapp-status fapp-status-red">Quá hạn</span>
                  )}
                </div>
              </div>
              {detail.my_assignment.draft_id !== null && (
                <Link
                  className="fapp-btn fapp-btn-primary"
                  to={`/app/drafts/${detail.my_assignment.draft_id}`}
                >
                  Mở bản nháp
                </Link>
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

              <ul className="fapp-row-list">
                {progress.assignments.map((item) => {
                  const canMutateRow =
                    detail.capabilities.can_cancel &&
                    item.status !== "approved" &&
                    item.status !== "cancelled";
                  return (
                    <li key={item.id} className="fapp-row-item">
                      <div className="tsk-recipient-row">
                        <div className="tsk-recipient-info">
                          <strong>{item.assignee_display_name}</strong>
                          <span className={statusToneClass(item.status, item.overdue)}>
                            {ASSIGNMENT_STATUS_LABEL[item.status]}
                          </span>
                          {item.overdue && (
                            <span className="fapp-status fapp-status-red">Quá hạn</span>
                          )}
                        </div>
                        {canMutateRow && (
                          <span className="fapp-toolbar">
                            <button
                              type="button"
                              className="fapp-btn fapp-btn-danger fapp-btn-sm"
                              disabled={busyAction || demoMode}
                              onClick={() => void handleCancelAssignment(item.id)}
                            >
                              Hủy phân công
                            </button>
                            <button
                              type="button"
                              className="fapp-btn fapp-btn-secondary fapp-btn-sm"
                              disabled={busyAction || demoMode}
                              onClick={() => {
                                setReassignTargetId(item.id);
                                setNewAssigneeId("");
                              }}
                            >
                              Giao lại
                            </button>
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>

              {reassignTargetId !== null && (
                <div className="tsk-reassign-box">
                  <h4>Giao lại phân công #{reassignTargetId}</h4>
                  <select
                    className="fapp-input"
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
                    className="fapp-btn fapp-btn-primary fapp-btn-sm"
                    disabled={busyAction || demoMode || !newAssigneeId}
                    onClick={() => void handleReassignSubmit()}
                  >
                    Xác nhận giao lại
                  </button>
                  <button
                    type="button"
                    className="fapp-btn fapp-btn-ghost fapp-btn-sm"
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
                        <Link to={`/app/tasks/${sub.task_id}`}>Việc con #{sub.task_id}</Link> — Đã
                        duyệt: {sub.counts_by_status.approved}, Quá hạn: {sub.overdue_count}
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
    </section>
  );
}
