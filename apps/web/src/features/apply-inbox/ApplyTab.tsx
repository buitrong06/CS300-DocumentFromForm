import { useCallback, useEffect, useState } from "react";

import type { EntityId } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { useDemoMode } from "../../figma-app/demoMode";
import { createDraft } from "../document-filling/api";
import { ApplyTabMock } from "./ApplyTab.mock";
import { getApplyOptions } from "./api";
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
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(
    async (target: EntityId | null) => {
      setError(null);
      try {
        setOptions(await getApplyOptions(taskId, { targetDraftId: target }));
      } catch (cause) {
        setError(loadErrorMessage(cause));
      }
    },
    [taskId],
  );

  useEffect(() => {
    // Load on mount / when the Task or chosen target changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(targetDraftId);
  }, [load, targetDraftId]);

  async function createPersonalDraft() {
    if (!options) return;
    setCreating(true);
    setError(null);
    try {
      const editor = await createDraft(options.template_id, "Bản tổng hợp kết quả");
      setTargetDraftId(editor.draft.id);
    } catch (cause) {
      setError(loadErrorMessage(cause));
    } finally {
      setCreating(false);
    }
  }

  const target = options?.target_draft ?? null;

  return (
    <section className="ai-apply" aria-label="Tích hợp kết quả">
      <h2>Tích hợp kết quả</h2>
      <p className="fapp-section-help">
        Chọn giá trị từ các bài nộp đã được duyệt và áp dụng thủ công vào bản nháp đích. Hệ thống
        không tự động cập nhật bản nháp khi một bài nộp được duyệt.
      </p>

      {error && (
        <p className="tsk-alert-notice" role="alert">
          {error}
        </p>
      )}
      {!options && !error && <p className="fapp-section-help">Đang tải…</p>}

      {options?.mode === "root_assigner" && (
        <div className="fapp-card ai-apply-target">
          <label>
            Bản nháp cá nhân đích{" "}
            <select
              className="fapp-input"
              style={{ width: "auto" }}
              value={targetDraftId ?? ""}
              onChange={(event) =>
                setTargetDraftId(event.target.value ? Number(event.target.value) : null)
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
            className="fapp-btn fapp-btn-secondary fapp-btn-sm"
            disabled={creating}
            onClick={() => void createPersonalDraft()}
          >
            {creating ? "Đang tạo…" : "Tạo bản nháp cá nhân mới"}
          </button>
        </div>
      )}

      {options?.mode === "parent_assignee" && target && (
        <p className="fapp-section-help">Bản nháp đích: bản nháp của bạn cho công việc này (v{target.version}).</p>
      )}

      {options && !target && options.mode === "root_assigner" && (
        <p className="fapp-section-help">Hãy chọn hoặc tạo một bản nháp cá nhân để xem các giá trị có thể áp dụng.</p>
      )}

      {options && target && options.fields.length === 0 && (
        <p className="fapp-section-help">Chưa có bài nộp đã duyệt nào có giá trị để tích hợp.</p>
      )}

      {options &&
        target &&
        options.fields.map((field) => (
          <ApplyFieldCard
            key={field.template_field_id}
            field={field}
            target={target}
            onChanged={() => void load(targetDraftId)}
          />
        ))}
    </section>
  );
}
