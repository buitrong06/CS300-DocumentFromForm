import { Link } from "react-router-dom";

import type { EntityId } from "../../shared/api/contracts";

export interface WorkspaceTasksListProps {
  workspaceId: EntityId;
}

/** Owner: TV2 (GET /api/workspaces/{workspace_id}/tasks). Embedded inside TV1 WorkspaceDetailPage. */
export function WorkspaceTasksList({ workspaceId }: WorkspaceTasksListProps) {
  return (
    <section aria-label="Danh sách công việc trong Workspace">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <h2>Công việc của Workspace #{workspaceId}</h2>
        <Link to={`/app/workspaces/${workspaceId}/tasks/new`}>Giao việc mới</Link>
      </div>
      <p>Placeholder cho TV2 — danh sách Task theo Workspace và bộ lọc tiến độ.</p>
    </section>
  );
}
