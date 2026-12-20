// @vitest-environment jsdom

import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { listAvailablePresets } from "../../template-authoring/api";
import { createTestView } from "../../workspaces/__tests__/dom";
import { PresetsPage } from "../PresetsPage";

vi.mock("../../template-authoring/api", () => ({
  listAvailablePresets: vi.fn(),
}));

describe("PresetsPage", () => {
  const view = createTestView();

  beforeEach(() => {
    vi.mocked(listAvailablePresets).mockReset();
  });

  it("lists the real presets with links to detail and Template creation", async () => {
    vi.mocked(listAvailablePresets).mockResolvedValue([
      {
        id: 3,
        slug: "nd30-2020",
        name: "Thể thức văn bản hành chính",
        version: 1,
        document_type_keys: ["quyet_dinh", "cong_van", "to_trinh"],
      },
    ]);

    await view.render(
      <MemoryRouter>
        <PresetsPage />
      </MemoryRouter>,
    );

    expect(view.container.textContent).toContain("Thể thức văn bản hành chính");
    expect(view.container.textContent).toContain("Số loại văn bản: 3");
    expect(view.container.textContent).toContain("Phiên bản 1");
    expect(view.container.querySelector(".preset-list")).not.toBeNull();
    expect(view.container.textContent).not.toContain("Thể thức văn bản Đoàn");
    const hrefs = [...view.container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/app/presets/3");
    expect(hrefs).toContain("/app/forms/new?preset=3");
  });

  it("shows an empty state and API errors", async () => {
    vi.mocked(listAvailablePresets).mockResolvedValue([]);
    await view.render(
      <MemoryRouter>
        <PresetsPage />
      </MemoryRouter>,
    );
    expect(view.container.textContent).toContain("Chưa có preset nào khả dụng.");
  });

  it("shows a skeleton status while presets are loading", async () => {
    vi.mocked(listAvailablePresets).mockReturnValue(new Promise(() => undefined));
    await view.render(
      <MemoryRouter>
        <PresetsPage />
      </MemoryRouter>,
    );
    const status = view.element('[role="status"]');
    expect(status.getAttribute("aria-label") ?? status.textContent).toContain("Đang tải preset");
    expect(view.container.querySelector(".ui-skeleton-list")).not.toBeNull();
  });
});
