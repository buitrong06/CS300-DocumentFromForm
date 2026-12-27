import { readNavBackState, type NavBackState } from "../../app/navigation";
import type { AssignmentView } from "../../shared/api/contracts";

export function revisionSubmissionHref(assignment: AssignmentView): string | null {
  return assignment.status === "revision_needed" && assignment.latest_submission_id !== null
    ? `/app/tasks/${assignment.task_id}/submissions/${assignment.latest_submission_id}`
    : null;
}

export function submissionLinkState(back: NavBackState) {
  return { navSection: back.navSection, submissionBack: back };
}

export function readSubmissionBack(state: unknown): NavBackState | null {
  if (!state || typeof state !== "object" || !("submissionBack" in state)) return null;
  const back = readNavBackState(state.submissionBack);
  return back?.backTo && /^\/app\/(?:overview|tasks(?:\/[1-9]\d*)?|drafts\/[1-9]\d*)(?:[?#].*)?$/.test(back.backTo)
    ? back
    : null;
}
