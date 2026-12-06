import { useParams, useSearchParams } from "react-router-dom";

import { useDemoMode } from "../../figma-app/demoMode";
import { WorkspaceTasksList } from "../tasks/WorkspaceTasksList";
import { WorkspaceMembersMock } from "./WorkspaceMembers.mock";

/** Owner: TV1 (workspace detail & members tab); TV2 provides WorkspaceTasksList for the tasks tab. */
export function WorkspaceDetailPage() {
  const { workspaceId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const demoMode = useDemoMode();
  const tab = searchParams.get("tab") === "members" ? "members" : "tasks";
  const parsedId = Number(workspaceId);

  return (
    <section aria-label="Chi tiết không gian làm việc">
      <div role="tablist" aria-label="Mục Workspace" className="fapp-toolbar">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "tasks"}
          className={
            tab === "tasks"
              ? "fapp-btn fapp-btn-primary fapp-btn-sm"
              : "fapp-btn fapp-btn-ghost fapp-btn-sm"
          }
          onClick={() => setSearchParams({ tab: "tasks" })}
        >
          Công việc
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "members"}
          className={
            tab === "members"
              ? "fapp-btn fapp-btn-primary fapp-btn-sm"
              : "fapp-btn fapp-btn-ghost fapp-btn-sm"
          }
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
      ) : demoMode ? (
        <WorkspaceMembersMock workspaceId={Number.isInteger(parsedId) && parsedId > 0 ? parsedId : 0} />
      ) : (
        <div>
          <h2>Thành viên Workspace #{workspaceId}</h2>
          <p>Placeholder cho TV1 — quản lý thành viên và quyền giao việc.</p>
        </div>
      )}
    </section>
  );
}
