// @vitest-environment jsdom

import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteDraft, listDrafts, renameDraft } from "../../document-filling/api";
import type { DraftSummary } from "../../document-filling/types";
import { listTemplates, uploadTemplate } from "../../template-authoring/api";
import type { TemplateDraft } from "../../template-authoring/formGeneration";
import { click, createTestView, typeText } from "../../workspaces/__tests__/dom";
import { LibraryPage } from "../LibraryPage";

vi.mock("../../document-filling/api", () => ({
  deleteDraft: vi.fn(),
  listDrafts: vi.fn(),
  renameDraft: vi.fn(),
}));

vi.mock("../../template-authoring/api", () => ({
  listTemplates: vi.fn(),
  uploadTemplate: vi.fn(),
}));

const sampleDraft: DraftSummary = {
  id: 11,
  template_id: 5,
  template_name: "Tờ trình mẫu",
  title: "Bản nháp tháng 12",
  version: 1,
  updated_at: "2026-12-10T10:00:00Z",
};

describe("LibraryPage", () => {
  const view = createTestView();

  beforeEach(() => {
    vi.mocked(listTemplates).mockResolvedValue([]);
    vi.mocked(listDrafts).mockResolvedValue([sampleDraft]);
    vi.mocked(renameDraft).mockReset();
    vi.mocked(deleteDraft).mockReset();
    vi.mocked(uploadTemplate).mockReset();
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

  it("renames a personal draft inline and updates the list", async () => {
    vi.mocked(renameDraft).mockResolvedValue({
      ...sampleDraft,
      title: "Bản nháp đã đổi tên",
      version: 2,
    });

    await renderLibrary();
    expect(view.container.textContent).toContain("Bản nháp tháng 12");

    await click(view.button("Đổi tên"));
    const input = view.element<HTMLInputElement>('input[aria-label="Tên bản nháp mới"]');
    await typeText(input, "  Bản nháp đã đổi tên  ");
    await click(view.button("Lưu"));

    expect(renameDraft).toHaveBeenCalledWith(11, "Bản nháp đã đổi tên", 1);
    expect(view.container.textContent).toContain("Bản nháp đã đổi tên");
    expect(view.container.textContent).toContain("v2");
  });

  it("shows an error when renaming fails", async () => {
    vi.mocked(renameDraft).mockRejectedValue(new Error("Xung đột phiên bản"));

    await renderLibrary();
    await click(view.button("Đổi tên"));
    const input = view.element<HTMLInputElement>('input[aria-label="Tên bản nháp mới"]');
    await typeText(input, "Tên mới");
    await click(view.button("Lưu"));

    expect(view.element('[role="alert"]').textContent).toContain("Xung đột phiên bản");
  });

  it("soft-deletes a personal draft after confirmation and handles cancellation", async () => {
    const confirmSpy = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal("confirm", confirmSpy);
    vi.mocked(deleteDraft).mockResolvedValue(undefined);

    await renderLibrary();
    await click(view.button("Xóa"));
    expect(deleteDraft).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain("Bản nháp tháng 12");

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
});
