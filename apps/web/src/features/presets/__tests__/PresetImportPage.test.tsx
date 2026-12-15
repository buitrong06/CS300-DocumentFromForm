// @vitest-environment jsdom

import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../../shared/api/http";
import {
  importPresetDocx,
  listAvailablePresets,
  previewDraftPreset,
  savePreset,
} from "../../template-authoring/api";
import type { PresetImport } from "../../template-authoring/formGeneration";
import { click, createTestView, typeText } from "../../workspaces/__tests__/dom";
import { PresetImportPage } from "../PresetImportPage";

vi.mock("../../template-authoring/api", () => ({
  importPresetDocx: vi.fn(),
  listAvailablePresets: vi.fn(),
  previewDraftPreset: vi.fn(),
  savePreset: vi.fn(),
}));

const imported: PresetImport = {
  filename: "mau-quyet-dinh.docx",
  sha256: "abc",
  suggested_name: "mau quyet dinh",
  core: {
    page: { size: "A4", orientation: "portrait", margin: { top: 20, bottom: 20, left: 30, right: 15 } },
    font: { family: "Times New Roman", color: "000000" },
    styles: {
      body: { size: 14, case: "normal", align: "justify", first_line_indent: 12.7 },
      can_cu: { size: 13, case: "normal", italic: true, align: "justify" },
    },
  },
  advanced: { decorations: {} },
  evidence: {
    "core.styles.can_cu": { kind: "docx", quote: "Căn cứ Luật Giáo dục đại học;", review: "unreviewed" },
    "core.styles.body": { kind: "docx", quote: "Điều 1. Nội dung", review: "unreviewed" },
  },
  flags: [
    { path: "core.styles.can_cu.size", level: "uncertain", message: "Giá trị không đồng nhất" },
    { path: "core.styles.kinh_gui", level: "missing", message: "Không tìm thấy" },
  ],
  unsupported: ["Chữ ký và dấu đỏ chồng lên trang (signing_overlays) chưa được renderer hỗ trợ."],
  detected_roles: ["body", "can_cu"],
  missing_roles: ["kinh_gui"],
};

async function upload(view: ReturnType<typeof createTestView>) {
  const input = view.element<HTMLInputElement>('input[type="file"]');
  const file = new File(["x"], "mau-quyet-dinh.docx");
  await act(async () => {
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    view.element<HTMLFormElement>("form").requestSubmit();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("PresetImportPage", () => {
  const view = createTestView();

  function renderPage() {
    return view.render(
      <MemoryRouter initialEntries={["/app/presets/import"]}>
        <Routes>
          <Route path="/app/presets/import" element={<PresetImportPage />} />
          <Route path="/app/presets/:id" element={<p>Chi tiết preset vừa lưu</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  beforeEach(() => {
    vi.mocked(importPresetDocx).mockReset();
    vi.mocked(savePreset).mockReset();
    vi.mocked(listAvailablePresets).mockResolvedValue([
      { id: 1, slug: "nd30-2020", name: "Thể thức ND30", version: 1, document_type_keys: ["quyet_dinh", "cong_van"] },
    ]);
    vi.mocked(previewDraftPreset).mockResolvedValue({
      document_type_key: "quyet_dinh",
      html: "<div>xem trước</div>",
      fields: [],
    });
  });

  it("shows an error when the file cannot be read", async () => {
    vi.mocked(importPresetDocx).mockRejectedValue(new ApiError("The file is not a readable DOCX document", 422));
    await renderPage();
    await upload(view);

    expect(view.container.querySelector('[role="alert"]')?.textContent).toContain("not a readable DOCX");
    expect(view.container.textContent).not.toContain("Kiểu chữ theo vai trò");
  });

  it("shows each value with its source, flags uncertain ones and lists unsupported rules", async () => {
    vi.mocked(importPresetDocx).mockResolvedValue(imported);
    await renderPage();
    await upload(view);

    const text = view.container.textContent ?? "";
    expect(text).toContain("Đã đọc 2 vai trò từ mau-quyet-dinh.docx");
    expect(text).toContain("“Căn cứ Luật Giáo dục đại học;”");
    expect(text).toContain("Không chắc");
    expect(text).toContain("signing_overlays");
    expect(text).toContain("+ Kính gửi");
    expect(view.element<HTMLInputElement>('input[aria-label="Tên preset"]').value).toBe("mau quyet dinh");
    expect(view.element<HTMLSelectElement>('select[aria-label="Preset gốc"]').value).toBe("1");
    expect(view.element<HTMLInputElement>('input[aria-label="Lề trái"]').value).toBe("30");
  });

  it("saves the corrected values with the base preset and marks edited ones", async () => {
    vi.mocked(importPresetDocx).mockResolvedValue(imported);
    vi.mocked(savePreset).mockResolvedValue({ id: 9 } as never);
    await renderPage();
    await upload(view);

    await typeText(view.element<HTMLInputElement>('input[aria-label="Căn cứ – Cỡ (pt)"]'), "14");
    await click(view.button("+ Kính gửi"));
    await typeText(view.element<HTMLInputElement>('input[aria-label="Tên preset"]'), "Quyết định của Trường X");
    await act(async () => {
      view.container.querySelectorAll("form")[1]!.requestSubmit();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(savePreset).toHaveBeenCalledTimes(1);
    const request = vi.mocked(savePreset).mock.calls[0]![0];
    expect(request.name).toBe("Quyết định của Trường X");
    expect(request.base_preset_id).toBe(1);
    expect(request.core.styles.can_cu?.size).toBe(14);
    expect(request.core.styles.kinh_gui).toEqual({ size: 14, case: "normal", align: "left" });
    expect(request.evidence["core.styles.can_cu"]?.review).toBe("edited");
    expect(request.evidence["core.styles.kinh_gui"]?.kind).toBe("manual");
    expect(view.container.textContent).toContain("Chi tiết preset vừa lưu");
  });

  it("lists what to correct when the server rejects the preset", async () => {
    vi.mocked(importPresetDocx).mockResolvedValue(imported);
    vi.mocked(savePreset).mockRejectedValue(
      new ApiError("Tên preset đã được dùng; hãy chọn tên khác.", 409, {
        message: "Tên preset đã được dùng; hãy chọn tên khác.",
        issues: [{ path: "name", message: "Tên preset đã được dùng; hãy chọn tên khác." }],
      }),
    );
    await renderPage();
    await upload(view);
    await act(async () => {
      view.container.querySelectorAll("form")[1]!.requestSubmit();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const alert = view.container.querySelector('[role="alert"]')?.textContent ?? "";
    expect(alert).toContain("Tên preset đã được dùng");
    expect(alert).toContain("name");
    expect(view.container.textContent).not.toContain("Chi tiết preset vừa lưu");
  });

  it("renders a test preview of the unsaved values on top of the base preset", async () => {
    vi.mocked(importPresetDocx).mockResolvedValue(imported);
    await renderPage();
    await upload(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
    });

    expect(previewDraftPreset).toHaveBeenCalled();
    const request = vi.mocked(previewDraftPreset).mock.calls[0]![0];
    expect(request.base_preset_id).toBe(1);
    expect(request.document_type_key).toBe("quyet_dinh");
    expect(view.container.querySelector(".preset-paper")?.textContent).toContain("xem trước");
  });

  it("edits paper size, shows page and font flags, lists advanced styles, and keeps a cleared margin", async () => {
    vi.mocked(importPresetDocx).mockResolvedValue({
      ...imported,
      core: {
        ...imported.core,
        page: { ...imported.core.page, size: "Letter" },
      },
      advanced: {
        styles: { phu_luc_label: { size: 13, bold: true, align: "center" } },
      },
      flags: [
        ...imported.flags,
        { path: "core.page.size", level: "uncertain", message: "Khổ giấy không phải A4" },
        { path: "core.font.family", level: "uncertain", message: "Nhiều phông trong file" },
      ],
    });
    vi.mocked(savePreset).mockResolvedValue({ id: 9 } as never);
    await renderPage();
    await upload(view);

    const size = view.element<HTMLSelectElement>('select[aria-label="Khổ giấy"]');
    expect(size.value).toBe("Letter");
    expect([...size.options].map((option) => option.value)).toEqual(
      expect.arrayContaining(["A4", "A3", "A5", "Letter"]),
    );
    expect(view.element<HTMLSelectElement>('select[aria-label="Hướng giấy"]').value).toBe("portrait");
    const text = view.container.textContent ?? "";
    expect(text).toContain("Khổ giấy không phải A4");
    expect(text).toContain("Nhiều phông trong file");
    expect(text).toContain("Nhãn phụ lục");

    await act(async () => {
      size.value = "A4";
      size.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const orientation = view.element<HTMLSelectElement>('select[aria-label="Hướng giấy"]');
    await act(async () => {
      orientation.value = "landscape";
      orientation.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await typeText(view.element<HTMLInputElement>('input[aria-label="Lề trái"]'), "");
    await act(async () => {
      view.container.querySelectorAll("form")[1]!.requestSubmit();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const request = vi.mocked(savePreset).mock.calls[0]![0];
    expect(request.core.page.size).toBe("A4");
    expect(request.core.page.orientation).toBe("landscape");
    expect(request.core.page.margin.left).toBeNull();
    expect(request.core.page.margin.top).toBe(20);
  });

  it("leaves the base preset unset when the sample uses the Đoàn number style", async () => {
    vi.mocked(importPresetDocx).mockResolvedValue({
      ...imported,
      advanced: { document_number: { style: "doan" } },
    });
    await renderPage();
    await upload(view);

    expect(view.element<HTMLSelectElement>('select[aria-label="Preset gốc"]').value).toBe("");
  });
});
