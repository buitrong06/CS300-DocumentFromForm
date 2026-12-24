import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";

import { useDemoMode } from "../../app/demoMode";
import { readNavBackState } from "../../app/navigation";
import type { EntityId, WorkspaceMemberView } from "../../shared/api/contracts";
import { MockBadge, MockNote } from "../../shared/demo/MockBadge";
import { ApiError } from "../../shared/api/http";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { SkeletonForm } from "../../shared/ui";
import { getWorkspace } from "../workspaces/api";
import { roleLabel } from "../workspaces/components/labels";
import { createTask, listTemplatesForTask, listWorkspaceMembersForTask } from "./api";
import { DateTimeConfirmField } from "./DateTimeConfirmField";
import type { TemplateSummaryOption } from "./types";
import "./taskScreens.css";

/** Owner: TV2 (UC-B01 POST /api/workspaces/{workspace_id}/tasks). */
export function CreateTaskPage() {
  const { workspaceId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const demoMode = useDemoMode();
  const personaRevision = useDevPersonaRevision();
  const parsedWorkspaceId = Number(workspaceId);
  const backState = readNavBackState(location.state);

  const [workspaceName, setWorkspaceName] = useState<string | null>(null);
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

    let cancelled = false;

    void getWorkspace(parsedWorkspaceId)
      .then((ws) => {
        if (!cancelled && ws?.name) setWorkspaceName(ws.name);
      })
      .catch(() => {
        // Optional metadata only; keep form functional even when getWorkspace is unmocked.
      });

    Promise.all([listTemplatesForTask(), listWorkspaceMembersForTask(parsedWorkspaceId)])
      .then(([templateRows, memberPage]) => {
        if (cancelled) return;
        const published = templateRows.filter((t) => t.status === "published");
        setTemplates(published);
        setTemplateId((prev) => (prev || (published.length > 0 ? String(published[0].id) : "")));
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
  }, [parsedWorkspaceId, personaRevision]);

  const toggleAssignee = (userId: EntityId) => {
    setSelectedAssigneeIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!Number.isInteger(parsedWorkspaceId) || parsedWorkspaceId <= 0) return;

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

  if (loadError) {
    return (
      <section className="tsk-page" aria-label="Giao việc mới">
        <Link className="app-back" to={backTo}>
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
        <Link className="app-back" to={backTo}>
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
              onChange={(e) => setTitle(e.target.value)}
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
              onChange={(e) => setInstructions(e.target.value)}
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
              onChange={setDueAt}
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
