import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { AppRoutes } from "../App";

describe("application shell", () => {
  it("renders the Figma sidebar before the PA04 authoring page loads", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app/forms/new"]}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(html).toContain("fapp-shell fapp-pa04");
    expect(html).toContain('href="/app/forms"');
    expect(html).not.toContain('href="/prototype"');
  });

  it("keeps the workspace prototype outside the PA04 layout", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app/workspace"]}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(html).toContain("Chọn workspace");
    expect(html).not.toContain("fapp-pa04");
  });
});
