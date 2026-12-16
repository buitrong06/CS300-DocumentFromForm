/**
 * Loading of Workspace member lists for the shared screens.
 *
 * The member list feeds both the overview summary and the members tab, so it is
 * loaded once per Workspace (and re-read after member actions).
 */
import { useCallback, useEffect, useState } from "react";

import { useDemoMode } from "../../../figma-app/demoMode";
import type { EntityId } from "../../../shared/api/contracts";
import { loadAllPages } from "../../../shared/demo/mockData";
import { listWorkspaceMembers } from "../api";
import type { WorkspaceMemberRowView } from "../components/WorkspaceMemberRow";
import { toWorkspaceMembers } from "./adapters";

export interface WorkspaceMembersState {
  members: WorkspaceMemberRowView[];
  loading: boolean;
  error: string | null;
  reload: () => void;
}

function errorText(failure: unknown, fallback: string): string {
  return failure instanceof Error ? failure.message : fallback;
}

function useMemberList(load: () => Promise<unknown>, enabled: boolean): WorkspaceMembersState {
  const [members, setMembers] = useState<WorkspaceMemberRowView[]>([]);
  // Starts unsettled: the loader only runs from the effect.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  // The loader runs whether or not the caller displays it: the header chip wants the
  // member count on every tab, and starting in the effect keeps every setState in the
  // async callbacks (a disabled list simply renders the settled value).
  useEffect(() => {
    let active = true;
    load().then(
      (page) => {
        if (!active) return;
        setMembers(toWorkspaceMembers((page as { items?: unknown })?.items));
        setLoading(false);
        setError(null);
      },
      (failure: unknown) => {
        if (!active) return;
        setError(errorText(failure, "Không thể tải thành viên."));
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [load, revision]);

  const reload = useCallback(() => setRevision((current) => current + 1), []);
  return {
    members: enabled ? members : [],
    loading: enabled && loading,
    error: enabled ? error : null,
    reload,
  };
}

/** One page of members from `GET /api/workspaces/{id}/members` (skipped in demo mode). */
export function useWorkspaceMembers(workspaceId: EntityId, enabled = true): WorkspaceMembersState {
  const demoMode = useDemoMode();
  const load = useCallback(
    () => listWorkspaceMembers(workspaceId, null),
    [workspaceId],
  );
  return useMemberList(load, enabled && !demoMode);
}

/** Overview summary from `/api/workspaces/{id}/members/mock`. */
export function useWorkspaceMembersMock(workspaceId: EntityId, enabled = true): WorkspaceMembersState {
  const load = useCallback(
    () => loadAllPages<{ items?: unknown }>(`/api/workspaces/${workspaceId}/members`),
    [workspaceId],
  );
  return useMemberList(load, enabled);
}
