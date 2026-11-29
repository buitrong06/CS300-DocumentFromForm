import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { AppRoutes } from "../App";

describe("application shell", () => {
  it("renders PA04 under the Figma navigation shell", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app"]}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(html).toContain('href="/app/forms"');
    expect(html).toContain('href="/app/workspace"');
    expect(html).toContain('href="/prototype"');
  });
});
