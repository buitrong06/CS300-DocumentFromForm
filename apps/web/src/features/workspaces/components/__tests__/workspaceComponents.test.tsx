// @vitest-environment jsdom

import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { initialOf } from "../initialOf";
import { WorkspaceMemberRow, type WorkspaceMemberRowView } from "../WorkspaceMemberRow";
import { WorkspaceOverview } from "../WorkspaceOverview";
import { WorkspaceRow } from "../WorkspaceRow";
import { WorkspacesListView } from "../../view/WorkspacesListView";
import { WorkspaceDetailView } from "../../view/WorkspaceDetailView";
import { parseWorkspaceTab, workspaceTabHref, type Workspace } from "../../view/types";
import { click, createTestView, typeText } from "../../__tests__/dom";

const workspace: Workspace = {
  id: 12,
  name: "Ban Truyền thông",
  role: "member",
  capabilities: { can_manage_members: false, can_assign: false },
  createdAt: "2026-12-06T08:00:00Z",
};

const members: WorkspaceMemberRowView[] = [
  { userId: 1, displayName: "Trưởng ban Bình", role: "admin", canAssign: false, isActive: true },
  { userId: 2, displayName: "Phó ban Chi", role: "member", canAssign: false, isActive: true },
  { userId: 3, displayName: "Phó ban Khánh", role: "member", canAssign: true, isActive: true },
  { userId: 4, displayName: "Lê Gia Phúc", role: "member", canAssign: false, isActive: false },
  { userId: 5, displayName: "Nguyễn Minh Anh", role: "member", canAssign: false, isActive: true },
];

const view = createTestView();

describe("initialOf", () => {
  it("uses the given (last) name word, matching the TeamScreen avatars", () => {
    expect(initialOf("Nguyễn Hoàng Thuận Phát")).toBe("P");
    expect(initialOf("Lê Gia Phúc")).toBe("P");
    expect(initialOf("Đặng Văn Đức")).toBe("Đ");
    expect(initialOf("  An  ")).toBe("A");
    expect(initialOf("")).toBe("?");
    expect(initialOf(null)).toBe("?");
  });
});

describe("WorkspaceRow", () => {
  it("renders avatar initial, linked title, secondary line and role chip", async () => {
    await view.render(
      <MemoryRouter>
        <ul className="app-row-list">
          <WorkspaceRow
            workspace={{ id: 3, name: "Ban Tổ chức", role: "admin", sub: "5 thành viên" }}
          />
        </ul>
      </MemoryRouter>,
    );
    const row = view.element("li.app-row-item");
    expect(row.querySelector(".app-avatar-circle")?.textContent).toBe("C");
    expect(view.element("a.app-row-title")).toHaveProperty("pathname", "/app/workspaces/3");
    expect(row.querySelector(".app-row-sub")?.textContent).toBe("5 thành viên");
    expect(row.querySelector(".app-chip-violet")?.textContent).toBe("Quản trị viên");
  });
});

describe("WorkspaceMemberRow", () => {
  it("shows role, assign permission and active/locked status chips", async () => {
    await view.render(
      <MemoryRouter>
        <ul className="app-row-list">
          {members.map((member) => <WorkspaceMemberRow key={member.userId} member={member} />)}
        </ul>
      </MemoryRouter>,
    );
    const rows = [...view.container.querySelectorAll("li.app-row-item")];
    expect(rows[0]?.textContent).toContain("Quản trị viên");
    expect(rows[0]?.textContent).toContain("Có quyền giao việc theo vai trò quản trị viên");
    expect(rows[2]?.textContent).toContain("Có quyền giao việc");
    expect(rows[1]?.textContent).toContain("Không có quyền giao việc");
    expect(rows[3]?.textContent).toContain("Đã khóa");
    expect(rows[3]?.querySelector(".app-avatar-circle")?.textContent).toBe("P");
    expect(rows[0]?.querySelectorAll(".app-chip")).toHaveLength(2);
  });
});

describe("WorkspaceOverview", () => {
  const renderOverview = (options: {
    members?: WorkspaceMemberRowView[];
    memberLoading?: boolean;
    memberError?: string | null;
    tasks?: Parameters<typeof WorkspaceOverview>[0]["tasks"];
  } = {}) => view.render(
    <MemoryRouter>
      <WorkspaceOverview
        workspace={workspace}
        membersPath={workspaceTabHref(workspace.id, "members")}
        tasksPath={workspaceTabHref(workspace.id, "tasks")}
        members={{
          members: options.members ?? members,
          loading: options.memberLoading ?? false,
          error: options.memberError ?? null,
        }}
        tasks={options.tasks ?? {
          tasks: [
            {
              id: 7, title: "Lập tờ trình kinh phí", sub: "Tờ trình kinh phí",
              statusLabel: "Đang hoạt động", statusChip: "app-chip app-chip-gray",
              dueLabel: "Hạn nộp 20/12/2026",
            },
            {
              id: 9, title: "Báo cáo tổng kết", sub: "Báo cáo",
              statusLabel: "Đã huỷ", statusChip: "app-chip app-chip-red",
            },
          ],
          loading: false,
          error: null,
        }}
      />
    </MemoryRouter>,
  );

  it("summarises the members and links to the members tab", async () => {
    await renderOverview();
    const card = view.element('[aria-label="Thành viên Workspace"]');
    const rows = card.querySelectorAll("li.app-row-item");
    expect(rows).toHaveLength(4);
    expect(card.textContent).toContain("và 1 thành viên khác");
    expect(card.querySelector("a")?.getAttribute("href")).toBe("/app/workspaces/12?tab=members");
    expect(card.querySelector("input")).toBeNull();
  });

  it("lists the recent tasks with links and status chips", async () => {
    await renderOverview();
    const card = view.element('[aria-label="Công việc gần đây"]');
    expect(card.textContent).toContain("Lập tờ trình kinh phí");
    expect(card.textContent).toContain("Hạn nộp 20/12/2026");
    expect(card.querySelector('a[href="/app/tasks/7"]')).not.toBeNull();
    expect(card.querySelector(".app-chip-red")?.textContent).toBe("Đã huỷ");
    expect(card.querySelector("a.app-btn")?.getAttribute("href")).toBe("/app/workspaces/12?tab=tasks");
  });

  it("keeps loading and empty states inside the cards", async () => {
    await renderOverview({ members: [], memberLoading: true, tasks: { tasks: [], loading: false, error: null } });
    expect(view.element('[aria-label="Thành viên Workspace"] [role="status"]').getAttribute("aria-label")).toContain("Đang tải");
    expect(view.container.querySelector('[aria-label="Thành viên Workspace"] .ui-skeleton-list')).not.toBeNull();
    expect(view.element('[aria-label="Công việc gần đây"]').textContent).toContain("Chưa có công việc");

    await renderOverview({ members: [], tasks: { tasks: [], loading: false, error: null } });
    expect(view.element('[aria-label="Thành viên Workspace"]').textContent).toContain("Chưa có thành viên");
  });

  it("surfaces load failures as alerts", async () => {
    await renderOverview({ memberError: "Không thể tải thành viên." });
    expect(view.element('[aria-label="Thành viên Workspace"] [role="alert"]').textContent)
      .toBe("Không thể tải thành viên.");
  });
});

describe("WorkspacesListView", () => {
  const create = (onSubmit: () => void) => ({
    value: "Ban điều phối", onChange: () => undefined, onSubmit, pending: false, error: null,
  });

  it("submits the create form once and renders rows", async () => {
    let submitted = 0;
    await view.render(
      <MemoryRouter>
        <WorkspacesListView
          items={[{ id: 1, name: "Ban Tổ chức", role: "admin", sub: "Tạo ngày 06/12/2026" }]}
          loading={false} error={null} loadingMore={false} hasMore={false}
          onRetry={() => undefined} onLoadMore={() => undefined}
          create={create(() => { submitted += 1; })}
        />
      </MemoryRouter>,
    );
    await click(view.button("Tạo"));
    expect(submitted).toBe(1);
    expect(view.element<HTMLInputElement>('[aria-label="Tên không gian làm việc mới"]').value).toBe("Ban điều phối");
  });

  it("disables the primary action while the name is blank", async () => {
    let value = "";
    const rendered = () => (
      <MemoryRouter>
        <WorkspacesListView
          items={[]} loading={false} error={null} loadingMore={false} hasMore={false}
          onRetry={() => undefined} onLoadMore={() => undefined}
          create={{ value, onChange: (next) => { value = next; }, onSubmit: () => undefined, pending: false, error: null }}
        />
      </MemoryRouter>
    );
    await view.render(rendered());
    expect(view.button("Tạo").disabled).toBe(true);
    await typeText(view.element<HTMLInputElement>('[aria-label="Tên không gian làm việc mới"]'), "Nhóm mới");
    await view.render(rendered());
    expect(view.button("Tạo").disabled).toBe(false);
  });

  it("filters the rows by name without touching the create field", async () => {
    const calls: string[] = [];
    const render = (value: string) => (
      <MemoryRouter>
        <WorkspacesListView
          items={[
            { id: 1, name: "Ban Tổ chức", role: "admin", sub: "5 thành viên" },
            { id: 2, name: "Đội Kinh phí", role: "member", sub: "3 thành viên" },
          ]}
          loading={false} error={null} loadingMore={false} hasMore={false}
          onRetry={() => undefined} onLoadMore={() => undefined}
          create={{ value, onChange: (next) => calls.push(next), onSubmit: () => undefined, pending: false, error: null }}
        />
      </MemoryRouter>
    );
    await view.render(render(""));
    const search = view.element<HTMLInputElement>('[aria-label="Tìm không gian làm việc"]');
    await typeText(search, "kinh");
    // The search box owns its own state: typing must not edit the create name.
    expect(calls).toEqual([]);
    expect(view.element<HTMLInputElement>('[aria-label="Tên không gian làm việc mới"]').value).toBe("");
    const rows = [...view.container.querySelectorAll("ul.app-row-list > li")];
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Đội Kinh phí"),
    ]);

    await typeText(search, "zzz");
    expect(view.container.textContent).toContain('Không có không gian nào khớp “zzz”.');
  });

  it("returns to the first page when the search changes the result set", async () => {
    await view.render(
      <MemoryRouter>
        <WorkspacesListView
          items={Array.from({ length: 12 }, (_, index) => ({
            id: index + 1, name: `Không gian ${index + 1}`, role: "member" as const, sub: "3 thành viên",
          }))}
          loading={false} error={null} loadingMore={false} hasMore={false}
          onRetry={() => undefined} onLoadMore={() => undefined}
          create={create(() => undefined)}
        />
      </MemoryRouter>,
    );
    await click(view.button("Trang sau"));
    expect(view.element(".app-pager-label").textContent).toBe("2/3");
    // "1" matches spaces 1, 10, 11 and 12: one page, shown from the first page.
    await typeText(view.element<HTMLInputElement>('[aria-label="Tìm không gian làm việc"]'), "1");
    expect(view.container.querySelector(".app-pager")).toBeNull();
    const names = [...view.container.querySelectorAll("li.app-row-item")].map((row) => row.textContent);
    expect(names).toHaveLength(4);
    expect(names[0]).toContain("Không gian 1");
  });

  it("pages the rows five at a time without a scrolling list", async () => {
    await view.render(
      <MemoryRouter>
        <WorkspacesListView
          items={Array.from({ length: 12 }, (_, index) => ({
            id: index + 1, name: `Không gian ${index + 1}`, role: "member" as const, sub: "3 thành viên",
          }))}
          loading={false} error={null} loadingMore={false} hasMore={false}
          onRetry={() => undefined} onLoadMore={() => undefined}
          create={create(() => undefined)}
        />
      </MemoryRouter>,
    );
    const header = view.element(".app-double-column-header");
    expect(header.textContent).toBe("TênVai trò của bạn");
    // Three pages of five; only the current page is mounted.
    expect(view.element(".app-pager-label").textContent).toBe("1/3");
    expect(view.container.querySelector(".app-scroll")).toBeNull();
    const pageOf = () => [...view.container.querySelectorAll("li.app-row-item")];
    expect(pageOf()).toHaveLength(5);
    expect(pageOf().every((row) => row.classList.contains("app-row-grid"))).toBe(true);

    await click(view.button("Trang sau"));
    expect(view.element(".app-pager-label").textContent).toBe("2/3");
    expect(pageOf()[0]?.textContent).toContain("Không gian 6");
    await click(view.button("Trang sau"));
    expect(view.element(".app-pager-label").textContent).toBe("3/3");
    expect(pageOf()).toHaveLength(2);
    expect(view.button("Trang sau").disabled).toBe(true);
    await click(view.button("Trang trước"));
    expect(view.element(".app-pager-label").textContent).toBe("2/3");
  });

  it("puts the pager above the rows, using the shared pager markup", async () => {
    await view.render(
      <MemoryRouter>
        <WorkspacesListView
          items={Array.from({ length: 12 }, (_, index) => ({
            id: index + 1, name: `Không gian ${index + 1}`, role: "member" as const, sub: "3 thành viên",
          }))}
          loading={false} error={null} loadingMore={false} hasMore={false}
          onRetry={() => undefined} onLoadMore={() => undefined}
          create={create(() => undefined)}
        />
      </MemoryRouter>,
    );

    // One pager only: the inline duplicate markup is gone.
    const pagers = view.container.querySelectorAll(".app-pager");
    expect(pagers).toHaveLength(1);
    const pager = view.element(".app-pager");
    const rows = view.element("ul.app-row-list");
    expect(pager.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the error and retry action in the card", async () => {
    let retried = 0;
    await view.render(
      <MemoryRouter>
        <WorkspacesListView
          items={[]} loading={false} error="Không thể tải danh sách." loadingMore={false} hasMore={false}
          onRetry={() => { retried += 1; }} onLoadMore={() => undefined}
          create={create(() => undefined)}
        />
      </MemoryRouter>,
    );
    expect(view.element('[role="alert"]').textContent).toContain("Không thể tải danh sách.");
    await click(view.button("Tải lại"));
    expect(retried).toBe(1);
  });
});

describe("WorkspaceDetailView", () => {
  it("renders the team header chips and tab links", async () => {
    await view.render(
      <MemoryRouter>
        <WorkspaceDetailView workspace={workspace} activeTab="overview" memberCount={5}>
          <p>panel</p>
        </WorkspaceDetailView>
      </MemoryRouter>,
    );
    expect(view.container.textContent).toContain("Ban Truyền thông");
    expect(view.container.textContent).toContain("5 thành viên");
    expect(view.container.textContent).toContain("Thành viên");
    expect(view.container.textContent).not.toContain("Mời thành viên");
    const tabs = [...view.container.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.getAttribute("href"))).toEqual([
      "/app/workspaces/12?tab=overview",
      "/app/workspaces/12?tab=tasks",
      "/app/workspaces/12?tab=members",
    ]);
    expect(tabs[0]?.className).toContain("app-btn-primary");
    expect(tabs[1]?.className).toContain("app-btn-secondary");
  });

  it("defaults unknown tabs to the overview", () => {
    expect(parseWorkspaceTab(null)).toBe("overview");
    expect(parseWorkspaceTab("nope")).toBe("overview");
    expect(parseWorkspaceTab("tasks")).toBe("tasks");
    expect(parseWorkspaceTab("members")).toBe("members");
  });
});
