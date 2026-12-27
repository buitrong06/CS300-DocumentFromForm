import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { WORKSPACE_CREATE_ENTRY, useFocusFragment } from "../../app/entryFragments";
import { useDemoMode } from "../../app/demoMode";
import { ApiError } from "../../shared/api/http";
import { MockBadge, MockNote } from "../../shared/demo/MockBadge";
import { WorkspaceSignIn } from "./WorkspaceSignIn";
import type { WorkspaceRowView } from "./components/WorkspaceRow";
import { createdText, memberCountText } from "./components/labels";
import { createWorkspace, listWorkspaces } from "./api";
import { usePagedList } from "./usePagedList";
import { WorkspacesListView } from "./view/WorkspacesListView";
import { toMockWorkspace, toWorkspace } from "./view/adapters";
import { useMockPages } from "../../shared/demo/mockData";

export function WorkspacesPage() {
  useFocusFragment(WORKSPACE_CREATE_ENTRY);
  if (useDemoMode()) return <WorkspacesPageMock />;

  return <WorkspacesPageReal />;
}

function WorkspacesPageReal() {
  const navigate = useNavigate();
  const list = usePagedList(listWorkspaces);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);

  async function create() {
    if (creating || !name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const workspace = await createWorkspace(name);
      void navigate(`/app/workspaces/${workspace.id}`);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) setSignIn(true);
      setError(failure instanceof Error ? failure.message : "Không thể tạo không gian làm việc.");
    } finally {
      setCreating(false);
    }
  }

  if (signIn || (list.error instanceof ApiError && list.error.status === 401)) return <WorkspaceSignIn />;

  // The list endpoint carries no member count, so the secondary line is the creation date.
  const items: WorkspaceRowView[] = (list.page?.items ?? []).map((view) => {
    const workspace = toWorkspace(view);
    return {
      id: workspace.id,
      name: workspace.name,
      role: workspace.role,
      sub: createdText(workspace.createdAt),
    };
  });

  return (
    <WorkspacesListView
      items={items}
      loading={list.loading}
      error={list.error instanceof Error ? list.error.message : list.error ? "Không thể tải danh sách." : null}
      loadingMore={list.loadingMore}
      hasMore={Boolean(list.page?.next_cursor)}
      onRetry={list.reload}
      onLoadMore={() => void list.loadMore()}
      create={{
        value: name,
        onChange: setName,
        onSubmit: () => void create(),
        pending: creating,
        error,
      }}
    />
  );
}

interface MockWorkspaceItem {
  id: number;
  name: string;
  role: string;
  member_count: number;
}

interface MockWorkspaces {
  mock_data: boolean;
  mock_label: string;
  items: MockWorkspaceItem[];
  next_cursor?: string | null;
}

/** Demo body of `/app/workspaces`; renders the same rows from the `MOCK_DATA` cards. */
export function WorkspacesPageMock() {
  const { data, loading, error } = useMockPages<MockWorkspaces>("/api/workspaces");
  const [localItems, setLocalItems] = useState<MockWorkspaceItem[] | null>(null);
  const [name, setName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const items = localItems ?? data?.items ?? [];

  function create() {
    const trimmed = name.trim();
    if (trimmed === "") {
      setFormError("Tên workspace không được để trống.");
      return;
    }
    setLocalItems([
      { id: Date.now(), name: trimmed, role: "admin", member_count: 1 },
      ...items,
    ]);
    setName("");
    setFormError(null);
  }

  const rows: WorkspaceRowView[] = items.map((card) => {
    const workspace = toMockWorkspace(card);
    const count = typeof card.member_count === "number" ? card.member_count : 0;
    return {
      id: workspace.id,
      name: workspace.name,
      role: workspace.role,
      sub: memberCountText(count),
      trailing: <MockBadge label={data?.mock_label} />,
    };
  });

  return (
    <WorkspacesListView
      notice={<MockNote>Không gian làm việc tạo ở đây chỉ tồn tại trên màn hình minh hoạ.</MockNote>}
      items={rows}
      loading={loading && items.length === 0}
      error={error}
      loadingMore={false}
      hasMore={false}
      onRetry={() => window.location.reload()}
      onLoadMore={() => undefined}
      create={{
        value: name,
        onChange: (value) => {
          setName(value);
          if (formError) setFormError(null);
        },
        onSubmit: create,
        pending: false,
        error: formError,
      }}
    />
  );
}
