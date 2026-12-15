import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { FigmaApp } from "../FigmaApp";
import { SIDEBAR_NAV_ITEMS } from "../navigation";

function renderApp(path: string) {
  return renderToString(
    <MemoryRouter initialEntries={[path]}>
      <FigmaApp />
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
