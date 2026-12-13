import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import type { EntityId, WorkspaceMemberView } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { getWorkspace, listActiveWorkspaceMembers } from "../workspaces/api";
import { createTask, listTemplatesForTask } from "./api";
import type { TemplateSummaryOption } from "./types";

/** Owner: TV2 (UC-B01 POST /api/workspaces/{workspace_id}/tasks). */
export function CreateTaskPage() {
  const { workspaceId } = useParams();
  const navigate = useNavigate();
  const parsedWorkspaceId = Number(workspaceId);

  const [templates, setTemplates] = useState<TemplateSummaryOption[]>([]);
  const [members, setMembers] = useState<WorkspaceMemberView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [templateId, setTemplateId] = useState<string>("");
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState<EntityId[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!Number.isInteger(parsedWorkspaceId) || parsedWorkspaceId <= 0) {
      const timer = window.setTimeout(() => {
        setLoadError("Mã Workspace không hợp lệ.");
        setLoading(false);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    const request = new AbortController();

    void getWorkspace(parsedWorkspaceId, request.signal)
      .then((workspace) => {
        if (!workspace.capabilities.can_assign) {
          throw new Error("Bạn không có quyền giao việc trong workspace này.");
        }
        return Promise.all([
          listTemplatesForTask(),
          listActiveWorkspaceMembers(parsedWorkspaceId, request.signal),
        ]);
      })
      .then(([templateRows, activeMembers]) => {
        if (request.signal.aborted) return;
        const published = templateRows.filter((t) => t.status === "published");
        setTemplates(published);
        setTemplateId((prev) => (prev || (published.length > 0 ? String(published[0].id) : "")));
        setMembers(activeMembers);
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return;
        setLoadError(error instanceof Error ? error.message : "Không thể tải dữ liệu biểu mẫu và thành viên.");
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });

    return () => request.abort();
  }, [parsedWorkspaceId]);

  const toggleAssignee = (userId: EntityId) => {
    setSelectedAssigneeIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!Number.isInteger(parsedWorkspaceId) || parsedWorkspaceId <= 0) return;

    setSubmitting(true);
    setSubmitError(null);
    setFieldErrors({});

    try {
      const response = await createTask(parsedWorkspaceId, {
        template_id: Number(templateId),
        title: title.trim(),
        assignee_ids: selectedAssigneeIds,
        instructions: instructions.trim() ? instructions.trim() : null,
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
      });
      navigate(`/app/tasks/${response.task.id}`);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.fieldErrors?.length) {
        const mapped: Record<string, string> = {};
        for (const item of error.fieldErrors) {
          mapped[item.field] = item.message;
        }
        setFieldErrors(mapped);
      }
      setSubmitError(error instanceof Error ? error.message : "Không thể giao việc.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <p>Đang tải dữ liệu giao việc…</p>;
  }

  if (loadError) {
    return (
      <section aria-label="Giao việc mới">
        <p role="alert">{loadError}</p>
        <Link to={`/app/workspaces/${workspaceId ?? ""}`}>Quay lại Workspace</Link>
      </section>
    );
  }

  return (
    <section aria-label="Giao việc mới">
      <div className="fapp-field-group">
        <Link className="fapp-back" to={`/app/workspaces/${parsedWorkspaceId}?tab=tasks`}>← Quay lại Workspace</Link>
      </div>
      <h2>Giao việc mới trong Workspace #{parsedWorkspaceId}</h2>

      {submitError && <p role="alert">{submitError}</p>}

      <form className="fapp-card fapp-stack" onSubmit={(e) => void handleSubmit(e)}>
        <div className="fapp-field-group">
          <label htmlFor="task-template-select">Mẫu tài liệu (đã xuất bản)</label>
          <select
            className="fapp-input"
            id="task-template-select"
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
            required
          >
            <option value="">Chọn mẫu tài liệu</option>
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}
              </option>
            ))}
          </select>
          {fieldErrors.template_id && <p role="alert">{fieldErrors.template_id}</p>}
        </div>

        <div className="fapp-field-group">
          <label htmlFor="task-title-input">Tiêu đề công việc</label>
          <input
            className="fapp-input"
            id="task-title-input"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            maxLength={255}
          />
          {fieldErrors.title && <p role="alert">{fieldErrors.title}</p>}
        </div>

        <div className="fapp-field-group">
          <label htmlFor="task-instructions-input">Hướng dẫn (tùy chọn)</label>
          <textarea
            className="fapp-input"
            id="task-instructions-input"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            rows={3}
          />
        </div>

        <div className="fapp-field-group">
          <label htmlFor="task-due-input">Hạn hoàn thành (tùy chọn)</label>
          <input
            className="fapp-input"
            id="task-due-input"
            type="datetime-local"
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
          />
          {fieldErrors.due_at && <p role="alert">{fieldErrors.due_at}</p>}
        </div>

        <fieldset className="fapp-recipient-list">
          <legend>Người nhận (chọn ít nhất 1 thành viên)</legend>
          {members.length === 0 ? (
            <p>Không có thành viên đang hoạt động.</p>
          ) : (
            members.map((member) => (
              <label key={member.user_id} className="fapp-switch">
                <input
                  type="checkbox"
                  checked={selectedAssigneeIds.includes(member.user_id)}
                  onChange={() => toggleAssignee(member.user_id)}
                />{" "}
                {member.display_name} ({member.role})
              </label>
            ))
          )}
          {fieldErrors.assignee_ids && <p role="alert">{fieldErrors.assignee_ids}</p>}
        </fieldset>

        <button
          type="submit"
          className="fapp-btn fapp-btn-primary"
          disabled={submitting || !templateId || !title.trim() || selectedAssigneeIds.length === 0}
        >
          {submitting ? "Đang giao việc…" : "Giao việc"}
        </button>
      </form>
    </section>
  );
}
