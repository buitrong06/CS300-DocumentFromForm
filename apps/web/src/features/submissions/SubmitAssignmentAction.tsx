import type { EntityId } from "../../shared/api/contracts";

export interface SubmitAssignmentActionProps {
  assignmentId: EntityId;
  draftVersion: number;
  canSubmit: boolean;
  submitAllowed: boolean;
  onBeforeSubmit?: () => Promise<number>;
  onSubmitted?: () => void;
}

/** Owner: TV3 (UC-B04 Submit button & confirmation dialog embedded by TV2 in DraftEditorPage). */
export function SubmitAssignmentAction({
  assignmentId,
  draftVersion,
  canSubmit,
  submitAllowed,
}: SubmitAssignmentActionProps) {
  if (!canSubmit) return null;

  return (
    <button
      type="button"
      disabled={!submitAllowed}
      data-assignment-id={assignmentId}
      data-draft-version={draftVersion}
      title="Placeholder nút Nộp bài (Owner: TV3)"
    >
      Nộp bài
    </button>
  );
}
