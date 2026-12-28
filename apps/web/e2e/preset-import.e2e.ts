import { readFileSync } from "node:fs";

import { expect, type Page, test } from "@playwright/test";

import { api, button, DOCX_MIME, openAs, PRESET } from "./support";

/**
 * Importing a FormattingPreset from a sample DOCX (UC-A01). A1, reading a regulation with an LLM, is
 * not implemented (DEC-029). The samples are in docs/test/sample_preset_docx/.
 */
const AUTHOR = "ws-admin";
const SAMPLES = new URL("../../../docs/test/sample_preset_docx/", import.meta.url);

interface PresetDetail {
  is_builtin: boolean;
  page: { margin: Record<string, number>; orientation: string };
  font: { family: string };
  styles: { role: string; properties: Record<string, unknown> }[];
}

const names = async () =>
  (await api<{ name: string }[]>(AUTHOR, "/presets")).map((preset) => preset.name);
const readButton = (page: Page) => button(page, "Đọc định dạng");
const saveButton = (page: Page) => button(page, "Lưu preset vào thư viện");
const styleRow = (page: Page, role: string) =>
  page.getByRole("table", { name: "Kiểu chữ đã đọc" }).getByRole("row").filter({ hasText: role });

async function read(page: Page, name: string, buffer: Buffer): Promise<void> {
  await page.getByLabel("File DOCX mẫu").setInputFiles({ name, mimeType: DOCX_MIME, buffer });
  await readButton(page).click();
}
const readSample = (page: Page, file: string) =>
  read(page, file, readFileSync(new URL(file, SAMPLES)));

/** Save, wait for the detail page and return what the server stored. */
async function saveAndLoad(page: Page): Promise<PresetDetail> {
  await saveButton(page).click();
  await expect(page).toHaveURL(/\/app\/presets\/\d+$/);
  return api(AUTHOR, `/presets/${page.url().split("/").pop()}`);
}

test("UC-A01 luồng chính: đọc DOCX mẫu, xem nguồn từng giá trị rồi lưu vào thư viện", async ({
  browser,
}) => {
  const page = await openAs(browser, AUTHOR, "/app/presets");
  await page.getByRole("link", { name: "Import preset từ DOCX mẫu" }).click();
  await expect(readButton(page)).toBeDisabled();
  await readSample(page, "quyet-dinh-noi-bo-khoa.docx");

  await expect(page.getByLabel("Tên preset")).toHaveValue("quyet dinh noi bo khoa");
  await expect(page.getByLabel("Lề trái")).toHaveValue("25");
  await expect(page.getByLabel("Phông chữ chính")).toHaveValue("Arial");
  await expect(styleRow(page, "trich_yeu")).toContainText("Về việc bổ nhiệm Trưởng phòng Đào tạo");
  await expect(page.getByText("Quy tắc chưa hỗ trợ")).toBeVisible();
  await page.getByLabel("Tên preset").fill("A01 Nội bộ khoa");
  const saved = await saveAndLoad(page);
  expect(saved).toMatchObject({ is_builtin: false, font: { family: "Arial" } });
  expect(saved.page.margin).toMatchObject({ top: 20, bottom: 20, left: 25, right: 15 });

  for (const tab of ["Kiểu chữ", "Đường kẻ và quy tắc", "Tự kiểm tra", "Trang và phông chữ"]) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    await expect(page.getByRole("tabpanel")).not.toBeEmpty();
  }
  await expect(page.getByRole("table", { name: "Lề trang" })).toContainText("25 mm");
  await page.getByRole("link", { name: "← Thư viện preset" }).click();
  await expect(page.getByRole("article").filter({ hasText: "A01 Nội bộ khoa" })).toBeVisible();
  await page.context().close();
});

test("UC-A01 A2: file hỏng bị từ chối, thư viện không đổi", async ({ browser }) => {
  const before = await names();
  const page = await openAs(browser, AUTHOR, "/app/presets/import");
  await read(page, "hong.docx", Buffer.from("không phải DOCX"));
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(saveButton(page)).toHaveCount(0);

  // The page recovers: a good file is still read afterwards.
  await readSample(page, "quyet-dinh-nd30-co-nho.docx");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(saveButton(page)).toBeEnabled();
  expect(await names()).toEqual(before);
  await page.context().close();
});

test("UC-A01 A3: trùng tên hoặc thiếu giá trị bắt buộc thì báo chỗ cần sửa", async ({ browser }) => {
  const page = await openAs(browser, AUTHOR, "/app/presets/import");
  await readSample(page, "quyet-dinh-nd30-co-nho.docx");
  await page.getByLabel("Tên preset").fill(" ");
  await expect(saveButton(page)).toBeDisabled();

  await page.getByLabel("Tên preset").fill(PRESET);
  await page.getByLabel("Lề trên").fill("");
  await saveButton(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "margin" })).toBeVisible();
  await page.getByLabel("Lề trên").fill("20");
  await saveButton(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "Tên preset đã được dùng" })).toBeVisible();
  expect((await names()).filter((name) => name === PRESET)).toHaveLength(1);

  await page.getByLabel("Tên preset").fill("A01 Sau khi sửa tên");
  await saveAndLoad(page);
  await page.context().close();
});

test("UC-A01 bước 5: mở rộng preset có sẵn, sửa giá trị, dựng thử rồi lưu", async ({ browser }) => {
  const page = await openAs(browser, AUTHOR, "/app/presets/import");
  await readSample(page, "quyet-dinh-nd30-le-rong.docx");
  await page.getByLabel("Preset gốc").selectOption({ label: `${PRESET} · v1` });
  await page.getByLabel("Tên preset").fill("A01 Mở rộng Nghị định 30");
  await page.getByLabel("Lề phải").fill("17.5");
  await page.getByLabel("Tên loại văn bản – Cỡ (pt)").fill("16");
  await page.getByLabel("Tên loại văn bản – Nghiêng").check();
  await page.getByLabel("Trích yếu – Căn lề").selectOption({ label: "Trái" });
  await expect(styleRow(page, "ten_loai")).toContainText("Đã sửa");
  await button(page, "+ Kính gửi").click(); // the sample has no such paragraph
  await expect(styleRow(page, "kinh_gui")).toContainText("Nhập thủ công");

  await page.getByLabel("Loại văn bản dựng thử").selectOption({ label: "Tờ trình" });
  const preview = page.getByRole("img", { name: "Bản xem trước mẫu to_trinh" });
  await expect(preview).toContainText("TỜ TRÌNH");

  const saved = await saveAndLoad(page);
  expect(saved.page.margin.right).toBe(17.5);
  const style = (role: string) => saved.styles.find((item) => item.role === role)!.properties;
  expect(style("ten_loai")).toMatchObject({ size: 16, italic: true });
  expect(style("trich_yeu")).toMatchObject({ align: "left" });
  expect(style("kinh_gui")).toMatchObject({ align: "left" });
  await page.context().close();
});

test("UC-A01 thoát khi chưa lưu thì thư viện không đổi", async ({ browser }) => {
  const before = await names();
  const page = await openAs(browser, AUTHOR, "/app/presets/import");
  await readSample(page, "quyet-dinh-kiem-thu-kho-ngang.docx");
  await expect(page.getByLabel("Hướng giấy")).toHaveValue("landscape");
  await page.getByLabel("Tên preset").fill("A01 Không lưu");
  await page.getByRole("link", { name: "← Thư viện preset" }).click();
  await expect(page.getByRole("article").first()).toBeVisible();
  await expect(page.getByText("A01 Không lưu")).toHaveCount(0);
  expect(await names()).toEqual(before);
  await page.context().close();
});
