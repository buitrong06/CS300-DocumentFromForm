// @vitest-environment jsdom

import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getPresetDetail, previewPresetDocumentType } from "../../template-authoring/api";
import { click, createTestView } from "../../workspaces/__tests__/dom";
import { PresetDetailPage } from "../PresetDetailPage";
import { presetDetailFixture } from "./fixtures";

vi.mock("../../template-authoring/api", () => ({
  getPresetDetail: vi.fn(),
  previewPresetDocumentType: vi.fn(),
}));

describe("PresetDetailPage", () => {
  const view = createTestView();

  beforeEach(() => {
    vi.mocked(getPresetDetail).mockResolvedValue(presetDetailFixture);
    vi.mocked(previewPresetDocumentType).mockResolvedValue({
      document_type_key: "quyet_dinh",
      html: '<div class="docx-preview-page"><p>QUYẾT ĐỊNH</p></div>',
      fields: [],
    });
  });

  async function renderPage() {
    await view.render(
      <MemoryRouter initialEntries={["/app/presets/3"]}>
        <Routes>
          <Route path="/app/presets/:presetId" element={<PresetDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  function tab(label: string): HTMLButtonElement {
    const found = [...view.container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (button) => button.textContent === label,
    );
    if (!found) throw new Error(`Tab missing: ${label}`);
    return found;
  }

  it("opens on the document types with their fields and a Template link for that type", async () => {
    await renderPage();

    expect(getPresetDetail).toHaveBeenCalledWith(3);
    expect(view.container.textContent).toContain("Quyết định (cá biệt) quy định trực tiếp");
    expect(view.container.textContent).toContain("Các trường cần điền (1)");
    expect(view.container.textContent).toContain("Mỗi căn cứ một dòng");
    const link = [...view.container.querySelectorAll("a")].find(
      (anchor) => anchor.textContent === "Tạo Mẫu biểu từ loại này",
    );
    expect(link?.getAttribute("href")).toBe("/app/forms/new?preset=3&type=quyet_dinh");
  });

  it("switches document type and renders the server preview", async () => {
    await renderPage();
    await vi.waitFor(() => expect(previewPresetDocumentType).toHaveBeenCalled());
    expect(previewPresetDocumentType).toHaveBeenCalledWith(3, "quyet_dinh", {});

    const congVan = [...view.container.querySelectorAll<HTMLButtonElement>(".preset-type-btn")].find(
      (button) => button.textContent === "Công văn",
    );
    await click(congVan as HTMLButtonElement);
    expect(view.container.textContent).toContain("Kính gửi: {{kinh_gui}}");
  });

  it("shows page, font, styles, rules, and self-check tabs", async () => {
    await renderPage();

    await click(tab("Trang và phông chữ"));
    expect(view.container.textContent).toContain("Times New Roman");
    expect(view.container.textContent).toContain("30 mm");

    await click(tab("Kiểu chữ"));
    expect(view.container.textContent).toContain("Quốc hiệu");
    expect(view.container.textContent).toContain("13 pt (cho phép 12–13)");
    expect(view.container.textContent).toContain("In hoa, đậm");

    await click(tab("Đường kẻ và quy tắc"));
    expect(view.container.textContent).toContain("đường kẻ dưới, dài 100% dòng chữ");
    expect(view.container.textContent).toContain("cuối mỗi dòng");

    await click(tab("Tự kiểm tra"));
    expect(view.container.textContent).toContain("Trích yếu là một câu ngắn gọn.");
    expect(view.container.textContent).toContain("Xác định và đóng dấu độ mật.");
  });

  it("reports a preset that cannot be loaded", async () => {
    vi.mocked(getPresetDetail).mockRejectedValue(new Error("Không tìm thấy preset"));
    await renderPage();
    expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
      "Không tìm thấy preset",
    );
  });

  it("clears the previous preset error when another preset loads", async () => {
    function GoToFour() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => navigate("/app/presets/4")}>
          Mở preset khác
        </button>
      );
    }

    vi.mocked(getPresetDetail).mockImplementation(async (presetId: number) => {
      if (presetId === 4) return { ...presetDetailFixture, id: 4 };
      throw new Error("Không tìm thấy preset");
    });
    await view.render(
      <MemoryRouter initialEntries={["/app/presets/3"]}>
        <Routes>
          <Route
            path="/app/presets/:presetId"
            element={
              <>
                <GoToFour />
                <PresetDetailPage />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
      "Không tìm thấy preset",
    );

    await click(view.button("Mở preset khác"));

    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    expect(view.container.textContent).toContain("Thể thức văn bản hành chính");
  });
});
