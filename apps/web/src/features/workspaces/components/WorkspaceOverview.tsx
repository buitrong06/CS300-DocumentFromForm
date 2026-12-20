import { Link } from "react-router-dom";

import type { Workspace } from "../view/types";
import { SkeletonList } from "../../../shared/ui";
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

function CardHeader({ title }: { title: string; help?: string }) {
  return (
    <div style={{ marginBottom: 10 }}>
      <div className="app-section-title">{title}</div>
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
    <section className="app-overview-grid" aria-label="Tổng quan Workspace">
      <div className="app-card" aria-label="Thành viên Workspace">
        <CardHeader title="Thành viên" help="Tóm tắt thành viên, vai trò và quyền giao việc." />
        {members.loading && members.members.length === 0 && (
          <SkeletonList rows={3} label="Đang tải thành viên…" />
        )}
        {Boolean(members.error) && <p role="alert">{members.error}</p>}
        {!members.loading && !members.error && members.members.length === 0 && (
          <p>Chưa có thành viên.</p>
        )}
        {shownMembers.length > 0 && (
          <div className="app-row-list">
            {shownMembers.map((member) => (
              <WorkspaceMemberRow key={member.userId} member={member} />
            ))}
          </div>
        )}
        <div className="app-toolbar" style={{ marginTop: 12 }}>
          {hiddenMembers > 0 && (
            <span className="app-muted">và {hiddenMembers} thành viên khác</span>
          )}
          <Link to={membersPath} className="app-btn app-btn-secondary app-btn-sm">
            Xem tất cả thành viên
          </Link>
        </div>
      </div>

      <div className="app-card" aria-label="Công việc gần đây">
        <CardHeader title="Công việc gần đây" help={""} />
        {tasks.loading && tasks.tasks.length === 0 && (
          <SkeletonList rows={3} label="Đang tải công việc…" />
        )}
        {Boolean(tasks.error) && <p role="alert">{tasks.error}</p>}
        {!tasks.loading && !tasks.error && tasks.tasks.length === 0 && (
          <p>Chưa có công việc nào trong Workspace này.</p>
        )}
        {!tasks.loading && tasks.tasks.length > 0 && (
          <div className="app-row-list">
            {tasks.tasks.slice(0, OVERVIEW_TASK_LIMIT).map((task) => (
              <div key={task.id} className="app-row-item">
                <div className="app-row-activity">
                  <Link
                    to={tasks.taskHref ? tasks.taskHref(task) : `/app/tasks/${task.id}`}
                    state={
                      tasks.taskHref
                        ? undefined
                        : {
                            backTo: `/app/workspaces/${workspace.id}`,
                            backLabel: workspace.name,
                            navSection: "workspaces",
                          }
                    }
                    className="app-row-title app-row-activity-title"
                  >
                    {task.title}
                  </Link>
                  {task.sub && <div className="app-row-activity-time">{task.sub}</div>}
                  {task.dueLabel && <div className="app-row-activity-time">{task.dueLabel}</div>}
                </div>
                <span className={task.statusChip}>{task.statusLabel}</span>
              </div>
            ))}
          </div>
        )}
        <div className="app-toolbar" style={{ marginTop: 12 }}>
          <Link to={tasksPath} className="app-btn app-btn-secondary app-btn-sm">
            Xem tất cả công việc
          </Link>
        </div>
      </div>
    </section>
  );
}
