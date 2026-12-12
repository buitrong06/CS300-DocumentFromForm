import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import type { AssignmentView, EntityId } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { useDemoMode } from "../../figma-app/demoMode";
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
    <section aria-label="Lịch sử bài nộp">
      <h2>Bài nộp của công việc #{taskId}</h2>

      {assignments.length > 1 ? (
        <div>
          <label htmlFor="submission-assignment-select">Người nhận: </label>
          <select
            id="submission-assignment-select"
            value={selectedAssignmentId ?? ""}
            onChange={(event) => setUserSelectedId(Number(event.target.value))}
          >
            {assignments.map((assignment) => (
              <option key={assignment.id} value={assignment.id}>
                {assignment.assignee_display_name} ({assignment.status})
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {errorMessage ? <div role="alert">{errorMessage}</div> : null}
      {initialLoading ? <p>Đang tải...</p> : null}

      {!initialLoading && !errorMessage && currentItems.length === 0 ? (
        <p>Chưa có bài nộp nào cho phân công này.</p>
      ) : null}

      {currentItems.length > 0 ? (
        <ul>
          {currentItems.map((item) => (
            <li key={item.id} data-latest={String(item.is_latest)}>
              <Link to={`/app/tasks/${taskId}/submissions/${item.id}`}>
                <strong>{item.public_code}</strong>
              </Link>{" "}
              <span>(v{item.source_draft_version})</span>{" "}
              {item.is_latest ? <span>[Mới nhất]</span> : null}{" "}
              <span>
                — {item.review ? `Đã duyệt: ${item.review.decision}` : "Chờ duyệt"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {nextCursor ? (
        <button type="button" onClick={() => void handleLoadMore()} disabled={loadingMore}>
          Tải thêm
        </button>
      ) : null}
    </section>
  );
}
