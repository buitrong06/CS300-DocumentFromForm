import { useState } from "react";

import type { EntityId } from "../../shared/api/contracts";
import type { SubmissionCreateResponse } from "./api";
import { confirmSubmit, type ConfirmSubmitResult } from "./submitAssignment";
import "./SubmitAssignmentAction.css";

export interface SubmitAssignmentActionProps {
  assignmentId: EntityId;
  draftVersion: number;
  canSubmit: boolean;
  submitAllowed: boolean;
  /** Flushes pending autosave and resolves with the latest persisted Draft version. */
  onBeforeSubmit?: () => Promise<number>;
  onSubmitted?: (response: SubmissionCreateResponse) => void;
  /** Called when the server reports a stale Draft version so the editor can reload. */
  onReloadRequired?: () => void;
  /** Human-readable submission scope, e.g. the editable field labels of a Subtask. */
  scopeDescription?: string;
  /** Shown near the disabled Submit button when validation/gate blocks submission. */
  disabledReason?: string | null;
}

type Failure = Extract<ConfirmSubmitResult, { ok: false }>;

/** Owner: TV3 (UC-B04 Submit button & confirmation dialog embedded by TV2 in DraftEditorPage). */
export function SubmitAssignmentAction({
  assignmentId,
  draftVersion,
  canSubmit,
  submitAllowed,
  onBeforeSubmit,
  onSubmitted,
  onReloadRequired,
  scopeDescription,
  disabledReason,
}: SubmitAssignmentActionProps) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [publicCode, setPublicCode] = useState<string | null>(null);

  if (!canSubmit) return null;

  async function handleConfirm() {
    if (pending) return;
    setPending(true);
    setFailure(null);
    const result = await confirmSubmit({
      assignmentId,
      draftVersion,
      onBeforeSubmit,
      onSubmitted,
    });
    setPending(false);
    if (result.ok) {
      setDialogOpen(false);
      setPublicCode(result.response.submission.public_code);
      return;
    }
    setFailure(result);
    if (result.needsReload) onReloadRequired?.();
  }

  function closeDialog() {
    if (pending) return;
    setDialogOpen(false);
    setFailure(null);
  }

  return (
    <div className="submit-action" data-assignment-id={assignmentId} data-draft-version={draftVersion}>
      <button
        type="button"
        className="pa04-primary"
        disabled={!submitAllowed}
        title={!submitAllowed && disabledReason ? disabledReason : undefined}
        onClick={() => {
          setPublicCode(null);
          setDialogOpen(true);
        }}
      >
        Nộp bài
      </button>

      {!submitAllowed && disabledReason ? (
        <span className="submit-blocked-reason" role="status">
          {disabledReason}
        </span>
      ) : null}

      {publicCode ? (
        <p className="submit-status" role="status">
          Đã nộp bài thành công ({publicCode}).
        </p>
      ) : null}

      {dialogOpen ? (
        <div className="submit-backdrop">
          <div className="submit-dialog" role="dialog" aria-modal="true" aria-label="Xác nhận nộp bài">
            <h2>Xác nhận nộp bài</h2>
            <p>
              {scopeDescription
                ? `Phạm vi nộp: ${scopeDescription}.`
                : "Hệ thống sẽ chụp bản nháp hiện tại thành một bài nộp bất biến."}{" "}
              Bạn vẫn có thể tiếp tục chỉnh sửa bản nháp sau khi nộp.
            </p>

            {failure ? (
              <div className="submit-alert" role="alert">
                <p>{failure.message}</p>
                {failure.validation?.gate.blocking_codes.length ? (
                  <ul>
                    {failure.validation.findings
                      .filter((finding) => finding.status === "failed")
                      .map((finding) => (
                        <li key={finding.code}>{finding.message}</li>
                      ))}
                  </ul>
                ) : null}
                {failure.needsReload ? <p>Vui lòng tải lại bản nháp rồi thử nộp lại.</p> : null}
              </div>
            ) : null}

            <div className="submit-dialog-actions">
              <button type="button" className="pa04-secondary" onClick={closeDialog} disabled={pending}>
                Hủy
              </button>
              <button
                type="button"
                className="pa04-primary"
                onClick={() => void handleConfirm()}
                disabled={pending}
              >
                {pending ? "Đang nộp…" : failure?.retryable ? "Thử lại" : "Xác nhận nộp"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
