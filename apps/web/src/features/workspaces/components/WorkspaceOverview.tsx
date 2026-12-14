import { Link } from "react-router-dom";

import type { Workspace } from "../view/types";
import { WorkspaceMemberRow, type WorkspaceMemberRowView } from "./WorkspaceMemberRow";

const OVERVIEW_MEMBER_LIMIT = 4;
const OVERVIEW_TASK_LIMIT = 5;

export interface OverviewTaskRow {
  id: number;
  title: string;
  /** Secondary line, e.g. the template name. */
  sub: string;
  /** Status chip label and class. */
  statusLabel: string;
  statusChip: string;
  dueLabel?: string;
}

export interface OverviewMemberPanel {
  members: WorkspaceMemberRowView[];
  loading: boolean;
  error: string | null;
}

export interface OverviewTaskPanel {
  tasks: OverviewTaskRow[];
  /** When present the card links each task here instead of `/app/tasks/{id}`. */
  taskHref?: (task: OverviewTaskRow) => string;
  loading: boolean;
  error: string | null;
}

export interface WorkspaceOverviewProps {
  workspace: Workspace;
  membersPath: string;
  tasksPath: string;
  members: OverviewMemberPanel;
  tasks: OverviewTaskPanel;
}

function CardHeader({ title, help }: { title: string; help: string }) {
  return (
    <div style={{ marginBottom: 10 }}>
      <div className="fapp-section-title">{title}</div>
      <p className="fapp-section-help">{help}</p>
    </div>
  );
}

/**
 * "Tổng quan" tab: the TeamScreen two-card grid (members summary + the latest
 * workspace tasks) fed by plain view models from either data source.
 */
export function WorkspaceOverview({
  workspace, membersPath, tasksPath, members, tasks,
}: WorkspaceOverviewProps) {
  const shownMembers = members.members.slice(0, OVERVIEW_MEMBER_LIMIT);
  const hiddenMembers = members.members.length - shownMembers.length;

  return (
    <section className="fapp-overview-grid" aria-label="Tổng quan Workspace">
      <div className="fapp-card" aria-label="Thành viên Workspace">
        <CardHeader title="Thành viên" help="Tóm tắt thành viên, vai trò và quyền giao việc." />
        {members.loading && <p role="status">Đang tải thành viên…</p>}
        {Boolean(members.error) && <p role="alert">{members.error}</p>}
        {!members.loading && !members.error && members.members.length === 0 && (
          <p>Chưa có thành viên.</p>
        )}
        {shownMembers.length > 0 && (
          <div className="fapp-row-list">
            {shownMembers.map((member) => (
              <WorkspaceMemberRow key={member.userId} member={member} />
            ))}
          </div>
        )}
        <div className="fapp-toolbar" style={{ marginTop: 12 }}>
          {hiddenMembers > 0 && (
            <span className="fapp-section-help">và {hiddenMembers} thành viên khác</span>
          )}
          <Link to={membersPath} className="fapp-btn fapp-btn-secondary fapp-btn-sm">
            Xem tất cả thành viên
          </Link>
        </div>
      </div>

      <div className="fapp-card" aria-label="Công việc gần đây">
        <CardHeader title="Công việc gần đây" help={""} />
        {tasks.loading && <p role="status">Đang tải công việc…</p>}
        {Boolean(tasks.error) && <p role="alert">{tasks.error}</p>}
        {!tasks.loading && !tasks.error && tasks.tasks.length === 0 && (
          <p>Chưa có công việc nào trong Workspace này.</p>
        )}
        {!tasks.loading && tasks.tasks.length > 0 && (
          <div className="fapp-row-list">
            {tasks.tasks.slice(0, OVERVIEW_TASK_LIMIT).map((task) => (
              <div key={task.id} className="fapp-row-item">
                <div className="fapp-row-activity">
                  <Link
                    to={tasks.taskHref ? tasks.taskHref(task) : `/app/tasks/${task.id}`}
                    state={tasks.taskHref ? undefined : { backTo: tasksPath, backLabel: workspace.name }}
                    className="fapp-row-title fapp-row-activity-title"
                  >
                    {task.title}
                  </Link>
                  {task.sub && <div className="fapp-row-activity-time">{task.sub}</div>}
                  {task.dueLabel && <div className="fapp-row-activity-time">{task.dueLabel}</div>}
                </div>
                <span className={task.statusChip}>{task.statusLabel}</span>
              </div>
            ))}
          </div>
        )}
        <div className="fapp-toolbar" style={{ marginTop: 12 }}>
          <Link to={tasksPath} className="fapp-btn fapp-btn-secondary fapp-btn-sm">
            Xem tất cả công việc
          </Link>
        </div>
      </div>
    </section>
  );
}
