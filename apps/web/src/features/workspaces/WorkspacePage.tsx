import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";

import { listTemplates } from "../template-authoring/api";
import type { TemplateSummary } from "../template-authoring/formGeneration";
import { addMember, createTask, getWorkspace } from "./api";
import type { OutgoingTask, WorkspaceDetail, WorkspaceMember } from "./api";

function errorMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : "Không thể hoàn thành thao tác.";
}

const ASSIGNMENT_STATUS: Record<string, string> = {
  assigned: "Mới giao",
  in_progress: "Đang điền",
  submitted: "Đã nộp",
  approved: "Đã duyệt",
  revision_needed: "Cần sửa",
};

export function WorkspacePage({ workspaceId }: { workspaceId: string }) {
  const [workspace, setWorkspace] = useState<WorkspaceDetail | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getWorkspace(workspaceId)
      .then((data) => { if (active) setWorkspace(data); })
      .catch((cause: unknown) => { if (active) setError(errorMessage(cause)); });
    return () => { active = false; };
  }, [workspaceId]);

  function addToRoster(newMember: WorkspaceMember) {
    setWorkspace((current) => current && ({
      ...current,
      members: [...current.members.filter((member) => member.id !== newMember.id), newMember],
    }));
  }

  function addOutgoing(task: OutgoingTask) {
    setWorkspace((current) => current && ({
      ...current,
      outgoing_tasks: [task, ...current.outgoing_tasks],
    }));
    // Refresh the inbox as the current user can also be a recipient.
    void getWorkspace(workspaceId).then(({ assigned_tasks }) => {
      setWorkspace((current) => current && ({ ...current, assigned_tasks }));
    }).catch(() => {
      // The successful write is already shown in the outgoing list.
    });
  }

  if (error) return <p role="alert">{error}</p>;
  if (!workspace) return <p role="status">Đang tải Workspace…</p>;

  return (
    <>
      <header className="fapp-page-header">
        <div>
          <Link className="fapp-breadcrumb" to="/app/workspace">Workspace</Link>
          <h1 className="fapp-heading">{workspace.name}</h1>
        </div>
      </header>
      <section className="fapp-card">
        <h2 className="fapp-section-title">Việc được giao</h2>
        {!workspace.assigned_tasks.length && <p>Bạn chưa được giao việc trong Workspace này.</p>}
        <ul className="workspace-list">
          {workspace.assigned_tasks.map((task) => (
            <li key={task.assignment_id}>
              <div>
                <Link to={`/app/workspaces/${workspace.id}/drafts/${task.draft_id}`}>{task.title}</Link>
                {task.instructions && <p>{task.instructions}</p>}
              </div>
              <span>
                {ASSIGNMENT_STATUS[task.status] ?? task.status}
                {task.due_at && ` · Hạn ${new Date(task.due_at).toLocaleString("vi-VN")}`}
              </span>
            </li>
          ))}
        </ul>
      </section>
      {!!workspace.outgoing_tasks.length && (
        <section className="fapp-card">
          <h2 className="fapp-section-title">Việc đã giao</h2>
          <ul className="workspace-list">
            {workspace.outgoing_tasks.map((task) => (
              <li key={task.id}><strong>{task.title}</strong><span>{task.recipient_count} người nhận</span></li>
            ))}
          </ul>
        </section>
      )}
      {workspace.can_assign && <TaskForm workspace={workspace} onCreated={addOutgoing} />}
      {workspace.can_assign && (
        <section className="fapp-card">
          <h2 className="fapp-section-title">Thành viên</h2>
          <ul className="workspace-list">
            {workspace.members.map((member) => (
              <li key={member.id}><strong>{member.display_name}</strong><span>{member.email}</span></li>
            ))}
          </ul>
          {workspace.role === "admin" && <MemberForm workspaceId={workspace.id} onAdded={addToRoster} />}
        </section>
      )}
    </>
  );
}

function MemberForm({ workspaceId, onAdded }: {
  workspaceId: number;
  onAdded: (member: WorkspaceMember) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError("");
    try {
      onAdded(await addMember(workspaceId, String(data.get("email")), data.has("canAssign")));
      form.reset();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="workspace-form" onSubmit={(event) => void submit(event)}>
      <label>Email tài khoản<input name="email" type="email" required maxLength={255} /></label>
      <label className="workspace-check"><input type="checkbox" name="canAssign" /> Cho phép giao việc</label>
      {error && <p role="alert">{error}</p>}
      <button className="fapp-btn fapp-btn-secondary" disabled={busy}>Thêm thành viên</button>
    </form>
  );
}

function TaskForm({ workspace, onCreated }: {
  workspace: WorkspaceDetail;
  onCreated: (task: OutgoingTask) => void;
}) {
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listTemplates()
      .then((items) => { if (active) setTemplates(items.filter((item) => item.status === "published")); })
      .catch((cause: unknown) => { if (active) setError(errorMessage(cause)); });
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const recipients = data.getAll("assignees").map(Number);
    if (!recipients.length) {
      setError("Chọn ít nhất một người nhận.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      onCreated(await createTask(workspace.id, {
        title: String(data.get("title")),
        template_id: Number(data.get("template")),
        assignee_ids: recipients,
        instructions: String(data.get("instructions")),
        due_at: new Date(String(data.get("due"))).toISOString(),
      }));
      form.reset();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="fapp-card">
      <h2 className="fapp-section-title">Giao việc</h2>
      {templates?.length === 0 && <p>Hãy <Link to="/app/forms/new">tạo và xuất bản một mẫu</Link> để giao việc.</p>}
      {error && <p role="alert">{error}</p>}
      {!templates && !error && <p role="status">Đang tải mẫu đã xuất bản…</p>}
      {!!templates?.length && (
        <form className="workspace-form" onSubmit={(event) => void submit(event)}>
          <label>Tên công việc<input name="title" required maxLength={500} /></label>
          <label>Mẫu đã xuất bản<select name="template" required defaultValue="">
            <option value="" disabled>Chọn mẫu</option>
            {templates.map((template) => <option key={template.id} value={template.id}>{template.name} · v{template.version}</option>)}
          </select></label>
          <fieldset>
            <legend>Người nhận</legend>
            {workspace.members.map((member) => (
              <label className="workspace-check" key={member.id}>
                <input name="assignees" type="checkbox" value={member.id} /> {member.display_name} ({member.email})
              </label>
            ))}
          </fieldset>
          <label>Hạn nộp<input name="due" type="datetime-local" required /></label>
          <label>Hướng dẫn<textarea name="instructions" maxLength={4000} /></label>
          <button className="fapp-btn fapp-btn-primary" disabled={busy}>{busy ? "Đang giao…" : "Giao việc"}</button>
        </form>
      )}
    </section>
  );
}
