import { useParams, useSearchParams } from "react-router-dom";

import { WorkspaceTasksList } from "../tasks/WorkspaceTasksList";

/** Owner: TV1 (workspace detail & members tab); TV2 provides WorkspaceTasksList for the tasks tab. */
export function WorkspaceDetailPage() {
  const { workspaceId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get("tab") === "members" ? "members" : "tasks";
  const parsedId = Number(workspaceId);

  return (
    <section aria-label="Chi tiết không gian làm việc">
      <div role="tablist" aria-label="Mục Workspace" style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "tasks"}
          onClick={() => setSearchParams({ tab: "tasks" })}
        >
          Công việc
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "members"}
          onClick={() => setSearchParams({ tab: "members" })}
        >
          Thành viên
        </button>
      </div>

      {tab === "tasks" ? (
        Number.isInteger(parsedId) && parsedId > 0 ? (
          <WorkspaceTasksList workspaceId={parsedId} />
        ) : (
          <p>Mã Workspace không hợp lệ.</p>
        )
      ) : (
        <div>
          <h2>Thành viên Workspace #{workspaceId}</h2>
          <p>Placeholder cho TV1 — quản lý thành viên và quyền giao việc.</p>
        </div>
      )}
    </section>
  );
}
