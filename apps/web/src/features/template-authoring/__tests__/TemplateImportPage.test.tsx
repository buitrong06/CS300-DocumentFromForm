// @vitest-environment jsdom

import { act } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { click, createTestView } from "../../workspaces/__tests__/dom";
import { createOneOffDraft, getTemplate, getTemplateSourcePreview, listAvailablePresets } from "../api";
import type { TemplateDraft } from "../formGeneration";
import { TemplateImportPage } from "../TemplateImportPage";

vi.mock("../api", () => ({
  createOneOffDraft: vi.fn(),
  createPresetTemplate: vi.fn(),
  getTemplate: vi.fn(),
  getTemplateSourcePreview: vi.fn(),
  listAvailablePresets: vi.fn(),
  publishTemplate: vi.fn(),
  saveTemplateReview: vi.fn(),
  testCheckTemplate: vi.fn(),
  testFillTemplate: vi.fn(),
  uploadTemplate: vi.fn(),
}));

function makeDraftTemplate(status: "rejected" | "accepted"): TemplateDraft {
  return {
    id: 7,
    slug: "to-trinh",
    name: "Tờ trình",
    version: 1,
    status: "draft",
    source_type: "uploaded_docx",
    preset_id: null,
    document_type_key: null,
    source_artifact_id: 1,
    org_constants: {},
    published_at: null,
    fields: [],
    review: {
      id: "fg-1",
      filename: "to-trinh.docx",
      sha256: "abc123",
      status: "needs_review",
      revision: 1,
      blocks: [],
      warnings: [],
      created_at: "2026-12-10T10:00:00Z",
      updated_at: "2026-12-10T10:00:00Z",
      candidates: [
        {
          id: "ngay_ky",
          label: "Ngày ký",
          type: "date",
          status,
          occurrences: [],
          methods: ["marker"],
          confidence: 0.95,
          evidence: [],
          instructions: [],
          requirements: [],
          default_value: null,
          options: [],
          rules: {
            required: true,
          },
        },
      ],
    },
  };
}

describe("TemplateImportPage", () => {
  const view = createTestView();

  beforeEach(() => {
    vi.mocked(getTemplate).mockReset();
    vi.mocked(createOneOffDraft).mockReset();
    vi.mocked(getTemplateSourcePreview).mockResolvedValue("<div>preview</div>");
  });

  it("renders the live canonical Template creation choices", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/templates/new"]}>
        <TemplateImportPage />
      </MemoryRouter>,
    );

    expect(html).toContain("Tạo Mẫu biểu");
    // Internal requirement IDs are not shown to Template creators.
    expect(html).not.toMatch(/UC-[ABC]\d/);
    expect(html).toContain("Tải DOCX");
    expect(html).toContain("Tạo từ Preset");
    expect(html).toContain("Chọn tệp DOCX");
  });

  it("opens the preset tab with the preset selected in the library", async () => {
    vi.mocked(listAvailablePresets).mockResolvedValue([
      { id: 1, slug: "first", name: "First", version: 1, document_type_keys: ["to_trinh"] },
      { id: 8, slug: "chosen", name: "Chosen", version: 2, document_type_keys: ["to_trinh"] },
    ]);
    await view.render(
      <MemoryRouter initialEntries={["/app/forms/new?preset=8"]}>
        <TemplateImportPage />
      </MemoryRouter>,
    );
    await act(async () => { await Promise.resolve(); });

    expect(view.container.querySelector("button[aria-pressed='true']")?.textContent).toContain("Tạo từ Preset");
    expect(view.container.querySelector<HTMLSelectElement>("select")?.value).toBe("8");
  });

  it("disables publish and shows helper hint when unresolvedCount === 0 and acceptedCount === 0", async () => {
    vi.mocked(getTemplate).mockResolvedValue(makeDraftTemplate("rejected"));

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/7"]}>
        <Routes>
          <Route path="/app/forms/:templateId" element={<TemplateImportPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(view.button("Xuất bản Mẫu biểu").disabled).toBe(true);
    expect(view.container.textContent).toContain("Cần duyệt ít nhất 1 trường trước khi xuất bản.");
  });

  it("enables publish when unresolvedCount === 0 and at least 1 field is accepted", async () => {
    vi.mocked(getTemplate).mockResolvedValue(makeDraftTemplate("accepted"));

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/7"]}>
        <Routes>
          <Route path="/app/forms/:templateId" element={<TemplateImportPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(view.button("Xuất bản Mẫu biểu").disabled).toBe(false);
    expect(view.container.textContent).toContain("Đã duyệt hết Field");
  });

  it("replaces publish with immediate personal Draft creation for one-off personal documents", async () => {
    vi.mocked(getTemplate).mockResolvedValue({
      ...makeDraftTemplate("accepted"),
      name: "don-xin-nghi-phep.docx",
      is_one_off: true,
    });
    vi.mocked(createOneOffDraft).mockResolvedValue({
      draft: {
        id: 42,
        template_id: 7,
        title: "don-xin-nghi-phep",
        is_personal: true,
        version: 1,
        field_values: {},
        updated_at: "2026-12-10T10:00:00Z",
      },
      template_name: "don-xin-nghi-phep.docx",
      fields: [],
      required_complete: 0,
      required_total: 1,
      validation: {
        draft_id: 42,
        draft_version: 1,
        checked_field_keys: [],
        findings: [],
        gate: {
          final_export_allowed: false,
          submit_allowed: false,
          blocking_codes: ["required.ngay_ky"],
          warning_codes: [],
        },
      },
      assignment_context: null,
    });

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/7"]}>
        <Routes>
          <Route path="/app/forms/:templateId" element={<TemplateImportPage />} />
          <Route path="/app/drafts/:draftId" element={<div>Opened Draft 42</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(view.container.textContent).not.toContain("Xuất bản Mẫu biểu");
    const titleInput = view.element<HTMLInputElement>('input[aria-label="Tên tài liệu cá nhân"]');
    expect(titleInput.value).toBe("don-xin-nghi-phep");

    await click(view.button("Tạo bản nháp & Điền ngay"));
    expect(createOneOffDraft).toHaveBeenCalledWith(7, "don-xin-nghi-phep");
    expect(view.container.textContent).toContain("Opened Draft 42");
  });

  it("shows field list + preview in State 1 and swaps in the configuration panel in State 2", async () => {
    vi.mocked(getTemplate).mockResolvedValue(makeDraftTemplate("accepted"));

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/7"]}>
        <Routes>
          <Route path="/app/forms/:templateId" element={<TemplateImportPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    // State 1: field list + preview, no configuration, no highlight.
    expect(view.container.textContent).toContain("Field phát hiện");
    expect(view.container.querySelector(".pa04-fields-panel")).not.toBeNull();
    expect(view.container.querySelector(".pa04-source-preview")).not.toBeNull();
    expect(view.container.textContent).not.toContain("Thiết lập Field");
    expect(view.container.querySelector(".pa04-field-row.active")).toBeNull();
    expect(
      view.container.querySelector(".pa04-authoring-grid")?.classList.contains("is-selecting"),
    ).toBe(true);

    // State 2: clicking a row hides the field list and opens the field configuration.
    await click(view.element<HTMLButtonElement>(".pa04-field-row"));
    expect(view.container.textContent).toContain("Thiết lập Field");
    expect(view.container.querySelector(".pa04-fields-panel")).toBeNull();
    expect(view.container.textContent).not.toContain("Field phát hiện");
    expect(
      view.container.querySelector(".pa04-authoring-grid")?.classList.contains("is-configuring"),
    ).toBe(true);

    // Back to State 1: configuration hides, field list returns, highlight is kept.
    await click(view.element<HTMLButtonElement>('button[aria-label="Quay lại danh sách Field"]'));
    expect(view.container.textContent).not.toContain("Thiết lập Field");
    expect(view.container.textContent).toContain("Field phát hiện");
    expect(view.container.querySelector(".pa04-field-row.active")).not.toBeNull();
    expect(
      view.container.querySelector('.pa04-field-row[aria-pressed="true"]'),
    ).not.toBeNull();
  });
});
