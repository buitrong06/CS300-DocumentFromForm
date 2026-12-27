import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import type { EntityId, WorkspaceMemberView } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { listActiveWorkspaceMembers } from "../workspaces/api";
import { createSubtask, getSubtaskOptions } from "./api";
import type { FieldScopeChoice, SubtaskOptionsResponse } from "./types";
import { DateTimeConfirmField } from "../tasks/DateTimeConfirmField";
import { previewSubtaskWarnings } from "./warnings";
import { SkeletonForm, SkeletonList } from "../../shared/ui";

export interface CreateSubtaskFormProps {
  parentAssignmentId: EntityId;
  onCancel: () => void;
  onCreated?: () => void;
}

export function CreateSubtaskForm({
  parentAssignmentId,
  onCancel,
  onCreated,
}: CreateSubtaskFormProps) {
  const navigate = useNavigate();
  const [options, setOptions] = useState<SubtaskOptionsResponse | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [optionsError, setOptionsError] = useState<string | null>(null);

  const [workspaceId, setWorkspaceId] = useState<number | "">("");
  const [members, setMembers] = useState<WorkspaceMemberView[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState<number[]>([]);

  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [fieldChoices, setFieldChoices] = useState<Record<number, FieldScopeChoice>>({});

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getSubtaskOptions(parentAssignmentId)
      .then((data) => {
        if (!active) return;
        setOptions(data);
        setOptionsError(null);
        if (data.workspaces.length > 0) {
          setLoadingMembers(true);
          setWorkspaceId(data.workspaces[0].id);
        }
        const defaults: Record<number, FieldScopeChoice> = {};
        for (const field of data.fields) {
          defaults[field.template_field_id] = "hidden";
        }
        setFieldChoices(defaults);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setOptionsError(err instanceof Error ? err.message : "Không thể tải tùy chọn việc con.");
      })
      .finally(() => {
        if (active) setLoadingOptions(false);
      });
    return () => {
      active = false;
    };
  }, [parentAssignmentId]);

  useEffect(() => {
    if (workspaceId === "") {
      return;
    }
    const request = new AbortController();
    listActiveWorkspaceMembers(workspaceId, request.signal)
      .then((items) => {
        if (request.signal.aborted) return;
        setMembers(items);
        setSelectedAssigneeIds([]);
      })
      .catch((failure: unknown) => {
        if (request.signal.aborted) return;
        setMembersError(failure instanceof Error ? failure.message : "Không thể tải danh sách thành viên.");
      })
      .finally(() => {
        if (!request.signal.aborted) setLoadingMembers(false);
      });
    return () => request.abort();
  }, [workspaceId]);

  const editableFieldIds = useMemo(
    () =>
      Object.entries(fieldChoices)
        .filter(([, mode]) => mode === "editable")
        .map(([id]) => Number(id)),
    [fieldChoices],
  );

  const readonlyFieldIds = useMemo(
    () =>
      Object.entries(fieldChoices)
        .filter(([, mode]) => mode === "readonly")
        .map(([id]) => Number(id)),
    [fieldChoices],
  );

  const liveWarnings = useMemo(() => {
    if (!options) return [];
    return previewSubtaskWarnings({
      editableFieldIds,
      siblingSubtasks: options.sibling_subtasks,
      dueAt,
      parentDueAt: options.parent_due_at,
    });
  }, [options, editableFieldIds, dueAt]);

  function toggleAssignee(userId: number) {
    setSelectedAssigneeIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);

    if (workspaceId === "") {
      setSubmitError("Vui lòng chọn không gian làm việc đích.");
      return;
    }
    if (!title.trim()) {
      setSubmitError("Tiêu đề việc con không được để trống.");
      return;
    }
    if (selectedAssigneeIds.length === 0) {
      setSubmitError("Vui lòng chọn ít nhất một người nhận việc.");
      return;
    }
    if (editableFieldIds.length === 0) {
      setSubmitError("Vui lòng chọn ít nhất một trường được phép chỉnh sửa.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await createSubtask(parentAssignmentId, {
        workspace_id: workspaceId,
        title: title.trim(),
        assignee_ids: selectedAssigneeIds,
        editable_template_field_ids: editableFieldIds,
        readonly_template_field_ids: readonlyFieldIds,
        instructions: instructions.trim() ? instructions.trim() : null,
        due_at: dueAt.trim() ? new Date(dueAt).toISOString() : null,
      });
      onCreated?.();
      navigate(`/app/tasks/${response.task.id}`);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.fieldErrors?.length) {
        setSubmitError(err.fieldErrors.map((fe) => fe.message).join(" "));
      } else {
        setSubmitError(err instanceof Error ? err.message : "Không thể tạo việc con.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loadingOptions) {
    return <SkeletonForm label="Đang tải tùy chọn giao việc con…" fields={5} />;
  }

  if (optionsError || !options) {
    return (
      <div role="alert">
        <p>{optionsError ?? "Không thể tải tùy chọn giao việc con."}</p>
        <button type="button" className="app-btn app-btn-secondary" onClick={onCancel}>
          Đóng
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-label="Tạo việc con mới"
      className="app-card app-stack"
    >
      <h3>Tạo việc con mới</h3>

      {options.workspaces.length === 0 && (
        <p role="alert">
          Bạn chưa có quyền giao việc ở không gian làm việc nào để tạo việc con.
        </p>
      )}

      <label className="app-field-group">
        <span>Không gian làm việc đích</span>
        <select
          className="app-input"
          value={workspaceId}
          onChange={(e) => {
            const nextId = e.target.value ? Number(e.target.value) : "";
            if (nextId === workspaceId) return;
            setWorkspaceId(nextId);
            setMembers([]);
            setMembersError(null);
            setSelectedAssigneeIds([]);
            setLoadingMembers(nextId !== "");
          }}
          required
        >
          <option value="">-- Chọn không gian làm việc --</option>
          {options.workspaces.map((ws) => (
            <option key={ws.id} value={ws.id}>
              {ws.name}
            </option>
          ))}
        </select>
      </label>

      <label className="app-field-group">
        <span>Tiêu đề việc con</span>
        <input
          className="app-input"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Ví dụ: Tính mục kinh phí dự kiến"
          required
        />
      </label>

      <label className="app-field-group">
        <span>Hướng dẫn (tùy chọn)</span>
        <textarea
          className="app-input"
          rows={2}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder="Ghi chú phạm vi hoặc yêu cầu cho người thực hiện…"
        />
      </label>

      <div className="app-field-group">
        <span>Hạn hoàn thành (tùy chọn)</span>
        <DateTimeConfirmField
          id="subtask-due-input"
          label="Hạn hoàn thành (tùy chọn)"
          value={dueAt}
          onChange={setDueAt}
        />
      </div>

      <fieldset className="app-recipient-list">
        <legend>Người nhận việc</legend>
        {loadingMembers ? (
          <SkeletonList rows={3} label="Đang tải danh sách thành viên…" />
        ) : membersError ? (
          <p role="alert">{membersError}</p>
        ) : members.length === 0 ? (
          <p>Không có thành viên khả dụng trong không gian làm việc này.</p>
        ) : (
          <div style={{ display: "grid", gap: 6 }}>
            {members.map((member) => (
              <label key={member.user_id} className="app-switch">
                <input
                  type="checkbox"
                  checked={selectedAssigneeIds.includes(member.user_id)}
                  onChange={() => toggleAssignee(member.user_id)}
                />
                <span>{member.display_name}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <fieldset className="app-recipient-list" aria-describedby="subtask-scope-guide">
        <legend>Phạm vi trường dữ liệu</legend>
        <ul id="subtask-scope-guide" className="app-muted">
          <li><strong>Được sửa</strong> — Người nhận điền trường này và đưa vào bài nộp.</li>
          <li><strong>Chỉ xem tham khảo</strong> — Chia sẻ giá trị hiện tại để người nhận đọc.</li>
          <li><strong>Ẩn</strong> — Không chia sẻ trường hay giá trị của trường.</li>
        </ul>
        <div style={{ display: "grid", gap: 8 }}>
          {options.fields.map((field) => {
            const canEdit = field.allowed_access_modes.includes("editable");
            const current = fieldChoices[field.template_field_id] ?? "hidden";
            return (
              <div
                key={field.template_field_id}
                className="app-toolbar-between app-scope-row"
              >
                <span>
                  <strong>{field.label}</strong>
                </span>
                <select
                  className="app-input"
                  aria-label={`Quyền trường ${field.label}`}
                  value={current}
                  onChange={(e) =>
                    setFieldChoices((prev) => ({
                      ...prev,
                      [field.template_field_id]: e.target.value as FieldScopeChoice,
                    }))
                  }
                >
                  <option value="hidden">Ẩn</option>
                  <option value="readonly">Chỉ xem tham khảo</option>
                  {canEdit && <option value="editable">Được sửa</option>}
                </select>
              </div>
            );
          })}
        </div>
      </fieldset>

      {liveWarnings.length > 0 && (
        <div
          role="status"
          style={{
            backgroundColor: "#fef3c7",
            border: "1px solid #f59e0b",
            borderRadius: 6,
            padding: 10,
          }}
        >
          <strong>Cảnh báo trước khi giao:</strong>
          <ul style={{ margin: "6px 0 0 18px" }}>
            {liveWarnings.map((warning) => (
              <li key={warning.code}>{warning.message}</li>
            ))}
          </ul>
        </div>
      )}

      {submitError && (
        <p role="alert" style={{ color: "#b91c1c" }}>
          {submitError}
        </p>
      )}

      <div className="app-toolbar">
        <button type="submit" className="app-btn app-btn-primary" disabled={submitting || options.workspaces.length === 0}>
          {submitting ? "Đang tạo việc con…" : "Xác nhận tạo việc con"}
        </button>
        <button type="button" className="app-btn app-btn-secondary" onClick={onCancel} disabled={submitting}>
          Hủy
        </button>
      </div>
    </form>
  );
}
