import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import type { AssignmentStatus, AssignmentView, EntityId } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { SkeletonList } from "../../shared/ui";
import { useDemoMode } from "../../app/demoMode";
import { decisionChip } from "./mockLabels";
import { SubmissionsTabMock } from "./SubmissionsTab.mock";
import {
  fetchAssignmentSubmissions,
  fetchTaskAssignmentsForSubmissions,
  fetchTaskContextForSubmissions,
  type SubmissionHistoryItem,
} from "./api";

export interface SubmissionsTabProps {
  taskId: EntityId;
  /** Optional pre-loaded assignments from TaskDetailPage (falls back to API fetch). */
  assignments?: AssignmentView[];
  /** Optional current user's assignment ID on this Task. */
  myAssignmentId?: EntityId | null;
}

interface SubmissionsPageState {
  assignmentId: EntityId;
  items: SubmissionHistoryItem[];
  nextCursor: string | null;
}

const ASSIGNMENT_STATUS_LABEL: Record<AssignmentStatus, string> = {
  assigned: "Mới giao",
  in_progress: "Đang làm",
  submitted: "Đã nộp",
  approved: "Đã duyệt",
  revision_needed: "Cần sửa",
  cancelled: "Đã hủy",
};

/** Owner: TV3 (UC-B05 submissions history tab inside TaskDetailPage). */
export function SubmissionsTab({
  taskId,
  assignments: propAssignments,
  myAssignmentId: propMyAssignmentId,
}: SubmissionsTabProps) {
  if (useDemoMode()) return <SubmissionsTabMock taskId={taskId} />;

  return (
    <SubmissionsTabReal
      taskId={taskId}
      assignments={propAssignments}
      myAssignmentId={propMyAssignmentId}
    />
  );
}

function SubmissionsTabReal({
  taskId,
  assignments: propAssignments,
  myAssignmentId: propMyAssignmentId,
}: SubmissionsTabProps) {
  const location = useLocation();
  const [fetchedAssignments, setFetchedAssignments] = useState<AssignmentView[]>([]);
  const [fetchedMyAssignmentId, setFetchedMyAssignmentId] = useState<EntityId | null>(null);
  const [userSelectedId, setUserSelectedId] = useState<EntityId | null>(null);
  const [pageState, setPageState] = useState<SubmissionsPageState | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const assignments = propAssignments ?? fetchedAssignments;
  const defaultAssignmentId =
    propMyAssignmentId ?? fetchedMyAssignmentId ?? assignments[0]?.id ?? null;
  const selectedAssignmentId = userSelectedId ?? defaultAssignmentId;

  useEffect(() => {
    if (propAssignments !== undefined) {
      return;
    }

    let cancelled = false;
    async function loadAssignments() {
      try {
        const detail = await fetchTaskContextForSubmissions(taskId);
        if (cancelled) return;
        if (!detail.capabilities.can_view_submissions) {
          setErrorMessage("Bạn không có quyền xem bài nộp của công việc này.");
          return;
        }
        if (detail.my_assignment && !detail.capabilities.can_view_progress) {
          setFetchedAssignments([detail.my_assignment]);
          setFetchedMyAssignmentId(detail.my_assignment.id);
          return;
        }
        const progress = await fetchTaskAssignmentsForSubmissions(taskId);
        if (cancelled) return;
        setFetchedAssignments(progress.assignments);
        setFetchedMyAssignmentId(detail.my_assignment?.id ?? null);
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(
            error instanceof ApiError ? error.message : "Không thể tải danh sách người nhận.",
          );
        }
      }
    }

    void loadAssignments();
    return () => {
      cancelled = true;
    };
  }, [taskId, propAssignments]);

  useEffect(() => {
    if (selectedAssignmentId === null) {
      return;
    }
    const targetId = selectedAssignmentId;
    let cancelled = false;

    async function loadFirstPage() {
      try {
        const page = await fetchAssignmentSubmissions(targetId);
        if (cancelled) return;
        setErrorMessage(null);
        setPageState({
          assignmentId: targetId,
          items: page.items,
          nextCursor: page.next_cursor,
        });
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(
            error instanceof ApiError ? error.message : "Không thể tải lịch sử bài nộp.",
          );
        }
      }
    }

    void loadFirstPage();
    return () => {
      cancelled = true;
    };
  }, [selectedAssignmentId]);

  const currentItems =
    selectedAssignmentId !== null && pageState?.assignmentId === selectedAssignmentId
      ? pageState.items
      : [];
  const nextCursor =
    selectedAssignmentId !== null && pageState?.assignmentId === selectedAssignmentId
      ? pageState.nextCursor
      : null;
  const initialLoading =
    selectedAssignmentId !== null &&
    pageState?.assignmentId !== selectedAssignmentId &&
    !errorMessage;

  async function handleLoadMore() {
    if (selectedAssignmentId === null || !nextCursor || loadingMore) return;
    const targetId = selectedAssignmentId;
    setLoadingMore(true);
    try {
      const page = await fetchAssignmentSubmissions(targetId, { cursor: nextCursor });
      setPageState((prev) =>
        prev && prev.assignmentId === targetId
          ? {
            assignmentId: targetId,
            items: [...prev.items, ...page.items],
            nextCursor: page.next_cursor,
          }
          : prev,
      );
    } catch (error) {
      setErrorMessage(
        error instanceof ApiError ? error.message : "Không thể tải thêm lịch sử bài nộp.",
      );
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section aria-label="Lịch sử bài nộp" className="app-card app-stack">
      <div className="app-toolbar-between">
        <h2 className="app-section-title" style={{ margin: 0 }}>
          Bài nộp của công việc #{taskId}
        </h2>

        {assignments.length > 1 ? (
          <div className="app-toolbar">
            <label htmlFor="submission-assignment-select" className="app-muted">
              Người nhận:
            </label>
            <select
              id="submission-assignment-select"
              className="app-input"
              style={{ width: "auto", maxWidth: "100%" }}
              value={selectedAssignmentId ?? ""}
              onChange={(event) => setUserSelectedId(Number(event.target.value))}
            >
              {assignments.map((assignment) => (
                <option key={assignment.id} value={assignment.id}>
                  {assignment.assignee_display_name} ({ASSIGNMENT_STATUS_LABEL[assignment.status]})
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      {errorMessage ? (
        <div className="tsk-alert-notice" role="alert">
          {errorMessage}
        </div>
      ) : null}
      {initialLoading ? <SkeletonList rows={4} label="Đang tải…" /> : null}

      {!initialLoading && !errorMessage && currentItems.length === 0 ? (
        <p className="app-muted">Chưa có bài nộp nào cho phân công này.</p>
      ) : null}

      {currentItems.length > 0 ? (
        <ul className="app-row-list">
          {currentItems.map((item) => {
            const chip = decisionChip(item.review?.decision ?? null);
            return (
              <li key={item.id} className="app-row-item" data-latest={String(item.is_latest)}>
                <div className="app-row-main">
                  <Link
                    className="app-row-title"
                    to={`/app/tasks/${taskId}/submissions/${item.id}`}
                    state={location.state}
                  >
                    {item.public_code}
                  </Link>
                  <span className="app-chip app-chip-gray">v{item.source_draft_version}</span>
                  {item.is_latest ? (
                    <span className="app-chip app-chip-violet">Mới nhất</span>
                  ) : null}
                </div>
                <div className="app-toolbar">
                  <span className={chip.className}>{chip.label}</span>
                  <Link
                    className="app-btn app-btn-secondary app-btn-sm"
                    to={`/app/tasks/${taskId}/submissions/${item.id}`}
                    state={location.state}
                  >
                    Xem chi tiết
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {nextCursor ? (
        <div>
          <button
            type="button"
            className="app-btn app-btn-secondary app-btn-sm"
            onClick={() => void handleLoadMore()}
            disabled={loadingMore}
          >
            {loadingMore ? "Đang tải…" : "Tải thêm"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
