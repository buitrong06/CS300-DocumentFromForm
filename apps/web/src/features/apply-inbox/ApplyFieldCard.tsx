import { useId, useState } from "react";

import type { ApplyMode } from "../../shared/api/contracts";
import { FloatingNotification } from "../../shared/ui";
import { applyField } from "./api";
import {
  buildApplyRequest,
  canApply,
  defaultMode,
  defaultSelection,
  describeApplyError,
  incomingValue,
  initialText,
  needsOverwriteConfirmation,
} from "./applyModel";
import { APPLY_MODE_LABELS, type ApplyFieldOption, type ApplyTargetDraft } from "./types";
import { combinedDraftText, displayValue } from "./valueText";

const MODES: ApplyMode[] = ["direct", "combine", "rewrite"];

type Notice = { kind: "success" | "error" | "conflict"; text: string };

export interface ApplyFieldCardProps {
  field: ApplyFieldOption;
  target: ApplyTargetDraft;
  /** Called after a successful apply or a version conflict so the tab reloads the target. */
  onChanged: () => void;
}

/** One target field: current vs incoming value, source choice, explicit confirmation. */
export function ApplyFieldCard({ field, target, onChanged }: ApplyFieldCardProps) {
  const groupId = useId();
  const initialMode = defaultMode(field);
  const [mode, setMode] = useState<ApplyMode>(initialMode);
  const [selectedIds, setSelectedIds] = useState<number[]>(() =>
    defaultSelection(field, initialMode),
  );
  const [text, setText] = useState(() => initialText(field, initialMode, selectedIds));
  const [textEdited, setTextEdited] = useState(false);
  // Remembers which current value was confirmed, so a reload that changes it asks again.
  const [confirmedValue, setConfirmedValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const mustConfirm = needsOverwriteConfirmation(field);
  const currentValue = JSON.stringify(field.current_value);
  const confirmed = confirmedValue === currentValue;
  const incoming = incomingValue(field, mode, selectedIds, text);

  function changeMode(next: ApplyMode) {
    const ids = defaultSelection(field, next);
    setMode(next);
    setSelectedIds(ids);
    if (next !== "direct" && !textEdited) setText(combinedDraftText(field.contributions, ids));
    setConfirmedValue(null);
  }

  function toggleSource(submissionId: number, checked: boolean) {
    const ids = checked
      ? [...selectedIds, submissionId]
      : selectedIds.filter((id) => id !== submissionId);
    setSelectedIds(ids);
    if (!textEdited) setText(combinedDraftText(field.contributions, ids));
    setConfirmedValue(null);
  }

  async function submit() {
    setBusy(true);
    setNotice(null);
    try {
      const result = await applyField(buildApplyRequest({ field, target, mode, selectedIds, text }));
      setConfirmedValue(null);
      setNotice({
        kind: "success",
        text: `Đã áp dụng vào bản nháp (phiên bản ${result.draft_version}).`,
      });
      onChanged();
    } catch (cause) {
      const failure = describeApplyError(cause);
      setNotice({ kind: failure.kind === "conflict" ? "conflict" : "error", text: failure.message });
      // The target moved: reload it and force a fresh confirmation against the new value.
      if (failure.kind === "conflict") {
        setConfirmedValue(null);
        onChanged();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="app-card ai-apply-field" aria-label={`Trường ${field.label}`}>
      <h3>{field.label}</h3>

      <div className="ai-apply-compare">
        <div>
          <span className="ai-apply-box-label">Giá trị hiện tại</span>
          <div className="ai-apply-box" data-testid="current-value">
            {displayValue(field.current_value) || "(trống)"}
          </div>
        </div>
        <div>
          <span className="ai-apply-box-label">Giá trị sẽ ghi</span>
          <div className="ai-apply-box incoming" data-testid="incoming-value">
            {displayValue(incoming) || "(chưa chọn)"}
          </div>
        </div>
      </div>

      <div className="ai-apply-modes" role="radiogroup" aria-label="Cách áp dụng">
        {MODES.map((item) => (
          <label key={item}>
            <input
              type="radio"
              name={`${groupId}-mode`}
              checked={mode === item}
              disabled={busy || (item === "direct" && field.contributions.length === 0)}
              onChange={() => changeMode(item)}
            />{" "}
            {APPLY_MODE_LABELS[item]}
          </label>
        ))}
      </div>

      <fieldset className="ai-apply-sources">
        <legend>{mode === "direct" ? "Chọn một nguồn đã duyệt" : "Nguồn đã duyệt"}</legend>
        {field.contributions.map((item) => (
          <label key={item.submission_id} className="ai-apply-source">
            <input
              type={mode === "direct" ? "radio" : "checkbox"}
              name={`${groupId}-source`}
              checked={selectedIds.includes(item.submission_id)}
              disabled={busy}
              onChange={(event) => {
                if (mode !== "direct") {
                  toggleSource(item.submission_id, event.target.checked);
                  return;
                }
                setSelectedIds([item.submission_id]);
                setConfirmedValue(null);
              }}
            />
            <span>
              <strong>{item.public_code}</strong> — {displayValue(item.value) || "(trống)"}
            </span>
          </label>
        ))}
      </fieldset>

      {mode !== "direct" && (
        <label>
          Nội dung cuối cùng
          <textarea
            className="ai-apply-editor"
            value={text}
            disabled={busy}
            onChange={(event) => {
              setText(event.target.value);
              setTextEdited(true);
              setConfirmedValue(null);
            }}
          />
        </label>
      )}

      {mustConfirm && (
        <label>
          <input
            type="checkbox"
            checked={confirmed}
            disabled={busy}
            onChange={(event) => setConfirmedValue(event.target.checked ? currentValue : null)}
          />{" "}
          Tôi xác nhận ghi đè giá trị hiện tại bằng giá trị mới.
        </label>
      )}

      <div className="ai-apply-actions">
        <button
          type="button"
          className="app-btn app-btn-primary app-btn-sm"
          disabled={busy || !canApply(field, mode, selectedIds, text, confirmed)}
          onClick={() => void submit()}
        >
          {busy ? "Đang áp dụng…" : "Áp dụng vào bản nháp"}
        </button>
        <FloatingNotification
          message={notice?.text ?? null}
          intent={notice?.kind === "success" ? "success" : "error"}
          onDismiss={() => setNotice(null)}
        />
      </div>
    </article>
  );
}
