import type {
  AssignmentView,
  EntityId,
  Page,
  RenderFormat,
  ReviewDecision,
  ReviewView,
  SubmissionCreateRequest,
  SubmissionDetail,
  SubmissionSnapshot,
  TaskDetail,
} from "../../shared/api/contracts";
import { apiDownload, apiJson, type ApiDownload } from "../../shared/api/http";

export interface SubmissionCreateResponse {
  submission: SubmissionSnapshot;
  assignment: AssignmentView;
}

export interface SubmissionHistoryItem {
  id: EntityId;
  public_code: string;
  assignment_id: EntityId;
  source_draft_version: number;
  created_at: string;
  is_latest: boolean;
  review: ReviewView | null;
}

export interface ReviewCreateRequest {
  decision: ReviewDecision;
  feedback?: string | null;
}

export interface ReviewCreateResponse {
  review: ReviewView;
  assignment: AssignmentView;
}

export interface SubmissionPreviewResponse {
  id: EntityId;
  submission_id: EntityId;
  format: "pdf";
  purpose: "preview";
  content_url: string;
}

export interface TaskProgressAssignmentsResponse {
  assignments: AssignmentView[];
}

/** UC-B04: `POST /api/submissions`. The server snapshots the persisted Draft itself. */
export function createSubmission(
  request: SubmissionCreateRequest,
): Promise<SubmissionCreateResponse> {
  return apiJson<SubmissionCreateResponse>("/api/submissions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
}

/** UC-B05: `GET /api/assignments/{assignment_id}/submissions`. */
export function fetchAssignmentSubmissions(
  assignmentId: EntityId,
  params?: { cursor?: string; limit?: number },
): Promise<Page<SubmissionHistoryItem>> {
  const query = new URLSearchParams();
  if (params?.cursor) query.set("cursor", params.cursor);
  if (params?.limit !== undefined) query.set("limit", String(params.limit));
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return apiJson<Page<SubmissionHistoryItem>>(
    `/api/assignments/${assignmentId}/submissions${suffix}`,
  );
}

/** UC-B05: `GET /api/submissions/{submission_id}`. */
export function fetchSubmissionFieldLabels(submissionId: EntityId, signal: AbortSignal) {
  return apiJson<Record<string, string>>(`/api/submissions/${submissionId}/field-labels`, { signal });
}

export function fetchSubmissionDetail(submissionId: EntityId, signal?: AbortSignal): Promise<SubmissionDetail> {
  return apiJson<SubmissionDetail>(`/api/submissions/${submissionId}`, signal ? { signal } : undefined);
}

/** UC-B05: `POST /api/submissions/{submission_id}/review`. */
export function postSubmissionReview(
  submissionId: EntityId,
  payload: ReviewCreateRequest,
): Promise<ReviewCreateResponse> {
  return apiJson<ReviewCreateResponse>(`/api/submissions/${submissionId}/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

/** UC-A09 A4: `POST /api/submissions/{submission_id}/renders/preview`. */
export function requestSubmissionPreview(
  submissionId: EntityId,
): Promise<SubmissionPreviewResponse> {
  return apiJson<SubmissionPreviewResponse>(`/api/submissions/${submissionId}/renders/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
}

/** UC-A09 A4: `POST /api/submissions/{submission_id}/exports`. */
export function downloadSubmissionExport(
  submissionId: EntityId,
  format: RenderFormat,
): Promise<ApiDownload> {
  return apiDownload(`/api/submissions/${submissionId}/exports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ format }),
  });
}

/** Helper used by SubmissionsTab when TaskDetail context is not passed down via props. */
export function fetchTaskContextForSubmissions(taskId: EntityId): Promise<TaskDetail> {
  return apiJson<TaskDetail>(`/api/tasks/${taskId}`);
}

export function fetchTaskAssignmentsForSubmissions(
  taskId: EntityId,
): Promise<TaskProgressAssignmentsResponse> {
  return apiJson<TaskProgressAssignmentsResponse>(`/api/tasks/${taskId}/progress`);
}
