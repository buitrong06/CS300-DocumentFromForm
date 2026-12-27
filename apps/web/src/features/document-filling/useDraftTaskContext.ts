import { useEffect, useState } from "react";
import type { AssignmentEditorContext, SubmissionDetail, TaskDetail } from "../../shared/api/contracts";
import { fetchSubmissionDetail } from "../submissions/api";
import { getTaskDetail } from "../tasks/api";

interface DraftTaskContext {
  key: string;
  detail: TaskDetail;
  revision: SubmissionDetail | null;
}

/** Read only the Task and most recent feedback authorized for this Draft's own Assignment. */
export function useDraftTaskContext(
  context: AssignmentEditorContext | null | undefined,
  draftId: number | undefined,
  personaRevision: number,
  submissionRevision: number,
): DraftTaskContext | null {
  const taskId = context?.task_id;
  const assignmentId = context?.assignment_id;
  const key = `${personaRevision}:${draftId}:${taskId}:${assignmentId}:${submissionRevision}`;
  const [result, setResult] = useState<DraftTaskContext | null>(null);

  useEffect(() => {
    if (!taskId || !assignmentId || !draftId) return;
    const request = new AbortController();

    async function load(authorizedTaskId: number) {
      try {
        const detail = await getTaskDetail(authorizedTaskId, request.signal);
        const assignment = detail.my_assignment;
        if (request.signal.aborted || detail.task.id !== taskId || !assignment ||
            assignment.id !== assignmentId || assignment.draft_id !== draftId) return;

        setResult({ key, detail, revision: null });
        if (!detail.capabilities.can_view_submissions || assignment.latest_submission_id === null ||
            (assignment.status !== "revision_needed" && assignment.status !== "in_progress")) return;
        const revision = await fetchSubmissionDetail(assignment.latest_submission_id, request.signal);
        if (!request.signal.aborted && revision.is_latest && revision.submission.task_id === taskId &&
            revision.submission.assignment_id === assignmentId && revision.review?.decision === "revision_requested") {
          setResult({ key, detail, revision });
        }
      } catch {
        // Task context is optional. The Draft's permissions and save/Submit remain authoritative.
      }
    }

    void load(taskId);
    return () => request.abort();
  }, [assignmentId, draftId, key, taskId]);

  return result?.key === key ? result : null;
}
