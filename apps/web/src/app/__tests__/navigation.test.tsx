import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { AppShell } from "../AppShell";
import { SIDEBAR_NAV_ITEMS } from "../navigation";

function renderApp(path: string) {
  return renderToString(
    <MemoryRouter initialEntries={[path]}>
      <AppShell />
    </MemoryRouter>,
  );
}

describe("Nhóm retires into Workspace", () => {
  it("lists Không gian làm việc once and no Nhóm shortcut", () => {
    const labels = SIDEBAR_NAV_ITEMS.map((item) => item.label);
    expect(labels).toContain("Không gian làm việc");
    expect(labels).not.toContain("Nhóm");
    const paths: string[] = SIDEBAR_NAV_ITEMS.map((item) => item.path);
    expect(paths).not.toContain("/app/team");
  });

  it("no longer links to /app/team from the shell", () => {
    const html = renderApp("/app/workspaces");
    expect(html).not.toContain('href="/app/team"');
    expect(html).toContain('href="/app/workspaces"');
  });

  it("describes /app/team with the Workspace breadcrumb before redirecting", () => {
    const html = renderApp("/app/team");
    expect(html).toContain("Không gian làm việc");
    expect(html).not.toContain("Nhóm và workspace");
  });
});

describe("sidebar grouping and notification entry", () => {
  it("keeps notifications off the sidebar and aligns the library label", () => {
    const labels = SIDEBAR_NAV_ITEMS.map((item) => item.label);
    const paths: string[] = SIDEBAR_NAV_ITEMS.map((item) => item.path);
    expect(paths).not.toContain("/app/inbox");
    expect(labels).not.toContain("Thông báo");
    expect(labels).toContain("Thư viện tài liệu");
    expect(SIDEBAR_NAV_ITEMS.find((item) => item.path === "/app/forms")?.group).toBe("documents");
    expect(SIDEBAR_NAV_ITEMS.find((item) => item.path === "/app/tasks")?.group).toBe("work");
  });

  it("renders grouped sidebar headings and a top-bar notification bell", () => {
    const html = renderApp("/app/overview");
    expect(html).toContain("CÔNG VIỆC &amp; PHỐI HỢP");
    expect(html).toContain("TÀI LIỆU &amp; THỂ THỨC");
    expect(html).toContain('aria-label="Thông báo"');
    expect(html).toContain('href="/app/forms"');
    expect(html).not.toMatch(/chưa đọc|unread/i);
  });

  it("uses the wide grid container on library routes", () => {
    expect(renderApp("/app/forms")).toContain("is-wide-grid");
    expect(renderApp("/app/presets")).toContain("is-wide-grid");
    expect(renderApp("/app/overview")).not.toContain("is-wide-grid");
  });
});
