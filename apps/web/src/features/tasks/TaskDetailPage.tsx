import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import { useDemoMode } from "../../figma-app/demoMode";
import { MockBadge, MockNote } from "../../shared/demo/MockBadge";

import type { EntityId, TaskDetail, WorkspaceMemberView } from "../../shared/api/contracts";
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
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const parsedTaskId = Number(taskId);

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
    <Link className="fapp-back" to="/app/tasks">
      ← Việc của tôi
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
    <section aria-label="Chi tiết công việc">
      {backToMyTasks}
      <div role="tablist" aria-label="Mục công việc" className="fapp-toolbar">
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
            onClick={() => setSearchParams(tab.id === "overview" ? {} : { tab: tab.id })}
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
        <div>
          <div className="fapp-toolbar">
            <div className="fapp-toolbar">
              <h2>{detail.task.title}</h2>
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

          <p>
            Workspace: <strong>{detail.task.workspace_name}</strong> · Mẫu:{" "}
            <strong>{detail.task.template_name}</strong> · Trạng thái:{" "}
            <strong>{detail.task.status}</strong>
          </p>
          <p>
            Người giao: {detail.assigner_display_name}
            {detail.task.due_at
              ? ` · Hạn: ${new Date(detail.task.due_at).toLocaleString("vi-VN")}`
              : ""}
          </p>
          {detail.instructions && <p>Hướng dẫn: {detail.instructions}</p>}

          {detail.my_assignment && (
            <div className="fapp-card">
              <h3>Phân công của tôi</h3>
              <p>
                Trạng thái: <strong>{detail.my_assignment.status}</strong>
                {detail.my_assignment.overdue ? " (Quá hạn)" : ""}
              </p>
              {detail.my_assignment.draft_id !== null && (
                <Link to={`/app/drafts/${detail.my_assignment.draft_id}`}>Mở bản nháp</Link>
              )}
            </div>
          )}

          {progress && (
            <div>
              <h3>Tiến độ thực hiện</h3>
              <p>
                Mới giao: {progress.counts_by_status.assigned} · Đang làm:{" "}
                {progress.counts_by_status.in_progress} · Đã nộp:{" "}
                {progress.counts_by_status.submitted} · Đã duyệt:{" "}
                {progress.counts_by_status.approved} · Cần sửa:{" "}
                {progress.counts_by_status.revision_needed} · Đã hủy:{" "}
                {progress.counts_by_status.cancelled} · Quá hạn: {progress.overdue_count}
              </p>

              <ul className="fapp-row-list">
                {progress.assignments.map((item) => {
                  const canMutateRow =
                    detail.capabilities.can_cancel &&
                    item.status !== "approved" &&
                    item.status !== "cancelled";
                  return (
                    <li key={item.id} className="fapp-row-item">
                      <div className="fapp-toolbar">
                        <span>
                          <strong>{item.assignee_display_name}</strong> — {item.status}
                          {item.overdue ? " (Quá hạn)" : ""}
                        </span>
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
                <div className="fapp-card">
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
                <div style={{ marginTop: 12 }}>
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
