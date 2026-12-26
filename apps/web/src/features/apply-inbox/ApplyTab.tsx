import { useEffect, useState } from "react";

import type { EntityId } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { useDemoMode } from "../../app/demoMode";
import { createDraft } from "../document-filling/api";
import { ApplyTabMock } from "./ApplyTab.mock";
import { getApplyOptions } from "./api";
import { SkeletonList } from "../../shared/ui";
import { ApplyFieldCard } from "./ApplyFieldCard";
import type { ApplyOptions } from "./types";

export interface ApplyTabProps {
  taskId: EntityId;
}

function loadErrorMessage(cause: unknown): string {
  if (cause instanceof ApiError) {
    if (cause.status === 404) return "Bạn không có quyền tích hợp kết quả cho công việc này.";
    if (cause.code === "ASSIGNMENT_CANCELLED") {
      return "Phần việc này đã bị hủy nên không thể tích hợp kết quả.";
    }
  }
  return cause instanceof Error && cause.message ? cause.message : "Không thể tải dữ liệu tích hợp.";
}

/** Owner: TV5 (UC-B06 manual Apply tab inside TaskDetailPage). Nothing is applied automatically. */
export function ApplyTab({ taskId }: ApplyTabProps) {
  if (useDemoMode()) return <ApplyTabMock taskId={taskId} />;

  return <ApplyTabReal taskId={taskId} />;
}

function ApplyTabReal({ taskId }: ApplyTabProps) {
  const [options, setOptions] = useState<ApplyOptions | null>(null);
  const [targetDraftId, setTargetDraftId] = useState<EntityId | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let current = true;
    getApplyOptions(taskId, { targetDraftId })
      .then((loaded) => {
        if (!current) return;
        setOptions(loaded);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (current) setError(loadErrorMessage(cause));
      });
    return () => {
      current = false;
    };
  }, [reloadCount, targetDraftId, taskId]);

  function selectTarget(id: EntityId | null) {
    setError(null);
    setTargetDraftId(id);
  }

  async function createPersonalDraft() {
    if (!options) return;
    setCreating(true);
    setError(null);
    try {
      const editor = await createDraft(options.template_id, "Bản tổng hợp kết quả");
      selectTarget(editor.draft.id);
    } catch (cause) {
      setError(loadErrorMessage(cause));
    } finally {
      setCreating(false);
    }
  }

  // Until the chosen target has loaded, `options` still describes the previous one: never
  // show its fields under the new selection, or Apply would write to the wrong Draft.
  const targetLoaded =
    options?.mode !== "root_assigner" || (options.target_draft?.id ?? null) === targetDraftId;
  const target = targetLoaded ? (options?.target_draft ?? null) : null;

  return (
    <section className="ai-apply" aria-label="Tích hợp kết quả">
      <h2>Tích hợp kết quả</h2>

      {error && (
        <p className="tsk-alert-notice" role="alert">
          {error}
        </p>
      )}
      {(!options || !targetLoaded) && !error && <SkeletonList rows={4} label="Đang tải…" />}

      {options?.mode === "root_assigner" && (
        <div className="app-card ai-apply-target">
          <label>
            Bản nháp cá nhân đích{" "}
            <select
              className="app-input"
              style={{ width: "auto" }}
              value={targetDraftId ?? ""}
              onChange={(event) =>
                selectTarget(event.target.value ? Number(event.target.value) : null)
              }
            >
              <option value="">— Chọn bản nháp —</option>
              {options.targets.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} (v{item.version})
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="app-btn app-btn-secondary app-btn-sm"
            disabled={creating}
            onClick={() => void createPersonalDraft()}
          >
            {creating ? "Đang tạo…" : "Tạo bản nháp cá nhân mới"}
          </button>
        </div>
      )}

      {options?.mode === "parent_assignee" && target && (
        <p className="app-muted">Bản nháp đích: bản nháp của bạn cho công việc này (v{target.version}).</p>
      )}

      {options?.mode === "root_assigner" && targetDraftId === null && (
        <p className="app-muted">Hãy chọn hoặc tạo một bản nháp cá nhân để xem các giá trị có thể áp dụng.</p>
      )}

      {options && target && options.fields.length === 0 && (
        <p className="app-muted">Chưa có bài nộp đã duyệt nào có giá trị để tích hợp.</p>
      )}

      {options &&
        target &&
        options.fields.map((field) => (
          <ApplyFieldCard
            key={field.template_field_id}
            field={field}
            target={target}
            onChanged={() => setReloadCount((count) => count + 1)}
          />
        ))}
    </section>
  );
}
