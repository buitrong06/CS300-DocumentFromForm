// @vitest-environment jsdom

import { act } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { presetDetailFixture } from "../../presets/__tests__/fixtures";
import { click, createTestView, typeText } from "../../workspaces/__tests__/dom";
import {
  createOneOffDraft,
  createPresetTemplate,
  getPresetDetail,
  getTemplate,
  getTemplateSourcePreview,
  listAvailablePresets,
  previewPresetDocumentType,
} from "../api";
import type { TemplateDraft } from "../formGeneration";
import { TemplateImportPage } from "../TemplateImportPage";

vi.mock("../api", () => ({
  createOneOffDraft: vi.fn(),
  createPresetTemplate: vi.fn(),
  getPresetDetail: vi.fn(),
  getTemplate: vi.fn(),
  getTemplateSourcePreview: vi.fn(),
  listAvailablePresets: vi.fn(),
  previewPresetDocumentType: vi.fn(),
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

  it("builds a Template from any preset document type with its own organisation constants", async () => {
    vi.mocked(listAvailablePresets).mockResolvedValue([
      {
        id: 3,
        slug: "nd30-2020",
        name: presetDetailFixture.name,
        version: 1,
        document_type_keys: ["quyet_dinh", "cong_van"],
      },
    ]);
    vi.mocked(getPresetDetail).mockResolvedValue(presetDetailFixture);
    vi.mocked(previewPresetDocumentType).mockResolvedValue({
      document_type_key: "quyet_dinh",
      html: "<div>preview</div>",
      fields: [],
    });
    vi.mocked(createPresetTemplate).mockResolvedValue(makeDraftTemplate("accepted"));

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/new?preset=3&type=quyet_dinh"]}>
        <TemplateImportPage />
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const typeSelect = view.element<HTMLSelectElement>('select[aria-label="Loại văn bản"]');
    expect(typeSelect.value).toBe("quyet_dinh");
    expect([...typeSelect.options].map((option) => option.value)).toEqual([
      "quyet_dinh",
      "cong_van",
    ]);
    expect(view.container.textContent).toContain("Các trường sẽ có trong mẫu (1)");

    const inputs = [...view.container.querySelectorAll<HTMLInputElement>("input")];
    const byPlaceholder = (placeholder: string) =>
      inputs.find((input) => input.placeholder === placeholder) as HTMLInputElement;
    await typeText(
      view.element<HTMLInputElement>("input[required]"),
      "Quyết định bổ nhiệm",
    );
    await typeText(byPlaceholder("TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN"), "TRƯỜNG X");
    await click(view.element<HTMLInputElement>('input[type="checkbox"]'));
    expect(byPlaceholder("ĐẠI HỌC QUỐC GIA TP. HCM").disabled).toBe(true);

    await act(async () => {
      view.element<HTMLFormElement>("form").requestSubmit();
    });

    expect(createPresetTemplate).toHaveBeenCalledWith({
      preset_id: 3,
      document_type_key: "quyet_dinh",
      name: "Quyết định bổ nhiệm",
      org_constants: { issuing_org: "TRƯỜNG X", no_parent_agency: "true" },
    });
  });

});
