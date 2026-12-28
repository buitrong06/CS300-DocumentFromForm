import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";

import type { EntityId } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { useDemoMode } from "../../app/demoMode";
import { readNavBackState, type NavBackState } from "../../app/navigation";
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
  const demoMode = useDemoMode();
  const personaRevision = useDevPersonaRevision();
  if (demoMode) return <ApplyTabMock taskId={taskId} />;

  return <ApplyTabReal key={`${taskId}:${personaRevision}`} taskId={taskId} />;
}

function ApplyTabReal({ taskId }: ApplyTabProps) {
  const location = useLocation();
  const [search, setSearch] = useSearchParams();
  const requestedTarget = Number(search.get("targetDraftId"));
  const targetDraftId = Number.isSafeInteger(requestedTarget) && requestedTarget > 0 ? requestedTarget : null;
  const [options, setOptions] = useState<ApplyOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    async function load() {
      setError(null);
      try {
        const loaded = await getApplyOptions(taskId, { targetDraftId });
        if (current) setOptions(loaded);
      } catch (cause) {
        if (current) setError(loadErrorMessage(cause));
      }
    }
    void load();
    return () => { current = false; };
  }, [reload, targetDraftId, taskId]);

  function selectTarget(target: EntityId | null) {
    setError(null);
    const next = new URLSearchParams(search);
    if (target === null) next.delete("targetDraftId");
    else next.set("targetDraftId", String(target));
    setSearch(next, { replace: true, state: location.state });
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

  const targetLoaded =
    options?.mode !== "root_assigner" || (options.target_draft?.id ?? null) === targetDraftId;
  const target = !error && targetLoaded ? (options?.target_draft ?? null) : null;
  const returnToApply: NavBackState = {
    backTo: `${location.pathname}${location.search}${location.hash}`,
    backLabel: "Về tích hợp kết quả",
    navSection: readNavBackState(location.state)?.navSection ?? "tasks",
    backState: location.state,
  };

  return (
    <section className="ai-apply" aria-label="Tích hợp kết quả">
      <h2>Tích hợp kết quả</h2>

      {error && (
        <div className="tsk-alert-notice" role="alert">
          <p>{error}</p>
          {targetDraftId !== null && (
            <button type="button" className="app-btn app-btn-secondary app-btn-sm" onClick={() => selectTarget(null)}>
              Chọn lại bản nháp
            </button>
          )}
        </div>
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

      {target && (
        <div className="app-toolbar">
          <Link className="app-btn app-btn-secondary app-btn-sm" to={`/app/drafts/${target.id}`} state={returnToApply}>
            Mở bản nháp đích
          </Link>
        </div>
      )}

      {options?.mode === "root_assigner" && targetDraftId === null && !error && (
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
            onChanged={() => setReload((count) => count + 1)}
          />
        ))}
    </section>
  );
}
