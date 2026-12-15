import { useCallback, useEffect, useState } from "react";

import { useDemoMode } from "../../../figma-app/demoMode";
import type { EntityId } from "../../../shared/api/contracts";
import { loadMock } from "../../../shared/demo/mockData";
import type { OverviewTaskRow } from "../components/WorkspaceOverview";
import { loadRecentWorkspaceTasks, toDemoRecentRows, toRecentTask } from "./recentTasks";

/** One-shot remote value that never calls setState synchronously inside the effect. */
function useRemote<T>(load: (() => Promise<T>) | null) {
  const [value, setValue] = useState<{ data: T | null; loading: boolean; error: string | null }>(
    { data: null, loading: load !== null, error: null },
  );

  useEffect(() => {
    if (!load) return;
    let active = true;
    load().then(
      (data) => {
        if (active) setValue({ data, loading: false, error: null });
      },
      (failure: unknown) => {
        if (!active) return;
        setValue({
          data: null,
          loading: false,
          error: failure instanceof Error ? failure.message : "Không thể tải dữ liệu.",
        });
      },
    );
    return () => {
      active = false;
    };
  }, [load]);

  return value;
}

export interface RecentTasksState {
  tasks: OverviewTaskRow[];
  loading: boolean;
  error: string | null;
  taskHref?: (task: OverviewTaskRow) => string;
}

/**
 * The overview's "Công việc gần đây" card. Uses the existing workspace task
 * list (no activity endpoint); demo mode swaps in its `/mock` twin through the
 * task API's `demoPath`.
 */
export function useRecentWorkspaceTasks(
  workspaceId: EntityId, enabled = true,
): RecentTasksState {
  const demoMode = useDemoMode();
  const load = useCallback(
    () => loadRecentWorkspaceTasks(workspaceId),
    [workspaceId],
  );
  const remote = useRemote(enabled ? load : null);
  return {
    tasks: (remote.data ?? []).map(toRecentTask),
    loading: enabled && remote.loading,
    error: enabled ? remote.error : null,
    taskHref: demoMode ? () => "/app/tasks" : undefined,
  };
}

/**
 * Demo overview rows come from `/api/me/assignments/mock`, which carries the
 * viewer's assignment status for each demo Task.
 */
export function useDemoRecentTasks(enabled = true): RecentTasksState {
  const load = useCallback(() => loadMock<{ items?: unknown }>("/api/me/assignments"), []);
  const remote = useRemote(enabled ? load : null);
  return {
    tasks: toDemoRecentRows(remote.data?.items),
    loading: enabled && remote.loading,
    error: enabled ? remote.error : null,
    taskHref: () => "/app/tasks",
  };
}

export { useRemote };
