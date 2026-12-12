import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import type { EntityId, TaskDetail, WorkspaceMemberView } from "../../shared/api/contracts";
import { ApplyTab } from "../apply-inbox/ApplyTab";
import { SubmissionsTab } from "../submissions/SubmissionsTab";
import { SubtasksTab } from "../subtasks/SubtasksTab";
import { TaskDiscussion } from "../workspaces/TaskDiscussion";
import { listActiveWorkspaceMembers } from "../workspaces/api";
import {
  cancelAssignment,
  cancelTask,
  getTaskDetail,
  getTaskProgress,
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
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const parsedTaskId = Number(taskId);

  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [progress, setProgress] = useState<TaskProgressResponse | null>(null);
  const [members, setMembers] = useState<WorkspaceMemberView[] | null>(null);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const [reassignTargetId, setReassignTargetId] = useState<EntityId | null>(null);
  const [newAssigneeId, setNewAssigneeId] = useState<string>("");

  const loadData = useCallback(async () => {
    if (!Number.isInteger(parsedTaskId) || parsedTaskId <= 0) return;
    setLoading(true);
    setError(null);
    try {
      const taskDetail = await getTaskDetail(parsedTaskId);
      setDetail(taskDetail);
      setProgress(taskDetail.capabilities.can_view_progress ? await getTaskProgress(parsedTaskId) : null);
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

  const workspaceId = detail?.task.workspace_id;
  useEffect(() => {
    if (reassignTargetId === null || workspaceId === undefined) return;
    const request = new AbortController();
    void listActiveWorkspaceMembers(workspaceId, request.signal).then(
      (items) => { if (!request.signal.aborted) setMembers(items); },
      (failure: unknown) => {
        if (!request.signal.aborted) {
          setMemberError(failure instanceof Error ? failure.message : "Không thể tải người nhận.");
        }
      },
    );
    return () => request.abort();
  }, [reassignTargetId, workspaceId]);

  if (!Number.isInteger(parsedTaskId) || parsedTaskId <= 0) {
    return <p>Mã công việc không hợp lệ.</p>;
  }

  if (loading) {
    return <p>Đang tải chi tiết công việc…</p>;
  }

  if (error || !detail) {
    return <p role="alert">{error ?? "Không tìm thấy công việc."}</p>;
  }

  const canViewTab: Record<TaskTab, boolean> = {
    overview: true,
    submissions: detail.capabilities.can_view_submissions,
    subtasks: detail.my_assignment !== null,
    apply: detail.capabilities.can_apply,
    discussion: detail.capabilities.can_view_discussion,
  };
  const visibleTabs = TABS.filter(({ id }) => canViewTab[id]);
  const activeTab = visibleTabs.find(({ id }) => id === rawTab)?.id ?? "overview";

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
      <div role="tablist" aria-label="Mục công việc" style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {visibleTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setSearchParams(tab.id === "overview" ? {} : { tab: tab.id })}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {actionError && <p role="alert">{actionError}</p>}

      {activeTab === "overview" && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2>{detail.task.title}</h2>
            {detail.capabilities.can_cancel && (
              <button type="button" disabled={busyAction} onClick={() => void handleCancelTask()}>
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
            <div style={{ border: "1px solid #d0d7de", borderRadius: 6, padding: 12, marginBottom: 16 }}>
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

              <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 8 }}>
                {progress.assignments.map((item) => {
                  const canMutateRow =
                    detail.capabilities.can_cancel &&
                    item.status !== "approved" &&
                    item.status !== "cancelled";
                  return (
                    <li
                      key={item.id}
                      style={{ border: "1px solid #d0d7de", borderRadius: 6, padding: 10 }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <span>
                          <strong>{item.assignee_display_name}</strong> — {item.status}
                          {item.overdue ? " (Quá hạn)" : ""}
                        </span>
                        {canMutateRow && (
                          <span style={{ display: "flex", gap: 8 }}>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleCancelAssignment(item.id)}
                            >
                              Hủy phân công
                            </button>
                            <button
                              type="button"
                              disabled={busyAction || reassignTargetId === item.id}
                              onClick={() => {
                                setReassignTargetId(item.id);
                                setNewAssigneeId("");
                                setMemberError(null);
                                setMembers(null);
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
                <div style={{ marginTop: 12, padding: 12, border: "1px solid #0969da", borderRadius: 6 }}>
                  <h4>Giao lại phân công #{reassignTargetId}</h4>
                  {memberError && <p role="alert">{memberError}</p>}
                  {!members && !memberError && <p role="status">Đang tải thành viên…</p>}
                  <select
                    aria-label="Chọn người nhận mới"
                    value={newAssigneeId}
                    disabled={!members || busyAction}
                    onChange={(e) => setNewAssigneeId(e.target.value)}
                  >
                    <option value="">Chọn thành viên</option>
                    {members?.filter((member) =>
                      !progress.assignments.some((item) => item.assignee_id === member.user_id),
                    ).map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.display_name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busyAction || !newAssigneeId}
                    onClick={() => void handleReassignSubmit()}
                    style={{ marginLeft: 8 }}
                  >
                    Xác nhận giao lại
                  </button>
                  <button
                    type="button"
                    onClick={() => setReassignTargetId(null)}
                    style={{ marginLeft: 8 }}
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
          myAssignmentId={detail.my_assignment?.id ?? null}
        />
      )}
      {activeTab === "subtasks" && (
        <SubtasksTab
          taskId={parsedTaskId}
          parentAssignmentId={detail.my_assignment?.id ?? null}
          canCreate={detail.capabilities.can_create_subtask}
        />
      )}
      {activeTab === "apply" && <ApplyTab taskId={parsedTaskId} />}
      {activeTab === "discussion" && (
        <TaskDiscussion
          taskId={parsedTaskId}
          assignments={progress?.assignments}
          myAssignmentId={detail.my_assignment?.id ?? null}
          myDraftId={detail.my_assignment?.draft_id ?? null}
          canViewDiscussion={detail.capabilities.can_view_discussion}
          canComment={detail.capabilities.can_comment}
        />
      )}
    </section>
  );
}
