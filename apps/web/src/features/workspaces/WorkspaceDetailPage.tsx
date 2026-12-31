import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";

import type { EntityId } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { useDemoMode } from "../../app/demoMode";
import { MockBadge, MockNote } from "../../shared/demo/MockBadge";
import { WorkspaceTasksList } from "../tasks/WorkspaceTasksList";
import { WorkspaceSignIn } from "./WorkspaceSignIn";
import { WorkspaceMembersMock } from "./WorkspaceMembers.mock";
import { WorkspaceOverview, type OverviewMemberPanel } from "./components/WorkspaceOverview";
import { getWorkspace, getWorkspaceDemo } from "./api";
import { SkeletonDetail } from "../../shared/ui";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { WorkspaceDetailView } from "./view/WorkspaceDetailView";
import { WorkspaceMembersPanel } from "./view/WorkspaceMembersPanel";
import { toWorkspace } from "./view/adapters";
import { useWorkspaceMembers, useWorkspaceMembersMock } from "./view/membersSource";
import { useDemoRecentTasks, useRecentWorkspaceTasks } from "./view/recentTasksState";
import { parseWorkspaceTab, workspaceTabHref, type Workspace } from "./view/types";

export function WorkspaceDetailPage() {
  const { workspaceId } = useParams();
  const id = Number(workspaceId);
  if (!Number.isSafeInteger(id) || id <= 0) return <p>Mã Workspace không hợp lệ.</p>;
  return <WorkspaceDetail key={id} id={id} />;
}

function WorkspaceDetail({ id }: { id: EntityId }) {
  const demoMode = useDemoMode();
  const personaRevision = useDevPersonaRevision();
  const [searchParams] = useSearchParams();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [revision, setRevision] = useState(0);
  const tab = parseWorkspaceTab(searchParams.get("tab"));
  const refresh = () => setRevision((current) => current + 1);

  useEffect(() => {
    const request = new AbortController();
    const loading = demoMode
      ? getWorkspaceDemo(id, request.signal)
      : getWorkspace(id, request.signal);
    void loading.then(
      (view) => {
        if (request.signal.aborted) return;
        setFailure(null);
        setWorkspace(toWorkspace(view));
      },
      (error: unknown) => {
        if (request.signal.aborted) return;
        setFailure(error);
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) setWorkspace(null);
      },
    );
    return () => request.abort();
  }, [id, demoMode, revision, personaRevision]);

  // The member count in the header needs the list on every tab; the mock-only
  // controls of the demo members tab render from the same `/mock` feed.
  const loaded = workspace !== null;
  const realMembers = useWorkspaceMembers(id, loaded && !demoMode);
  const demoMembers = useWorkspaceMembersMock(id, loaded && demoMode);
  const recent = useRecentWorkspaceTasks(id, loaded && !demoMode && tab === "overview");
  const demoRecent = useDemoRecentTasks(loaded && demoMode && tab === "overview");

  if (failure instanceof ApiError && failure.status === 401) return <WorkspaceSignIn />;

  if (!workspace) {
    return (
      <section aria-label="Không gian làm việc">
        <Link to="/app/workspaces" className="app-back">
          ← Không gian làm việc
        </Link>
        {failure ? (
          <div role="alert">
            <p>
              {failure instanceof Error ? failure.message : "Không thể tải không gian làm việc."}
            </p>
            <button type="button" className="app-btn app-btn-secondary" onClick={refresh}>
              Tải lại
            </button>
          </div>
        ) : (
          <SkeletonDetail label="Đang tải không gian làm việc…" />
        )}
      </section>
    );
  }

  const membersPanel: OverviewMemberPanel = demoMode ? demoMembers : realMembers;
  const memberCount =
    membersPanel.loading || membersPanel.error ? null : membersPanel.members.length;
  const recentPanel = demoMode ? demoRecent : recent;

  return (
    <WorkspaceDetailView
      workspace={workspace}
      activeTab={tab}
      memberCount={memberCount}
      notice={
        demoMode ? (
          <>
            <MockBadge />
            <MockNote>Workspace, thành viên và công việc ở đây là dữ liệu minh hoạ.</MockNote>
          </>
        ) : null
      }
      inviteAction={
        workspace.capabilities.can_manage_members ? (
          <Link
            to={workspaceTabHref(workspace.id, "members")}
            className="app-btn app-btn-primary"
          >
            + Mời thành viên
          </Link>
        ) : null
      }
    >
      {tab === "overview" && (
        <WorkspaceOverview
          workspace={workspace}
          membersPath={workspaceTabHref(workspace.id, "members")}
          tasksPath={workspaceTabHref(workspace.id, "tasks")}
          members={membersPanel}
          tasks={recentPanel}
        />
      )}
      {tab === "tasks" && (
        <div className="app-card">
          <WorkspaceTasksList workspace={workspace} />
        </div>
      )}
      {tab === "members" &&
        (demoMode ? (
          <WorkspaceMembersMock workspaceId={workspace.id} />
        ) : (
          <WorkspaceMembersPanel
            workspace={workspace}
            onChanged={() => {
              refresh();
              realMembers.reload();
            }}
          />
        ))}
    </WorkspaceDetailView>
  );
}
