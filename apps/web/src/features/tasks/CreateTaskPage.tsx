import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { useDemoMode } from "../../app/demoMode";
import { readNavBackState } from "../../app/navigation";
import type { EntityId, WorkspaceMemberView } from "../../shared/api/contracts";
import { MockBadge, MockNote } from "../../shared/demo/MockBadge";
import { ApiError } from "../../shared/api/http";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { SkeletonForm } from "../../shared/ui";
import { useAuth } from "../auth/useAuth";
import { getWorkspace, getWorkspaceDemo } from "../workspaces/api";
import { roleLabel } from "../workspaces/components/labels";
import { createTask, listTemplatesForTask, listWorkspaceMembersForTask } from "./api";
import { DateTimeConfirmField } from "./DateTimeConfirmField";
import type { TemplateSummaryOption } from "./types";
import "./taskScreens.css";

const EMPTY_TASK_FORM = { title: "", instructions: "", dueAt: "", assigneeIds: [] as EntityId[] };
type TaskForm = typeof EMPTY_TASK_FORM;

function restoreTaskForm(state: unknown, workspaceId: number, userId: number | undefined): TaskForm {
  if (!state || typeof state !== "object" || !("taskForm" in state) || !userId) return EMPTY_TASK_FORM;
  const data = state.taskForm;
  if (!data || typeof data !== "object") return EMPTY_TASK_FORM;
  const form = data as Record<string, unknown>;
  if (form.workspaceId !== workspaceId || form.userId !== userId ||
      typeof form.title !== "string" || typeof form.instructions !== "string" || typeof form.dueAt !== "string" ||
      !Array.isArray(form.assigneeIds) || !form.assigneeIds.every((id) => Number.isSafeInteger(id) && id > 0)) {
    return EMPTY_TASK_FORM;
  }
  return { title: form.title, instructions: form.instructions, dueAt: form.dueAt, assigneeIds: form.assigneeIds };
}

/** Owner: TV2 (UC-B01 POST /api/workspaces/{workspace_id}/tasks). */
export function CreateTaskPage() {
  const { workspaceId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const { user } = useAuth();
  const demoMode = useDemoMode();
  const personaRevision = useDevPersonaRevision();
  const parsedWorkspaceId = Number(workspaceId);
  const backState = readNavBackState(location.state);

  const [workspaceName, setWorkspaceName] = useState<string | null>(null);
  const [templates, setTemplates] = useState<TemplateSummaryOption[]>([]);
  const [members, setMembers] = useState<WorkspaceMemberView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [editedForm, setEditedForm] = useState<{ personaRevision: number; form: TaskForm } | null>(null);
  const form = editedForm?.personaRevision === personaRevision
    ? editedForm.form
    : restoreTaskForm(location.state, parsedWorkspaceId, user?.id);
  const { title, instructions, dueAt } = form;
  const selectedAssigneeIds = form.assigneeIds.filter((id) => members.some((member) => member.user_id === id));
  const requestedTemplate = search.get("templateId");
  const requestedTemplateUnavailable = Boolean(requestedTemplate && !templates.some((item) => String(item.id) === requestedTemplate));
  const templateId = requestedTemplate !== null
    ? requestedTemplateUnavailable ? "" : requestedTemplate
    : String(templates[0]?.id ?? "");

  function editForm(changes: Partial<TaskForm>) {
    setEditedForm({ personaRevision, form: { ...form, ...changes } });
  }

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

    let cancelled = false;

    void Promise.resolve().then(async () => {
      if (cancelled) return;
      setLoading(true);
      setLoadError(null);
      const workspace = await (demoMode ? getWorkspaceDemo(parsedWorkspaceId) : getWorkspace(parsedWorkspaceId));
      if (cancelled) return;
      setWorkspaceName(workspace.name);
      if (!workspace.capabilities.can_assign) {
        setLoadError("Bạn không có quyền giao việc trong không gian làm việc này.");
        return;
      }
      const [templateRows, memberPage] = await Promise.all([
        listTemplatesForTask(), listWorkspaceMembersForTask(parsedWorkspaceId),
      ]);
      if (cancelled) return;
      setTemplates(templateRows.filter((t) => t.status === "published"));
      setMembers(memberPage.items.filter((m) => m.is_active));
    })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : "Không thể tải dữ liệu biểu mẫu và thành viên.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [demoMode, parsedWorkspaceId, personaRevision]);

  const toggleAssignee = (userId: EntityId) => {
    editForm({ assigneeIds: selectedAssigneeIds.includes(userId)
      ? selectedAssigneeIds.filter((id) => id !== userId)
      : [...selectedAssigneeIds, userId] });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (loading || loadError || !templateId || !title.trim() || selectedAssigneeIds.length === 0 || submitting) return;

    if (demoMode) {
      // Demo mode: nothing is written; open the mock Task detail instead.
      setFieldErrors({});
      navigate("/app/tasks/1");
      return;
    }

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
      navigate(`/app/tasks/${response.task.id}`, {
        state: {
          backTo: `/app/workspaces/${parsedWorkspaceId}?tab=tasks`,
          backLabel: workspaceName ?? `Workspace #${parsedWorkspaceId}`,
          navSection: "workspaces",
        },
      });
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
    return <SkeletonForm label="Đang tải dữ liệu giao việc…" fields={5} />;
  }

  const resolvedWorkspaceLabel = workspaceName ?? `Workspace #${parsedWorkspaceId}`;
  const backTo = backState?.backTo ?? `/app/workspaces/${workspaceId ?? ""}`;
  const backLabel = backState?.backLabel ?? resolvedWorkspaceLabel;
  const templateCreationState = {
    backTo: `${location.pathname}${location.search}${location.hash}`,
    backLabel: "Giao việc mới",
    navSection: backState?.navSection ?? "workspaces",
    backState: {
      ...backState,
      taskForm: { ...form, assigneeIds: selectedAssigneeIds, workspaceId: parsedWorkspaceId, userId: user?.id },
    },
  };

  if (loadError) {
    return (
      <section className="tsk-page" aria-label="Giao việc mới">
        <Link className="app-back" to={backTo} state={backState?.backState}>
          ← {backLabel}
        </Link>
        <p className="tsk-alert-notice" role="alert">
          {loadError}
        </p>
      </section>
    );
  }

  return (
    <section className="tsk-page" aria-label="Giao việc mới">
      <nav className="app-breadcrumb-bar" aria-label="Đường dẫn điều hướng">
        <Link className="app-back" to={backTo} state={backState?.backState}>
          ← {backLabel}
        </Link>
        <span className="app-breadcrumb-trail">
          <Link to="/app/workspaces">Không gian làm việc</Link>
          <span aria-hidden="true">›</span>
          <Link to={`/app/workspaces/${parsedWorkspaceId}`}>{resolvedWorkspaceLabel}</Link>
          <span aria-hidden="true">›</span>
          <strong>Giao việc mới</strong>
        </span>
      </nav>

      <div className="app-card app-stack" style={{ maxWidth: 720 }}>
        <div className="app-toolbar">
          <h2 className="app-section-title" style={{ margin: 0 }}>
            Giao việc mới trong {resolvedWorkspaceLabel}
          </h2>
          {demoMode && <MockBadge />}
        </div>
        {demoMode && (
          <MockNote>
            Chế độ minh hoạ: biểu mẫu không gửi lên máy chủ, chỉ mở trang công việc giả lập.
          </MockNote>
        )}

        {submitError && (
          <p className="tsk-alert-notice" role="alert">
            {submitError}
          </p>
        )}

        <form className="app-stack" onSubmit={(e) => void handleSubmit(e)}>
          <div className="app-field-group">
            <label className="app-field-label" htmlFor="task-template-select">
              Mẫu tài liệu (đã xuất bản)
            </label>
            <select
              id="task-template-select"
              className="app-input"
              value={templateId}
              onChange={(event) => {
                const next = new URLSearchParams(search);
                next.set("templateId", event.target.value);
                setSearch(next, { replace: true, state: location.state });
              }}
              required
            >
              <option value="">Chọn mẫu tài liệu</option>
              {templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                </option>
              ))}
            </select>
            {requestedTemplateUnavailable && templates.length > 0 && (
              <p role="status" className="app-muted">Mẫu biểu đã chọn không còn khả dụng. Hãy chọn mẫu khác.</p>
            )}
            {templates.length === 0 && (
              <div className="tsk-empty-card">
                <p>Chưa có Mẫu biểu đã xuất bản để giao việc.</p>
                <Link className="app-btn app-btn-secondary app-btn-sm" to="/app/forms/new" state={templateCreationState}>
                  Tạo &amp; xuất bản Mẫu biểu
                </Link>
              </div>
            )}
            {fieldErrors.template_id && (
              <p className="tsk-field-error" role="alert">
                {fieldErrors.template_id}
              </p>
            )}
          </div>

          <div className="app-field-group">
            <label className="app-field-label" htmlFor="task-title-input">
              Tiêu đề công việc
            </label>
            <input
              id="task-title-input"
              className="app-input"
              type="text"
              placeholder="Ví dụ: Lập tờ trình kinh phí…"
              value={title}
              onChange={(e) => editForm({ title: e.target.value })}
              required
              maxLength={255}
            />
            {fieldErrors.title && (
              <p className="tsk-field-error" role="alert">
                {fieldErrors.title}
              </p>
            )}
          </div>

          <div className="app-field-group">
            <label className="app-field-label" htmlFor="task-instructions-input">
              Hướng dẫn (tùy chọn)
            </label>
            <textarea
              id="task-instructions-input"
              className="app-input"
              placeholder="Ghi chú phạm vi hoặc yêu cầu thực hiện…"
              value={instructions}
              onChange={(e) => editForm({ instructions: e.target.value })}
              rows={3}
            />
          </div>

          <div className="app-field-group">
            <label className="app-field-label" htmlFor="task-due-input-trigger">
              Hạn hoàn thành (tùy chọn)
            </label>
            <DateTimeConfirmField
              id="task-due-input"
              label="Hạn hoàn thành (tùy chọn)"
              value={dueAt}
              onChange={(value) => editForm({ dueAt: value })}
            />
            {fieldErrors.due_at && (
              <p className="tsk-field-error" role="alert">
                {fieldErrors.due_at}
              </p>
            )}
          </div>

          <fieldset className="tsk-fieldset">
            <legend>Người nhận (chọn ít nhất 1 thành viên)</legend>
            {members.length === 0 ? (
              <p className="app-muted">Không có thành viên đang hoạt động.</p>
            ) : (
              <div className="tsk-checkbox-grid">
                {members.map((member) => (
                  <label key={member.user_id} className="app-switch">
                    <input
                      type="checkbox"
                      checked={selectedAssigneeIds.includes(member.user_id)}
                      onChange={() => toggleAssignee(member.user_id)}
                    />{" "}
                    <span>
                      {member.display_name} ({roleLabel(member.role)})
                    </span>
                  </label>
                ))}
              </div>
            )}
            {fieldErrors.assignee_ids && (
              <p className="tsk-field-error" role="alert">
                {fieldErrors.assignee_ids}
              </p>
            )}
          </fieldset>

          <div>
            <button
              type="submit"
              className="app-btn app-btn-primary"
              disabled={submitting || !templateId || !title.trim() || selectedAssigneeIds.length === 0}
            >
              {submitting ? "Đang giao việc…" : "Giao việc"}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
