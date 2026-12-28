import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import type { NavBackState } from "../../app/navigation";
import type { EntityId, SubmissionSnapshot } from "../../shared/api/contracts";
import { useAppToast } from "../../shared/ui";
import type { SubmissionCreateResponse } from "./api";
import { submissionLinkState } from "./assignmentLinks";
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
  draftReturn?: NavBackState;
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
  draftReturn,
}: SubmitAssignmentActionProps) {
  const { showToast } = useAppToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [submitted, setSubmitted] = useState<SubmissionSnapshot | null>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const successLinkRef = useRef<HTMLAnchorElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialogOpen || !dialog) return;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => { if (dialog.open) dialog.close(); };
  }, [dialogOpen]);

  useLayoutEffect(() => {
    if (submitted) successLinkRef.current?.focus();
  }, [submitted]);

  if (!canSubmit && !submitted && !dialogOpen) return null;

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
      setSubmitted(result.response.submission);
      showToast("Đã nộp bài thành công.", `Mã bài nộp: ${result.response.submission.public_code}`, "success");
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
      {canSubmit && <button
        type="button"
        className="doc-primary"
        disabled={!submitAllowed}
        title={!submitAllowed && disabledReason ? disabledReason : undefined}
        onClick={() => {
          setSubmitted(null);
          setFailure(null);
          setDialogOpen(true);
        }}
      >
        Nộp bài
      </button>}

      {submitted && (
        <div className="app-toolbar">
          <span className="app-muted">Mã bài nộp: {submitted.public_code}</span>
          <Link
            ref={successLinkRef}
            className="app-btn app-btn-secondary app-btn-sm"
            to={`/app/tasks/${submitted.task_id}/submissions/${submitted.id}`}
            state={draftReturn && submissionLinkState(draftReturn)}
          >
            Xem bài nộp
          </Link>
          <Link className="app-btn app-btn-ghost app-btn-sm" to={`/app/tasks/${submitted.task_id}`}>
            Về công việc
          </Link>
        </div>
      )}

      <dialog ref={dialogRef} className="submit-dialog" aria-label="Xác nhận nộp bài"
        onKeyDown={(event) => {
          if (event.key !== "Tab" || pending) return;
          const cancel = cancelRef.current;
          const confirm = event.currentTarget.querySelector<HTMLButtonElement>(".submit-dialog-actions .doc-primary");
          if (event.shiftKey && event.target === cancel) {
            event.preventDefault();
            confirm?.focus();
          } else if (!event.shiftKey && event.target === confirm) {
            event.preventDefault();
            cancel?.focus();
          }
        }}
        onCancel={(event) => {
          event.preventDefault();
          closeDialog();
        }}>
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
          <button ref={cancelRef} type="button" className="doc-secondary" onClick={closeDialog} disabled={pending}>
            Hủy
          </button>
          <button
            type="button"
            className="doc-primary"
            onClick={() => void handleConfirm()}
            disabled={pending}
          >
            {pending ? "Đang nộp…" : failure?.retryable ? "Thử lại" : "Xác nhận nộp"}
          </button>
        </div>
      </dialog>
    </div>
  );
}
