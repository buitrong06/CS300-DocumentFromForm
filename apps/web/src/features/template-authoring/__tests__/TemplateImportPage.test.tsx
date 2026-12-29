// @vitest-environment jsdom

import { act } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { presetDetailFixture } from "../../presets/__tests__/fixtures";
import { createDraft } from "../../document-filling/api";
import { click, createTestView, typeText } from "../../workspaces/__tests__/dom";
import {
  createOneOffDraft,
  createPresetTemplate,
  downloadTemplateSource,
  getPresetDetail,
  getTemplate,
  getTemplateSourcePreview,
  listAvailablePresets,
  normalizeTemplatePageFont,
  previewPresetDocumentType,
  publishTemplate,
  saveTemplateReview,
  updatePresetComposition,
} from "../api";
import type { TemplateDraft } from "../formGeneration";
import { TemplateImportPage } from "../TemplateImportPage";

vi.mock("../../document-filling/api", () => ({
  createDraft: vi.fn(),
}));

vi.mock("../api", () => ({
  createOneOffDraft: vi.fn(),
  createPresetTemplate: vi.fn(),
  downloadTemplateSource: vi.fn(),
  getPresetDetail: vi.fn(),
  getTemplate: vi.fn(),
  getTemplateSourcePreview: vi.fn(),
  listAvailablePresets: vi.fn(),
  normalizeTemplatePageFont: vi.fn(),
  previewPresetDocumentType: vi.fn(),
  publishTemplate: vi.fn(),
  saveTemplateReview: vi.fn(),
  setTemplateCompliancePreset: vi.fn(),
  testCheckTemplate: vi.fn(),
  testFillTemplate: vi.fn(),
  updatePresetComposition: vi.fn(),
  uploadTemplate: vi.fn(),
}));

function makeDraftTemplate(status: "proposed" | "rejected" | "accepted"): TemplateDraft {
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
  const view = createTestView({ toasts: true });

  beforeEach(() => {
    vi.mocked(getTemplate).mockReset();
    vi.mocked(createOneOffDraft).mockReset();
    vi.mocked(saveTemplateReview).mockReset();
    vi.mocked(getTemplateSourcePreview).mockResolvedValue("<div>preview</div>");
    vi.mocked(listAvailablePresets).mockReset();
    vi.mocked(listAvailablePresets).mockResolvedValue([]);
    vi.mocked(normalizeTemplatePageFont).mockReset();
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
    expect(html).toContain("Không đối chiếu");
    expect(html).toContain("Đối chiếu thể thức");
    expect(html).toContain("Nguồn mẫu");
    expect(html).toContain("Cấu hình trường");
    expect(html).toContain("{{tu_khoa}}");
  });

  it("returns to the library when the back button is clicked on a new template", async () => {
    await view.render(
      <MemoryRouter initialEntries={["/app/forms/new"]}>
        <Routes>
          <Route path="/app/forms/new" element={<TemplateImportPage />} />
          <Route path="/app/forms" element={<div>Thư viện biểu mẫu</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    await click(view.element<HTMLButtonElement>(".doc-save-back"));

    expect(view.container.textContent).toContain("Thư viện biểu mẫu");
  });

  it("opens the preset tab with the preset selected in the library", async () => {
    vi.mocked(getPresetDetail).mockResolvedValue(presetDetailFixture);
    vi.mocked(getPresetDetail).mockResolvedValue(presetDetailFixture);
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
    expect(view.container.querySelector(".doc-fields-panel")).not.toBeNull();
    expect(view.container.querySelector(".doc-source-preview")).not.toBeNull();
    expect(view.container.textContent).not.toContain("Thiết lập Field");
    expect(view.container.querySelector(".doc-field-row.active")).toBeNull();
    expect(
      view.container.querySelector(".doc-authoring-grid")?.classList.contains("is-selecting"),
    ).toBe(true);

    // State 2: clicking an entry hides the field list and opens the field configuration.
    await click(view.element<HTMLButtonElement>(".doc-field-row"));
    expect(view.container.textContent).toContain("Thiết lập Field");
    expect(view.container.querySelector(".doc-field-editor")).not.toBeNull();
    expect(view.container.querySelector(".doc-fields-panel")).toBeNull();
    expect(view.container.textContent).not.toContain("Field phát hiện");
    expect(
      view.container.querySelector(".doc-authoring-grid")?.classList.contains("is-configuring"),
    ).toBe(true);
    // The document preview stays visible in State 2.
    expect(view.container.querySelector(".doc-source-preview")).not.toBeNull();

    // Back to State 1: configuration hides, field list returns, highlight is kept.
    await click(view.element<HTMLButtonElement>('button[aria-label="Quay lại danh sách Field"]'));
    expect(view.container.textContent).not.toContain("Thiết lập Field");
    expect(view.container.textContent).toContain("Field phát hiện");
    expect(view.container.querySelector(".doc-field-row.active")).not.toBeNull();
    expect(
      view.container.querySelector('.doc-field-row[aria-pressed="true"]'),
    ).not.toBeNull();
    expect(
      view.container.querySelector(".doc-authoring-grid")?.classList.contains("is-selecting"),
    ).toBe(true);
  });

  it("opens the field configuration panel from the document preview (State 1 -> State 2)", async () => {
    vi.mocked(getTemplate).mockResolvedValue(makeDraftTemplate("rejected"));
    // The document carries a field marker that maps to a known candidate.
    vi.mocked(getTemplateSourcePreview).mockResolvedValue(
      '<input data-field-id="ngay_ky" type="text" value="" />',
    );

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

    expect(view.container.textContent).not.toContain("Thiết lập Field");
    expect(view.container.querySelector(".doc-fields-panel")).not.toBeNull();

    const marker = view.container.querySelector<HTMLElement>("[data-field-id]");
    expect(marker).not.toBeNull();
    await click(marker!);

    expect(view.container.textContent).toContain("Thiết lập Field");
    expect(view.container.querySelector(".doc-field-editor")).not.toBeNull();
    expect(view.container.querySelector(".doc-fields-panel")).toBeNull();
    expect(
      view.container.querySelector(".doc-authoring-grid")?.classList.contains("is-configuring"),
    ).toBe(true);
  });

  it("saves the pending review and returns to the Biểu mẫu library via the top-left button", async () => {
    vi.mocked(getTemplate).mockResolvedValue(makeDraftTemplate("rejected"));
    vi.mocked(saveTemplateReview).mockResolvedValue(makeDraftTemplate("accepted"));

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/7"]}>
        <Routes>
          <Route path="/app/forms/:templateId" element={<TemplateImportPage />} />
          <Route path="/app/forms" element={<div>Library Biểu mẫu</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    // Make the review dirty: open the field and accept it.
    await click(view.element<HTMLButtonElement>(".doc-field-row"));
    await click(view.button("Duyệt Field"));
    expect(view.container.textContent).toContain("Chưa lưu cấu hình");

    const saveButton = view.button("← Lưu và quay lại thư viện");
    await click(saveButton);
    await act(async () => {
      await Promise.resolve();
    });

    expect(saveTemplateReview).toHaveBeenCalled();
    expect(view.container.textContent).toContain("Library Biểu mẫu");
  });

  it("keeps the page open when saving fails on the way back to the library", async () => {
    vi.mocked(getTemplate).mockResolvedValue(makeDraftTemplate("rejected"));
    vi.mocked(saveTemplateReview).mockRejectedValue(new Error("network down"));

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/7"]}>
        <Routes>
          <Route path="/app/forms/:templateId" element={<TemplateImportPage />} />
          <Route path="/app/forms" element={<div>Library Biểu mẫu</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    await click(view.element<HTMLButtonElement>(".doc-field-row"));
    await click(view.button("Duyệt Field"));
    await click(view.button("← Lưu và quay lại thư viện"));
    await act(async () => {
      await Promise.resolve();
    });

    expect(saveTemplateReview).toHaveBeenCalled();
    expect(view.container.textContent).not.toContain("Library Biểu mẫu");
    expect(view.showToast).toHaveBeenCalledWith("network down", undefined, "error");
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

  it("shows an app-styled warning dialog before publishing an untested Template", async () => {
    vi.mocked(getTemplate).mockResolvedValue(makeDraftTemplate("accepted"));
    vi.mocked(publishTemplate).mockReset();
    vi.mocked(publishTemplate).mockResolvedValue({
      ...makeDraftTemplate("accepted"),
      status: "published",
    });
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

    await click(view.button("Xuất bản Mẫu biểu"));

    const dialog = view.element<HTMLElement>('[role="alertdialog"]');
    expect(dialog.textContent).toContain("chưa chạy kiểm tra nội dung");
    expect(vi.mocked(publishTemplate)).not.toHaveBeenCalled();
  });

  it("does not publish an untested Template when the warning is declined", async () => {
    vi.mocked(getTemplate).mockResolvedValue(makeDraftTemplate("accepted"));
    vi.mocked(publishTemplate).mockReset();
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

    await click(view.button("Xuất bản Mẫu biểu"));
    await click(view.button("Quay lại"));

    expect(view.container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(vi.mocked(publishTemplate)).not.toHaveBeenCalled();
  });

  it("publishes an untested Template once the warning is accepted", async () => {
    vi.mocked(getTemplate).mockResolvedValue(makeDraftTemplate("accepted"));
    vi.mocked(publishTemplate).mockReset();
    vi.mocked(publishTemplate).mockResolvedValue({
      ...makeDraftTemplate("accepted"),
      status: "published",
    });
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

    await click(view.button("Xuất bản Mẫu biểu"));
    await click(view.button("Vẫn xuất bản"));
    await act(async () => {
      await Promise.resolve();
    });

    expect(view.container.querySelector('[role="alertdialog"]')).toBeNull();
    expect(vi.mocked(publishTemplate).mock.calls).toEqual([[7]]);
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

  it("sends a signing prefix plus an optional unit as signer_authority", async () => {
    const detail = {
      ...presetDetailFixture,
      document_types: presetDetailFixture.document_types.map((type) =>
        type.key === "quyet_dinh"
          ? {
            ...type,
            org_constants: [
              ...type.org_constants,
              {
                key: "signer_authority",
                label: "Quyền hạn người ký",
                required: false,
                placeholder: "KT.",
                help: "Tiền tố và đơn vị.",
                allowed_prefixes: ["TM.", "KT."],
              },
            ],
          }
          : type,
      ),
    };
    vi.mocked(listAvailablePresets).mockResolvedValue([
      {
        id: 3,
        slug: "nd30-2020",
        name: presetDetailFixture.name,
        version: 1,
        document_type_keys: ["quyet_dinh", "cong_van"],
      },
    ]);
    vi.mocked(getPresetDetail).mockResolvedValue(detail);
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

    const prefix = view.element<HTMLSelectElement>('select[aria-label="Tiền tố quyền hạn"]');
    expect([...prefix.options].map((option) => option.value)).toEqual(["", "TM.", "KT."]);
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(prefix, "TM.");
      prefix.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const authorityUnit = view.element<HTMLInputElement>('input[aria-label="Đơn vị hoặc cấp trên"]');
    // Preserves spaces between words while typing incrementally (e.g. "BAN ").
    await typeText(authorityUnit, "BAN ");
    expect(authorityUnit.value).toBe("BAN ");
    await typeText(authorityUnit, "BAN THƯỜNG VỤ");
    await typeText(view.element<HTMLInputElement>("input[required]"), "Quyết định ký thay");
    await typeText(
      view.element<HTMLInputElement>('input[placeholder="TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN"]'),
      "TRƯỜNG X",
    );

    await act(async () => {
      view.element<HTMLFormElement>("form").requestSubmit();
    });

    expect(createPresetTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        org_constants: expect.objectContaining({ signer_authority: "TM. BAN THƯỜNG VỤ" }),
      }),
    );
  });

  it("edits a preset template in the composer and downloads the blank frame", async () => {
    const presetTemplate = {
      ...makeDraftTemplate("accepted"),
      source_type: "preset" as const,
      preset_id: 3,
      document_type_key: "quyet_dinh",
      org_constants: { issuing_org: "TRƯỜNG X" },
      preset_composition: null,
    };
    vi.mocked(getTemplate).mockResolvedValue(presetTemplate);
    vi.mocked(getPresetDetail).mockResolvedValue({
      ...presetDetailFixture,
      document_types: presetDetailFixture.document_types.map((type) =>
        type.key === "quyet_dinh"
          ? {
            ...type,
            default_heading_style: "none",
            default_body_sections: [
              {
                id: "noi_dung",
                title: "Nội dung",
                items: [
                  {
                    kind: "field" as const,
                    key: "noi_dung",
                    label: "Nội dung quyết định",
                    field_type: "long_text" as const,
                    required: true,
                    prefix: "",
                    drop_if_empty: false,
                    currency: null,
                    instruction: "",
                    options: [],
                    min_length: null,
                    max_length: null,
                  },
                ],
              },
            ],
          }
          : type,
      ),
    });
    vi.mocked(downloadTemplateSource).mockResolvedValue({
      blob: new Blob(["docx"]),
      filename: "khung.docx",
      headers: new Headers(),
    });
    const saved = { ...presetTemplate, preset_composition: null };
    vi.mocked(updatePresetComposition).mockResolvedValue(saved);

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/7"]}>
        <Routes>
          <Route path="/app/forms/:templateId" element={<TemplateImportPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(view.container.textContent).toContain("Thông tin cơ quan và người ký");
    expect(view.element('[aria-label="Thu phóng Bản xem trước"]')).toBeTruthy();
    expect(view.element<HTMLButtonElement>('[title="Thu nhỏ tài liệu"]')).toBeTruthy();
    expect(view.element<HTMLButtonElement>('[title="Phóng to tài liệu"]')).toBeTruthy();
    expect(view.element<HTMLInputElement>("input[aria-label='Nhãn trường']").value).toBe(
      "Nội dung quyết định",
    );
    expect(view.container.textContent).not.toContain("Đánh dấu vị trí thủ công");
    expect(view.container.querySelectorAll(".preset-composer-grid article")).toHaveLength(1);

    await click(view.button("Áp dụng khung"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(updatePresetComposition).toHaveBeenCalledWith(
      7,
      { issuing_org: "TRƯỜNG X" },
      expect.objectContaining({
        body_sections: [
          expect.objectContaining({
            id: "noi_dung",
            items: [expect.objectContaining({ kind: "field", key: "noi_dung", label: "Nội dung quyết định" })],
          }),
        ],
      }),
    );

    await click(view.button("Tải khung .docx"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(downloadTemplateSource).toHaveBeenCalledWith(7);
  });

  it("sends starter composition on creation and auto-applies dirty composer edits before publish", async () => {
    const starterDetail = {
      ...presetDetailFixture,
      document_types: presetDetailFixture.document_types.map((type) =>
        type.key === "quyet_dinh"
          ? {
            ...type,
            default_heading_style: "dieu" as const,
            default_body_sections: [
              {
                id: "dieu_1",
                title: "Phê duyệt",
                items: [
                  {
                    kind: "field" as const,
                    key: "noi_dung_1",
                    label: "Nội dung điều 1",
                    field_type: "long_text" as const,
                    required: true,
                    prefix: "",
                    drop_if_empty: false,
                    currency: null,
                    instruction: "",
                    options: [],
                    min_length: null,
                    max_length: null,
                  },
                ],
              },
            ],
          }
          : type,
      ),
    };
    vi.mocked(listAvailablePresets).mockResolvedValue([
      {
        id: 3,
        slug: "nd30-2020",
        name: starterDetail.name,
        version: 1,
        document_type_keys: ["quyet_dinh", "cong_van"],
      },
    ]);
    vi.mocked(getPresetDetail).mockResolvedValue(starterDetail);
    vi.mocked(previewPresetDocumentType).mockResolvedValue({
      document_type_key: "quyet_dinh",
      html: "<div>preview</div>",
      fields: [],
    });
    const createdTemplate: TemplateDraft = {
      ...makeDraftTemplate("accepted"),
      source_type: "preset",
      preset_id: 3,
      document_type_key: "quyet_dinh",
      org_constants: { issuing_org: "TRƯỜNG X" },
      preset_composition: {
        can_cu: { mode: "default", fixed_lines: [] },
        kinh_gui: { mode: "default", fixed_lines: [] },
        tham_quyen_ban_hanh: { mode: "default", fixed_lines: [] },
        theo_de_nghi: { mode: "default", fixed_lines: [] },
        noi_nhan_fixed: [],
        noi_nhan_fillable: true,
        ho_ten_fixed: null,
        heading_style: "dieu",
        body_sections: starterDetail.document_types[0]!.default_body_sections!,
      },
    };
    vi.mocked(createPresetTemplate).mockResolvedValue(createdTemplate);
    vi.mocked(getTemplate).mockResolvedValue(createdTemplate);
    vi.mocked(updatePresetComposition).mockResolvedValue(createdTemplate);
    vi.mocked(publishTemplate).mockResolvedValue({ ...createdTemplate, status: "published" });

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/new?preset=3&type=quyet_dinh"]}>
        <Routes>
          <Route path="/app/forms/new" element={<TemplateImportPage />} />
          <Route path="/app/forms/:templateId" element={<TemplateImportPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    await typeText(view.element<HTMLInputElement>("input[required]"), "Quyết định mới");
    await typeText(
      view.element<HTMLInputElement>('input[placeholder="TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN"]'),
      "TRƯỜNG X",
    );
    await act(async () => {
      view.element<HTMLFormElement>("form").requestSubmit();
      await Promise.resolve();
    });

    expect(createPresetTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        composition: expect.objectContaining({
          heading_style: "dieu",
          body_sections: [expect.objectContaining({ id: "dieu_1" })],
        }),
      }),
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(view.container.textContent).toContain("cuối mỗi dòng “;”; dòng cuối “.”");

    await typeText(
      view.element<HTMLInputElement>("input[aria-label='Nhãn trường']"),
      "Nội dung đã sửa",
    );
    expect(view.container.textContent).toContain("Chưa áp dụng khung");

    await click(view.button("Xuất bản Mẫu biểu"));
    await click(view.button("Vẫn xuất bản"));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(updatePresetComposition).toHaveBeenCalledWith(
      7,
      { issuing_org: "TRƯỜNG X" },
      expect.objectContaining({
        body_sections: [
          expect.objectContaining({
            items: [expect.objectContaining({ label: "Nội dung đã sửa" })],
          }),
        ],
      }),
    );
    expect(publishTemplate).toHaveBeenCalledWith(7);
  });

  it("keeps the two-column authoring layout with status filter, manual add, and test drawer", async () => {
    const base = makeDraftTemplate("proposed");
    const candidate2 = {
      ...base.review!.candidates[0]!,
      id: "noi_nhan",
      label: "Nơi nhận",
      status: "accepted" as const,
    };
    const templateWithTwo: TemplateDraft = {
      ...base,
      review: {
        ...base.review!,
        candidates: [base.review!.candidates[0]!, candidate2],
      },
    };
    vi.mocked(getTemplate).mockResolvedValue(templateWithTwo);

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

    const grid = view.element(".doc-authoring-grid");
    // Two-column State 1: field list + document preview, no configuration panel.
    expect(grid.classList.contains("is-selecting")).toBe(true);
    expect(grid.classList.contains("has-editor")).toBe(false);
    expect(view.element(".doc-fields-panel")).toBeTruthy();
    expect(view.element(".doc-source-preview")).toBeTruthy();

    // Filter pills filter visible candidates cleanly
    await click(view.button("Đã duyệt (1)"));
    expect(view.container.querySelectorAll(".doc-field-row")).toHaveLength(1);
    expect(view.container.querySelector(".doc-field-row")?.textContent).toContain("Nơi nhận");

    await click(view.button("Tất cả (2)"));
    expect(view.container.querySelectorAll(".doc-field-row")).toHaveLength(2);

    // Clicking a detected field row swaps to State 2: preview + configuration panel.
    await click(view.element<HTMLButtonElement>(".doc-field-row"));
    expect(grid.classList.contains("is-configuring")).toBe(true);
    expect(view.container.textContent).toContain("Thiết lập Field");
    expect(view.container.querySelector(".doc-fields-panel")).toBeNull();
    expect(view.container.textContent).not.toContain("Field phát hiện");

    // The manual-add footer button returns to State 2 with the manual editor open.
    await click(view.element<HTMLButtonElement>('button[aria-label="Quay lại danh sách Field"]'));
    expect(grid.classList.contains("is-selecting")).toBe(true);
    await click(view.button("+ Thêm Field thủ công"));
    expect(view.container.textContent).toContain("Thêm Field thủ công");

    // Chế độ test opens as a dialog drawer and closes cleanly
    await click(view.button("Chế độ test"));
    expect(view.container.querySelector('[role="dialog"]')?.textContent).toContain("Chế độ test");
    await click(view.element<HTMLButtonElement>('[aria-label="Đóng chế độ test"]'));
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shows compliance deviations and refreshes the source preview after normalize", async () => {
    const draft = {
      ...makeDraftTemplate("accepted"),
      preset_id: 3,
      compliance: {
        preset_id: 3,
        preset_name: "NĐ 30",
        deviations: [
          {
            path: "core.page.margin.top",
            expected: "20",
            actual: "12.7",
            message: "Lề trên là 12.7 mm, preset yêu cầu 20 mm.",
          },
        ],
      },
    };
    vi.mocked(getTemplate).mockResolvedValue(draft);
    vi.mocked(listAvailablePresets).mockResolvedValue([
      { id: 3, slug: "nd30", name: "NĐ 30", version: 1, document_type_keys: [] },
    ]);
    vi.mocked(normalizeTemplatePageFont).mockResolvedValue({
      ...draft,
      compliance: { ...draft.compliance, deviations: [] },
    });
    vi.mocked(getTemplateSourcePreview).mockResolvedValue("<div>after-normalize</div>");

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

    expect(view.container.textContent).toContain("Đối chiếu thể thức");
    await click(view.element<HTMLButtonElement>('[role="tab"]:nth-child(2)'));
    expect(view.container.textContent).toContain("Lề trên là 12.7 mm, preset yêu cầu 20 mm.");
    await click(view.button("Chuẩn hóa khổ giấy và phông mặc định"));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(normalizeTemplatePageFont).toHaveBeenCalledWith(7);
    expect(getTemplateSourcePreview).toHaveBeenCalledWith(7);
    expect(view.container.textContent).toContain("khớp preset");
    expect(view.container.textContent).not.toContain("Lề trên là 12.7 mm");
    expect(view.container.textContent).not.toContain("Chuẩn hóa khổ giấy và phông mặc định");
    expect(view.container.innerHTML).toContain("after-normalize");
  });

  it("shows a saved compliance report on a published upload without editing controls", async () => {
    vi.mocked(getTemplate).mockResolvedValue({
      ...makeDraftTemplate("accepted"),
      status: "published",
      preset_id: 3,
      compliance: {
        preset_id: 3,
        preset_name: "NĐ 30",
        deviations: [
          {
            path: "core.page.size",
            expected: "A4",
            actual: "Letter",
            message: "Khổ giấy là Letter, preset yêu cầu A4.",
          },
        ],
      },
    });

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

    expect(view.container.textContent).toContain("Đối chiếu thể thức");
    await click(view.element<HTMLButtonElement>('[role="tab"]:nth-child(2)'));
    expect(view.container.textContent).toContain("Khổ giấy là Letter, preset yêu cầu A4.");
    expect(view.container.textContent).toContain("Preset: NĐ 30");
    expect(view.container.querySelector("[aria-label='Preset đối chiếu']")).toBeNull();
    expect(
      [...view.container.querySelectorAll("button")].some(
        (button) => button.textContent?.trim() === "Chuẩn hóa khổ giấy và phông mặc định",
      ),
    ).toBe(false);
  });

  it("shows a loading screen (not the import UI) while an existing template loads", async () => {
    let resolveTemplate!: (value: TemplateDraft) => void;
    vi.mocked(getTemplate).mockReturnValue(
      new Promise<TemplateDraft>((resolve) => {
        resolveTemplate = resolve;
      }),
    );

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/7"]}>
        <Routes>
          <Route path="/app/forms/:templateId" element={<TemplateImportPage />} />
        </Routes>
      </MemoryRouter>,
    );

    // Before the fetch resolves: never the create/import screen.
    expect(view.container.textContent).not.toContain("Tạo Mẫu biểu");
    expect(view.container.textContent).not.toContain("Chọn tệp DOCX");
    expect(view.container.textContent).not.toContain("Tạo từ Preset");
    expect(view.container.querySelector('[role="status"]')).not.toBeNull();

    await act(async () => {
      resolveTemplate(makeDraftTemplate("accepted"));
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });

    // After the fetch resolves: the configure/publish view.
    expect(view.container.textContent).toContain("Field phát hiện");
    expect(view.container.textContent).toContain("Xuất bản Mẫu biểu");
  });

  it("keeps the import screen for /app/forms/new without calling getTemplate", async () => {
    await view.render(
      <MemoryRouter initialEntries={["/app/forms/new"]}>
        <Routes>
          <Route path="/app/forms/new" element={<TemplateImportPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(getTemplate).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain("Tạo Mẫu biểu");
    expect(view.container.textContent).toContain("Chọn tệp DOCX");
  });

  it("shows an error panel instead of the import UI when an existing template fails to load", async () => {
    vi.mocked(getTemplate).mockRejectedValue(new Error("Template not found"));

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

    expect(view.container.textContent).toContain("Không tải được mẫu biểu");
    expect(view.container.textContent).toContain("Quay lại thư viện");
    expect(view.container.textContent).not.toContain("Tạo Mẫu biểu");
    expect(view.container.textContent).not.toContain("Chọn tệp DOCX");
  });

  it("creates a personal Draft from a published Template and navigates to it (UC-C02)", async () => {
    vi.mocked(getTemplate).mockResolvedValue({
      ...makeDraftTemplate("accepted"),
      status: "published",
      is_one_off: false,
    });
    vi.mocked(createDraft).mockResolvedValue({ draft: { id: 55 } } as never);

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/7"]}>
        <Routes>
          <Route path="/app/forms/:templateId" element={<TemplateImportPage />} />
          <Route path="/app/drafts/:draftId" element={<div>Draft Editor 55</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const titleInput = view.element<HTMLInputElement>('input[aria-label="Tên Bản nháp"]');
    const createBtn = view.button("Tạo Bản nháp");
    await typeText(titleInput, "   ");
    expect(createBtn.disabled).toBe(true);
    expect(document.body.textContent).toContain("Nhập tên trước khi tạo");

    await typeText(titleInput, "  Tờ trình tháng 12  ");
    expect(createBtn.disabled).toBe(false);
    await click(createBtn);
    await act(async () => {
      await Promise.resolve();
    });

    expect(createDraft).toHaveBeenCalledWith(7, "Tờ trình tháng 12");
    expect(view.container.textContent).toContain("Draft Editor 55");
  });

  it("stays on the Template page when creating a personal Draft fails (UC-C02 A3)", async () => {
    vi.mocked(getTemplate).mockResolvedValue({
      ...makeDraftTemplate("accepted"),
      status: "published",
      is_one_off: false,
    });
    vi.mocked(createDraft).mockRejectedValue(new Error("Không thể tạo bản nháp"));

    await view.render(
      <MemoryRouter initialEntries={["/app/forms/7"]}>
        <Routes>
          <Route path="/app/forms/:templateId" element={<TemplateImportPage />} />
          <Route path="/app/drafts/:draftId" element={<div>Draft Editor 55</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    await typeText(view.element<HTMLInputElement>('input[aria-label="Tên Bản nháp"]'), "Bản nháp lỗi");
    await click(view.button("Tạo Bản nháp"));
    await act(async () => {
      await Promise.resolve();
    });

    expect(view.showToast).toHaveBeenCalledWith("Không thể tạo bản nháp", undefined, "error");
    expect(view.container.textContent).not.toContain("Draft Editor 55");
  });
});
