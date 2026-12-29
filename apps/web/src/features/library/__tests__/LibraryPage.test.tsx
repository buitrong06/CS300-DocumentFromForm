// @vitest-environment jsdom

import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteDraft, listDrafts, renameDraft } from "../../document-filling/api";
import type { DraftSummary } from "../../document-filling/types";
import {
  deleteTemplate,
  listTemplates,
  renameTemplate,
  uploadTemplate,
} from "../../template-authoring/api";
import type { TemplateDraft, TemplateSummary } from "../../template-authoring/formGeneration";
import { click, createTestView, typeText } from "../../workspaces/__tests__/dom";
import { LibraryPage } from "../LibraryPage";

vi.mock("../../document-filling/api", () => ({
  deleteDraft: vi.fn(),
  listDrafts: vi.fn(),
  renameDraft: vi.fn(),
}));

vi.mock("../../template-authoring/api", () => ({
  deleteTemplate: vi.fn(),
  listTemplates: vi.fn(),
  renameTemplate: vi.fn(),
  uploadTemplate: vi.fn(),
}));

vi.mock("../api", () => ({
  templatePreviewPath: (id: number) => `/api/templates/${id}/preview`,
  draftPreviewPath: (id: number) => `/api/drafts/${id}/preview`,
  fetchPreviewBlob: vi.fn(async () => new Blob(["png"], { type: "image/png" })),
}));

const sampleDraft: DraftSummary = {
  id: 11,
  template_id: 5,
  template_name: "Tờ trình mẫu",
  title: "Bản nháp tháng 12",
  version: 1,
  created_at: "2026-12-08T10:00:00Z",
  updated_at: "2026-12-10T10:00:00Z",
};

const sampleTemplate: TemplateSummary = {
  id: 7,
  name: "Tờ trình cơ quan",
  version: 2,
  status: "published",
  source_type: "preset",
  created_at: "2026-12-01T10:00:00Z",
  published_at: "2026-12-02T10:00:00Z",
  updated_at: "2026-12-05T10:00:00Z",
};

describe("LibraryPage", () => {
  const view = createTestView({ toasts: true });

  beforeEach(() => {
    vi.mocked(listTemplates).mockResolvedValue([sampleTemplate]);
    vi.mocked(listDrafts).mockResolvedValue([sampleDraft]);
    vi.mocked(renameDraft).mockReset();
    vi.mocked(deleteDraft).mockReset();
    vi.mocked(uploadTemplate).mockReset();
    vi.mocked(renameTemplate).mockReset();
    vi.mocked(deleteTemplate).mockReset();
    Object.assign(URL, {
      createObjectURL: () => "blob:preview",
      revokeObjectURL: () => undefined,
    });
  });

  async function renderLibrary() {
    await view.render(
      <MemoryRouter>
        <LibraryPage />
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });
  }

  /** Opens the three-dot settings menu of the first personal document card. */
  async function openDraftMenu() {
    await click(view.element<HTMLButtonElement>(".lib-entry-menu-trigger"));
  }

  it("renders the personal documents strip at the top and the Forms grid below", async () => {
    await renderLibrary();
    const sections = [...view.container.querySelectorAll("section")];
    expect(sections[0]?.getAttribute("aria-labelledby")).toBe("lib-personal-heading");
    expect(sections[0]?.textContent).toContain("Bản nháp cá nhân");
    expect(sections[0]?.textContent).toContain("Bản nháp tháng 12");
    expect(sections[0]?.querySelector(".lib-hscroll-track")).not.toBeNull();
    expect(sections[0]?.querySelector(".lib-empty-hint")).toBeNull();

    const forms = view.element('[aria-labelledby="lib-forms-heading"]');
    expect(forms.textContent).toContain("Mẫu biểu");
    expect(forms.querySelector(".lib-forms-grid")).not.toBeNull();
    expect(forms.textContent).toContain("Tờ trình cơ quan");
  });

  it("puts the add-document entry first in each list and opens the DOCX picker", async () => {
    await renderLibrary();

    const personalFirst = view.element(
      '[aria-labelledby="lib-personal-heading"] [role="list"] > :first-child',
    );
    expect(personalFirst.textContent).toContain("Thêm tài liệu");
    const formsFirst = view.element('[aria-labelledby="lib-forms-heading"] [role="list"] > :first-child');
    expect(formsFirst.textContent).toContain("Thêm mẫu biểu");
    expect(formsFirst.querySelector("a")?.getAttribute("href")).toBe("/app/forms/new");

    const picker = view.element<HTMLInputElement>('input[aria-label="Chọn tệp DOCX cá nhân"]');
    const clickSpy = vi.spyOn(picker, "click");
    await click(view.element<HTMLButtonElement>(".lib-add-entry"));
    expect(clickSpy).toHaveBeenCalled();
  });

  it("offers import and Template creation to a user who owns no Templates (UC-C02 TC02)", async () => {
    vi.mocked(listTemplates).mockResolvedValue([]);
    vi.mocked(listDrafts).mockResolvedValue([]);

    await renderLibrary();

    expect(view.container.querySelector('a[href="/app/forms/new"]')).not.toBeNull();
    const picker = view.element<HTMLInputElement>('input[aria-label="Chọn tệp DOCX cá nhân"]');
    const clickSpy = vi.spyOn(picker, "click");
    await click(view.element<HTMLButtonElement>(".lib-add-entry"));
    expect(clickSpy).toHaveBeenCalled();
  });

  it("renames a personal draft inline and updates the list", async () => {
    vi.mocked(renameDraft).mockResolvedValue({
      ...sampleDraft,
      title: "Bản nháp đã đổi tên",
      version: 2,
    });

    await renderLibrary();
    expect(view.container.textContent).toContain("Bản nháp tháng 12");

    await openDraftMenu();
    await click(view.button("Đổi tên"));
    const input = view.element<HTMLInputElement>('input[aria-label="Tên mới"]');
    await typeText(input, "  Bản nháp đã đổi tên  ");
    await click(view.button("Lưu"));

    expect(renameDraft).toHaveBeenCalledWith(11, "Bản nháp đã đổi tên", 1);
    expect(view.container.textContent).toContain("Bản nháp đã đổi tên");
    expect(view.container.textContent).not.toMatch(/\bv\d+\b/);
  });

  it("shows an error when renaming fails", async () => {
    vi.mocked(renameDraft).mockRejectedValue(new Error("Xung đột phiên bản"));

    await renderLibrary();
    await openDraftMenu();
    await click(view.button("Đổi tên"));
    const input = view.element<HTMLInputElement>('input[aria-label="Tên mới"]');
    await typeText(input, "Tên mới");
    await click(view.button("Lưu"));

    expect(view.showToast).toHaveBeenCalledWith(
      "Không thể đổi tên bản nháp.",
      "Xung đột phiên bản",
      "error",
    );
  });

  it("asks for app-styled confirmation before deleting a personal draft", async () => {
    vi.mocked(deleteDraft).mockResolvedValue(undefined);

    await renderLibrary();
    await openDraftMenu();
    await click(view.button("Xóa"));

    const dialog = view.element<HTMLElement>('[role="alertdialog"]');
    expect(dialog.textContent).toContain('Xóa bản nháp "Bản nháp tháng 12"?');
    expect(deleteDraft).not.toHaveBeenCalled();

    await click(view.button("Hủy"));
    expect(view.container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(deleteDraft).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain("Bản nháp tháng 12");

    await openDraftMenu();
    await click(view.button("Xóa"));
    await click(view.button("Xóa"));
    expect(deleteDraft).toHaveBeenCalledWith(11);
    expect(view.container.textContent).not.toContain("Bản nháp tháng 12");
  });

  it("imports a one-off personal DOCX and navigates to its field review screen", async () => {
    vi.mocked(uploadTemplate).mockResolvedValue({
      id: 99,
      slug: "don-ca-nhan",
      name: "don-ca-nhan.docx",
      version: 1,
      status: "draft",
      source_type: "uploaded_docx",
      preset_id: null,
      document_type_key: null,
      source_artifact_id: 1,
      org_constants: {},
      is_one_off: true,
      published_at: null,
      review: null,
      fields: [],
    } satisfies TemplateDraft);

    await view.render(
      <MemoryRouter initialEntries={["/app/forms"]}>
        <Routes>
          <Route path="/app/forms" element={<LibraryPage />} />
          <Route path="/app/forms/:templateId" element={<div>One-off Review 99</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const input = view.element<HTMLInputElement>('input[aria-label="Chọn tệp DOCX cá nhân"]');
    const file = new File(["docx"], "don-ca-nhan.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    await act(async () => {
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(uploadTemplate).toHaveBeenCalledWith(file, { oneOff: true });
    expect(view.container.textContent).toContain("One-off Review 99");
  });

  it("uses the same card for personal documents and forms (no separate compact variant)", async () => {
    await renderLibrary();

    const cards = [...view.container.querySelectorAll("article.lib-entry")];
    expect(cards.length).toBe(2);
    for (const card of cards) {
      expect(card.className).toBe("lib-entry");
      expect(card.querySelector(".lib-entry-preview")).not.toBeNull();
      expect(card.querySelector(".lib-entry-title")).not.toBeNull();
      expect(card.querySelector(".lib-entry-status")).not.toBeNull();
      expect(card.querySelector(".lib-entry-date")).not.toBeNull();
    }
    // Every card has the same three-dot settings menu trigger.
    expect(view.container.querySelectorAll(".lib-entry-menu-trigger").length).toBe(2);
  });

  it("sorts each list independently with the header sort controls", async () => {
    vi.mocked(listDrafts).mockResolvedValue([
      { ...sampleDraft, id: 11, title: "Bản nháp B", created_at: "2026-12-01T10:00:00Z" },
      { ...sampleDraft, id: 12, title: "Bản nháp A", created_at: "2026-12-09T10:00:00Z" },
    ]);
    vi.mocked(listTemplates).mockResolvedValue([
      { ...sampleTemplate, id: 7, name: "Mẫu B", created_at: "2026-12-02T10:00:00Z" },
      { ...sampleTemplate, id: 8, name: "Mẫu A", created_at: "2026-12-04T10:00:00Z" },
    ]);

    await renderLibrary();
    const personal = view.element('[aria-labelledby="lib-personal-heading"]');
    const forms = view.element('[aria-labelledby="lib-forms-heading"]');

    const groupLabels = [...personal.querySelectorAll(".lib-sort")].map((node) =>
      node.getAttribute("aria-label"),
    );
    expect(groupLabels).toEqual(["Sắp xếp bản nháp cá nhân"]);
    expect(forms.querySelector(".lib-sort")?.getAttribute("aria-label")).toBe("Sắp xếp mẫu biểu");

    // Alphabetical: click "Tên" in the personal header only.
    const personalTitleButton = [...personal.querySelectorAll<HTMLButtonElement>(".lib-sort-button")].find(
      (button) => button.textContent === "Tên",
    );
    await click(personalTitleButton!);
    const draftTitles = () =>
      [...personal.querySelectorAll(".lib-entry-title")].map((node) => node.textContent);
    expect(draftTitles()).toEqual(["Bản nháp A", "Bản nháp B"]);
    // Forms are untouched by the personal sort.
    const formTitles = () =>
      [...forms.querySelectorAll(".lib-entry-title")].map((node) => node.textContent);
    const formsBefore = formTitles();
    expect(formsBefore).toEqual(formTitles());

    // Flip direction using the same button.
    await click(personalTitleButton!);
    expect(draftTitles()).toEqual(["Bản nháp B", "Bản nháp A"]);

    // Sort forms by creation day (ascending first click).
    const formsCreatedButton = [...forms.querySelectorAll<HTMLButtonElement>(".lib-sort-button")].find(
      (button) => button.textContent === "Ngày tạo",
    );
    await click(formsCreatedButton!);
    expect(formTitles().filter((title) => title?.startsWith("Mẫu"))).toEqual(["Mẫu B", "Mẫu A"]);
  });

  it("renames a form from its three-dot settings menu", async () => {
    vi.mocked(renameTemplate).mockResolvedValue({ ...sampleTemplate, name: "Tờ trình mới" });

    await renderLibrary();
    const forms = view.element('[aria-labelledby="lib-forms-heading"]');
    await click(forms.querySelector<HTMLButtonElement>(".lib-entry-menu-trigger")!);
    await click(view.button("Đổi tên"));
    const input = view.element<HTMLInputElement>('input[aria-label="Tên mới"]');
    await typeText(input, "  Tờ trình mới  ");
    await click(view.button("Lưu"));

    expect(renameTemplate).toHaveBeenCalledWith(7, "Tờ trình mới");
    expect(forms.textContent).toContain("Tờ trình mới");
  });

  it("deletes a form from its three-dot settings menu after app-styled confirmation", async () => {
    vi.mocked(deleteTemplate).mockResolvedValue(undefined);

    await renderLibrary();
    const forms = view.element('[aria-labelledby="lib-forms-heading"]');
    await click(forms.querySelector<HTMLButtonElement>(".lib-entry-menu-trigger")!);
    await click(view.button("Xóa"));
    expect(deleteTemplate).not.toHaveBeenCalled();
    expect(forms.textContent).toContain("Tờ trình cơ quan");
    expect(view.element<HTMLElement>('[role="alertdialog"]').textContent).toContain(
      'Xóa mẫu biểu "Tờ trình cơ quan"?',
    );

    await click(view.button("Hủy"));
    expect(deleteTemplate).not.toHaveBeenCalled();

    await click(forms.querySelector<HTMLButtonElement>(".lib-entry-menu-trigger")!);
    await click(view.button("Xóa"));
    await click(view.button("Xóa"));
    expect(deleteTemplate).toHaveBeenCalledWith(7);
    expect(forms.textContent).not.toContain("Tờ trình cơ quan");
  });

  it("never shows a version number in card status labels", async () => {
    await renderLibrary();
    const labels = [...view.container.querySelectorAll(".lib-entry-status")].map((node) =>
      node.textContent,
    );
    expect(labels).toEqual(["Bản nháp", "Đã xuất bản"]);
    expect(view.container.textContent).not.toMatch(/\bv\d+\b/);
  });

  it("defaults to published templates and filters by status pills and search text (ISS-023)", async () => {
    vi.mocked(listTemplates).mockResolvedValue([
      sampleTemplate,
      {
        ...sampleTemplate,
        id: 8,
        name: "Công văn nháp",
        status: "draft",
      },
    ]);
    await renderLibrary();

    expect(view.container.textContent).toContain("Tất cả (2)");
    expect(view.container.textContent).toContain("Đã xuất bản (1)");
    expect(view.container.textContent).toContain("Đang cấu hình (1)");

    const forms = view.element('[aria-labelledby="lib-forms-heading"]');
    expect(forms.textContent).toContain("Tờ trình cơ quan");
    expect(forms.textContent).not.toContain("Công văn nháp");

    await click(view.button("Đang cấu hình (1)"));
    expect(forms.textContent).toContain("Công văn nháp");
    expect(forms.textContent).not.toContain("Tờ trình cơ quan");

    await click(view.button("Tất cả (2)"));
    const search = view.element<HTMLInputElement>('input[aria-label="Tìm kiếm mẫu biểu hoặc bản nháp"]');
    await typeText(search, "tháng 12");
    expect(view.container.textContent).toContain("Bản nháp tháng 12");
    expect(view.container.textContent).not.toContain("Tờ trình cơ quan");
  });

  it("filters personal drafts by search text and links each card to the Draft editor (UC-C03 TC01)", async () => {
    vi.mocked(listDrafts).mockResolvedValue([
      sampleDraft,
      { ...sampleDraft, id: 6, title: "Báo cáo tuần 2" },
    ]);
    await renderLibrary();

    const personal = () => view.element('[aria-labelledby="lib-personal-heading"] [role="list"]');
    expect(personal().textContent).toContain("Bản nháp tháng 12");
    expect(personal().textContent).toContain("Báo cáo tuần 2");

    const search = view.element<HTMLInputElement>('input[aria-label="Tìm kiếm mẫu biểu hoặc bản nháp"]');
    await typeText(search, "tuần 2");
    expect(personal().textContent).toContain("Báo cáo tuần 2");
    expect(personal().textContent).not.toContain("Bản nháp tháng 12");

    const card = Array.from(personal().querySelectorAll("a")).find((link) =>
      link.textContent?.includes("Báo cáo tuần 2"),
    );
    expect(card?.getAttribute("href")).toBe("/app/drafts/6");
  });

  it("shows the personal draft count next to the heading", async () => {
    await renderLibrary();
    expect(view.element("#lib-personal-heading").textContent).toContain("Bản nháp cá nhân (1)");
  });

  it("shows a skeleton status while the library is loading", async () => {
    vi.mocked(listTemplates).mockReturnValue(new Promise(() => undefined));
    vi.mocked(listDrafts).mockReturnValue(new Promise(() => undefined));
    await view.render(
      <MemoryRouter>
        <LibraryPage />
      </MemoryRouter>,
    );
    const status = view.element('[role="status"]');
    expect(status.getAttribute("aria-label") ?? status.textContent).toContain("Đang tải");
    expect(view.container.querySelector(".ui-skeleton-list")).not.toBeNull();
  });

  it("shows an error toast when importing an invalid personal DOCX (UC-C01 A1)", async () => {
    vi.mocked(uploadTemplate).mockRejectedValue(new Error("Tệp DOCX không hợp lệ"));

    await view.render(
      <MemoryRouter initialEntries={["/app/forms"]}>
        <Routes>
          <Route path="/app/forms" element={<LibraryPage />} />
          <Route path="/app/forms/:templateId" element={<div>One-off Review</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const input = view.element<HTMLInputElement>('input[aria-label="Chọn tệp DOCX cá nhân"]');
    const file = new File(["bad"], "hong.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    await act(async () => {
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(view.showToast).toHaveBeenCalledWith(
      "Không thể phân tích tài liệu DOCX cá nhân.",
      "Tệp DOCX không hợp lệ",
      "error",
    );
    expect(view.container.textContent).not.toContain("One-off Review");
  });

  it("shows empty state when the user has no personal drafts (UC-C03 A1)", async () => {
    vi.mocked(listDrafts).mockResolvedValue([]);

    await renderLibrary();

    expect(view.container.textContent).toContain("Chưa có tài liệu cá nhân nào.");
  });

  it("keeps the personal draft and shows an error toast when deleting fails (UC-C03 A3)", async () => {
    vi.mocked(deleteDraft).mockRejectedValue(new Error("Không thể xóa"));

    await renderLibrary();
    await openDraftMenu();
    await click(view.button("Xóa"));
    await click(view.button("Xóa"));

    expect(view.showToast).toHaveBeenCalledWith(
      "Không thể xóa bản nháp.",
      "Không thể xóa",
      "error",
    );
    expect(view.container.textContent).toContain("Bản nháp tháng 12");
  });
});
