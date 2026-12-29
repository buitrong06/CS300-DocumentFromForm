import { readFileSync } from "node:fs";

import { type Browser, expect, type Page, test } from "@playwright/test";

import {
  api,
  approvedTemplate,
  button,
  docxText,
  DOCX_MIME,
  type Draft,
  draftFrom,
  fixture,
  keyOf,
  openAs,
  PRESET,
  publishedTemplate,
  publishedToTrinh,
  saveDraft,
  send,
  type Template,
  toast,
  uploadByApi,
} from "./support";

/**
 * Authoring, filling in and the library when something goes wrong or a less common option is
 * chosen: UC-A01..UC-A06, UC-A08, UC-C01 and UC-C03. Failures of the server are simulated with
 * page.route; each scenario then checks that the user's work is kept and can be continued.
 */
const AUTHOR = "ws-admin";
const LIBRARY_USER = "ws-assigner";
test.setTimeout(120_000); // several scenarios load the app more than once
const SAMPLES = new URL("../../../docs/test/sample_preset_docx/", import.meta.url);

/** Answer one API path with an error for `method`; the returned function restores the server. */
async function failing(
  page: Page,
  path: RegExp,
  detail: unknown = "Máy chủ đang lỗi",
  { status = 500, method = "GET" } = {},
): Promise<() => Promise<void>> {
  await page.route(path, (route) =>
    route.request().method() === method
      ? route.fulfill({ status, json: { detail } })
      : route.fallback(),
  );
  return () => page.unroute(path);
}

const shown = (page: Page, text: string) => toast(page).filter({ hasText: text }).last();
const sourcePreview = (page: Page) => page.getByRole("region", { name: "Bản xem trước DOCX nguồn" });
const fieldList = (page: Page) => page.getByRole("region", { name: "Danh sách Field phát hiện" });
const loadTemplate = (id: number) =>
  api<Template & { org_constants: Record<string, string>; preset_composition: Composition }>(
    AUTHOR,
    `/templates/${id}`,
  );
const storedDraft = async (id: number) =>
  (await api<{ draft: Draft }>(AUTHOR, `/drafts/${id}`)).draft;

interface Composition {
  can_cu: { mode: string; fixed_lines: string[] };
  noi_nhan_fillable: boolean;
  body_sections: { title: string; items: Record<string, unknown>[] }[];
}

async function presetId(): Promise<number> {
  const presets = await api<{ id: number; name: string }[]>(AUTHOR, "/presets");
  return presets.find((preset) => preset.name === PRESET)!.id;
}

async function presetTemplate(name: string): Promise<Template> {
  return api<Template>(AUTHOR, "/templates/from-preset", "POST", {
    preset_id: await presetId(),
    document_type_key: "quyet_dinh",
    name,
    org_constants: { issuing_org: "TRƯỜNG KIỂM THỬ", signer_title: "HIỆU TRƯỞNG" },
  });
}

test.describe("UC-A01 Bộ định dạng", () => {
  test("UC-A01 bước 4-5: khổ giấy không hỗ trợ bị từ chối, sửa lại thì lưu đúng phông và kiểu chữ", async ({
    browser,
  }) => {
    const page = await openAs(browser, AUTHOR, "/app/presets/import");
    const file = "quyet-dinh-nd30-le-rong.docx";
    await page.getByLabel("File DOCX mẫu").setInputFiles({
      name: file,
      mimeType: DOCX_MIME,
      buffer: readFileSync(new URL(file, SAMPLES)),
    });
    await button(page, "Đọc định dạng").click();

    await page.getByLabel("Tên preset").fill("A01 Khổ ngang");
    await page.getByLabel("Khổ giấy").selectOption("A3");
    await page.getByLabel("Hướng giấy").selectOption({ label: "Ngang" });
    await page.getByLabel("Phông chữ chính").fill("Arial");
    await page.getByLabel("Tên loại văn bản – Chữ hoa").selectOption("normal");
    await page.getByLabel("Tên loại văn bản – Đậm").uncheck();

    const lastRole = page.getByRole("table", { name: "Kiểu chữ đã đọc" }).getByRole("row").last();
    await lastRole.getByRole("spinbutton").first().fill("12.5");
    await expect(lastRole).toContainText("Đã sửa");
    const lastRoleKey = (await lastRole.locator(".preset-muted").first().innerText()).trim();

    const save = button(page, "Lưu preset vào thư viện");
    await save.click();
    await expect(
      page.getByRole("alert").filter({ hasText: "core.page.size: Khổ giấy phải là A4" }),
    ).toBeVisible();
    await page.getByLabel("Khổ giấy").selectOption("A4");
    await save.click();
    await expect(page).toHaveURL(/\/app\/presets\/\d+$/);
    const saved = await api<{
      page: { size: string; orientation: string };
      font: { family: string };
      styles: { role: string; properties: Record<string, unknown> }[];
    }>(AUTHOR, `/presets/${page.url().split("/").pop()}`);
    expect(saved.page).toMatchObject({ size: "A4", orientation: "landscape" });
    expect(saved.font.family).toBe("Arial");
    const title = saved.styles.find((item) => item.role === "ten_loai")!.properties;
    expect(title.case).toBe("normal");
    expect(title.bold).toBe(false);
    expect(saved.styles.find((item) => item.role === lastRoleKey)!.properties.size).toBe(12.5);
    await page.context().close();
  });

  test("UC-A01 bước 5: dựng thử lỗi thì báo lỗi, các giá trị đang sửa vẫn còn", async ({
    browser,
  }) => {
    const page = await openAs(browser, AUTHOR, "/app/presets/import");
    const restore = await failing(page, /\/api\/presets\/draft-preview$/, "Không dựng được mẫu", {
      method: "POST",
    });
    const file = "quyet-dinh-nd30-co-nho.docx";
    await page.getByLabel("File DOCX mẫu").setInputFiles({
      name: file,
      mimeType: DOCX_MIME,
      buffer: readFileSync(new URL(file, SAMPLES)),
    });
    await button(page, "Đọc định dạng").click();
    await expect(page.getByRole("alert")).toHaveText("Không dựng được mẫu");
    await page.getByLabel("Lề trên").fill("23");
    await restore();
    await page.getByLabel("Loại văn bản dựng thử").selectOption({ label: "Tờ trình" });
    await expect(page.getByRole("img", { name: "Bản xem trước mẫu to_trinh" })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByLabel("Lề trên")).toHaveValue("23");
    await page.context().close();
  });

  test("UC-A01 thư viện preset: lỗi tải, chưa có preset và địa chỉ sai đều có hướng đi tiếp", async ({
    browser,
  }) => {
    const page = await openAs(browser, AUTHOR, "/app/forms");
    const list = /\/api\/presets$/;
    const restore = await failing(page, list, "Thư viện preset đang bảo trì");
    await page.goto("/app/presets");
    await expect(page.getByRole("alert")).toHaveText("Thư viện preset đang bảo trì");
    await restore();
    await page.route(list, (route) => route.fulfill({ json: [] }));
    await page.reload();
    await expect(page.getByText("Chưa có preset nào khả dụng.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Import preset từ DOCX mẫu" })).toHaveCount(2);
    await page.unroute(list);

    await page.goto("/app/presets/khong-phai-so");
    await expect(page.getByRole("alert")).toHaveText("Preset không hợp lệ.");
    await page.goto("/app/presets/999999");
    await expect(page.getByRole("alert")).not.toBeEmpty();
    await page.getByRole("link", { name: "← Về thư viện preset" }).click();
    await expect(page.getByRole("article").filter({ hasText: PRESET })).toBeVisible();
    await page.context().close();
  });
});

test.describe("UC-A02 Tạo và dựng khung Mẫu biểu", () => {
  test("UC-A02 bước 2-3: ký thay, địa danh cố định và không có cơ quan chủ quản", async ({
    browser,
  }) => {
    const page = await openAs(browser, AUTHOR, `/app/forms/new?preset=${await presetId()}`);
    await page.getByLabel("Loại văn bản").selectOption({ label: "Tờ trình" });
    await page.getByLabel("Tên Mẫu biểu").fill("A02 Ký thay");
    await page.getByRole("textbox", { name: "Cơ quan ban hành" }).fill("HỘI KIỂM THỬ");
    await page.getByRole("textbox", { name: "Chức vụ người ký" }).fill("CHỦ TỊCH");
    await page.getByRole("textbox", { name: "Cơ quan chủ quản" }).fill("CƠ QUAN SẼ BỎ");
    await page.getByLabel("Không có cơ quan chủ quản").check();

    const unit = page.getByLabel("Đơn vị hoặc cấp trên");
    await expect(unit).toBeDisabled();
    await page.getByLabel("Tiền tố quyền hạn").selectOption("TM.");
    await unit.fill("BAN THƯỜNG VỤ");
    await page.getByLabel("Cách ghi địa danh").selectOption({ label: "Cố định" });
    await expect(page.getByLabel("Địa danh cố định")).toHaveValue("Thành phố Hồ Chí Minh");
    await page.getByLabel("Địa danh cố định").fill("Cần Thơ");
    await button(page, "Tạo bản nháp Mẫu biểu").click();

    await expect(page).toHaveURL(/\/app\/forms\/\d+$/);
    await expect(sourcePreview(page)).toContainText("TM. BAN THƯỜNG VỤ");
    await expect(sourcePreview(page)).toContainText("Cần Thơ,");
    await expect(sourcePreview(page)).not.toContainText("CƠ QUAN SẼ BỎ");
    const { org_constants } = await loadTemplate(Number(page.url().split("/").pop()));
    expect(org_constants).toMatchObject({
      signer_authority: "TM. BAN THƯỜNG VỤ",
      place: "Cần Thơ",
      no_parent_agency: "true",
    });
    expect(org_constants).not.toHaveProperty("governing_org");
    await page.context().close();
  });

  test("UC-A02 bước 4: đổi thành phần mở đầu, kiểu trường và quy tắc trong khung", async ({
    browser,
  }) => {
    const { id } = await presetTemplate("A02 Khung nhiều kiểu trường");
    const page = await openAs(browser, AUTHOR, `/app/forms/${id}`);
    await page.getByLabel("Không có cơ quan chủ quản").check();
    await page.getByRole("textbox", { name: "Cơ quan ban hành" }).fill("VIỆN KIỂM THỬ");
    await page.getByLabel("Cách ghi địa danh").selectOption({ label: "Cố định" });
    await page.getByLabel("Địa danh cố định").fill("Huế");
    await page.getByLabel("Tiền tố quyền hạn").selectOption("KT.");
    await page.getByRole("combobox", { name: "Căn cứ", exact: true }).selectOption({ label: "Cố định" });
    await page.getByLabel("Căn cứ cố định").fill("Căn cứ Quy chế kiểm thử;");
    await page.getByLabel("Người điền thêm nơi nhận").uncheck();

    await button(page, "+ Thêm mục").click();
    const section = page.getByRole("article", { name: /^Mục \d+$/ }).last();
    await section.getByLabel(/^Tiêu đề mục/).fill("Kinh phí");
    await section.getByLabel("Nhãn trường").fill("Mức chi");
    await section.getByLabel("Kiểu dữ liệu").selectOption({ label: "Số tiền" });
    await section.getByLabel("Đơn vị tiền").selectOption("USD");
    await section.getByLabel("Bắt buộc").check();
    await section.getByLabel("Tiền tố", { exact: true }).fill("Mức chi: ");
    await section.getByLabel("Giá trị nhỏ nhất").fill("10");
    await section.getByLabel("Giá trị lớn nhất").fill("5000");
    await section.getByLabel("Số chữ số thập phân tối đa").fill("2");
    await section.getByLabel("Hướng dẫn trường").fill("Ghi mức chi bằng USD");

    await button(section, "+ Thêm trường con").click();
    await section.getByLabel("Nhãn trường").last().fill("Hình thức");
    await section.getByLabel("Kiểu dữ liệu").last().selectOption({ label: "Lựa chọn" });
    await section.getByLabel("Các lựa chọn").fill("Tiền mặt\nChuyển khoản");
    await section.getByLabel("Ẩn dòng nếu để trống").last().check();

    await button(section, "+ Thêm đoạn cố định").click();
    await button(section, "Xóa đoạn").click();
    await expect(section.getByLabel("Đoạn cố định")).toHaveCount(0);
    await button(section, "+ Thêm trường con").click();
    await expect(section.getByLabel("Nhãn trường")).toHaveCount(3);
    await button(section, "Xóa trường").last().click();
    await expect(section.getByLabel("Nhãn trường")).toHaveCount(2);

    await button(page, "Áp dụng khung").click();
    await expect(shown(page, "Đã áp dụng khung văn bản.")).toBeVisible();
    await expect(sourcePreview(page)).toContainText("Căn cứ Quy chế kiểm thử;");
    await expect(sourcePreview(page)).toContainText("VIỆN KIỂM THỬ");

    const saved = await loadTemplate(id);
    expect(saved.org_constants).toMatchObject({
      issuing_org: "VIỆN KIỂM THỬ",
      place: "Huế",
      signer_authority: "KT.",
      no_parent_agency: "true",
    });
    expect(saved.preset_composition).toMatchObject({
      can_cu: { mode: "fixed", fixed_lines: ["Căn cứ Quy chế kiểm thử;"] },
      noi_nhan_fillable: false,
    });
    expect(saved.preset_composition.body_sections.at(-1)).toMatchObject({
      title: "Kinh phí",
      items: [
        {
          label: "Mức chi",
          field_type: "money",
          currency: "USD",
          required: true,
          minimum: 10,
          maximum: 5000,
          decimal_places: 2,
        },
        { label: "Hình thức", field_type: "choice", options: ["Tiền mặt", "Chuyển khoản"] },
      ],
    });
    await page.context().close();
  });

  test("UC-A02 bước 4: khung có trường sai thì chỉ rõ trường và chưa lưu", async ({ browser }) => {
    const { id } = await presetTemplate("A02 Khung sai");
    const before = await loadTemplate(id);
    const page = await openAs(browser, AUTHOR, `/app/forms/${id}`);
    await button(page, "+ Thêm mục").click();
    const section = page.getByRole("article", { name: /^Mục \d+$/ }).last();
    const apply = button(page, "Áp dụng khung");
    const name = section.getByLabel("Nhãn trường");

    await name.fill(" ");
    await apply.click();
    await expect(shown(page, "Mỗi trường dữ liệu cần có nhãn trường.")).toBeVisible();
    await name.fill("Số người");
    await section.getByLabel("Độ dài tối thiểu").fill("9");
    await section.getByLabel("Độ dài tối đa").fill("3");
    await apply.click();
    await expect(shown(page, "độ dài tối thiểu không được lớn hơn độ dài tối đa")).toBeVisible();
    await section.getByLabel("Độ dài tối thiểu").fill("");
    await section.getByLabel("Độ dài tối đa").fill("");

    await section.getByLabel("Kiểu dữ liệu").selectOption({ label: "Lựa chọn" });
    await apply.click();
    await expect(shown(page, "“Số người” cần ít nhất 1 phương án")).toBeVisible();
    await section.getByLabel("Kiểu dữ liệu").selectOption("number");
    await section.getByLabel("Giá trị nhỏ nhất").fill("8");
    await section.getByLabel("Giá trị lớn nhất").fill("2");
    await apply.click();
    await expect(shown(page, "giá trị nhỏ nhất không được lớn hơn giá trị lớn nhất")).toBeVisible();
    await section.getByLabel("Kiểu dữ liệu").selectOption({ label: "Ngày" });
    await apply.click();
    await expect(shown(page, "quy tắc số chỉ áp dụng cho kiểu Số hoặc Số tiền")).toBeVisible();

    await page.getByRole("textbox", { name: "Cơ quan ban hành" }).fill("");
    await apply.click();
    await expect(shown(page, "Cần nhập: Cơ quan ban hành.")).toBeVisible();
    expect((await loadTemplate(id)).preset_composition).toEqual(before.preset_composition);
    await page.context().close();
  });

  test("UC-A02 bước 5: máy chủ lỗi khi lưu khung thì ở lại trang, thử lại rồi tải khung DOCX", async ({
    browser,
  }) => {
    const { id } = await presetTemplate("A02 Tải khung");
    const page = await openAs(browser, AUTHOR, `/app/forms/${id}`);
    await page.getByLabel("Họ tên người ký cố định").fill("Lê Kiểm Thử");
    const restore = await failing(page, /\/preset-composition$/, "Chưa lưu được khung", {
      method: "PUT",
    });
    for (const name of ["Tải khung .docx", /^Checklist/, "Chế độ test"]) {
      const action = page.getByRole("button", { name });
      await action.click();
      await expect(shown(page, "Chưa lưu được khung")).toBeVisible();
      await expect(action).toBeEnabled();
    }
    await button(page, "← Lưu và quay lại thư viện").click();
    await expect(button(page, "Áp dụng khung")).toBeEnabled();
    await expect(page).toHaveURL(new RegExp(`/app/forms/${id}$`));
    await expect(page.getByText("Chưa áp dụng khung")).toBeVisible();
    await expect(page.getByLabel("Họ tên người ký cố định")).toHaveValue("Lê Kiểm Thử");
    await restore();

    const download = page.waitForEvent("download");
    await button(page, "Tải khung .docx").click();
    expect(await docxText(await download)).toContain("Lê Kiểm Thử");
    const broken = await failing(page, /\/source-docx$/, "Không còn tệp khung");
    await button(page, "Tải khung .docx").click();
    await expect(shown(page, "Không còn tệp khung")).toBeVisible();
    await broken();
    await page.context().close();
  });

  test("UC-A02 lỗi tải Preset hoặc tạo Mẫu biểu thì báo rõ và giữ thông tin đã nhập", async ({
    browser,
  }) => {
    const page = await openAs(browser, AUTHOR, "/app/forms");
    const list = /\/api\/presets$/;
    const restoreList = await failing(page, list, "Chưa đọc được danh sách preset");
    await page.goto("/app/forms/new");
    await expect(shown(page, "Chưa đọc được danh sách preset")).toBeVisible();
    await restoreList();
    await page.route(list, (route) => route.fulfill({ json: [] }));
    await button(page, "Tạo từ Preset").click();
    await expect(shown(page, "Chưa có FormattingPreset nào khả dụng.")).toBeVisible();
    await page.unroute(list);

    const detail = /\/api\/presets\/\d+$/;
    const restoreDetail = await failing(page, detail, "Chưa đọc được preset");
    await page.goto(`/app/forms/new?preset=${await presetId()}`);
    await expect(shown(page, "Chưa đọc được preset")).toBeVisible();
    await expect(page.getByLabel("Loại văn bản")).toBeDisabled();
    await restoreDetail();

    await page.reload();
    await page.getByLabel("Loại văn bản").selectOption({ label: "Tờ trình" });
    await page.getByLabel("Tên Mẫu biểu").fill("A02 Tạo lỗi");
    await page.getByRole("textbox", { name: "Cơ quan ban hành" }).fill("TRƯỜNG KIỂM THỬ");
    await page.getByRole("textbox", { name: "Chức vụ người ký" }).fill("HIỆU TRƯỞNG");
    const restore = await failing(
      page,
      /\/templates\/from-preset$/,
      [{ msg: "Tên quá dài" }, { msg: "Loại không hợp lệ" }],
      { status: 422, method: "POST" },
    );
    await button(page, "Tạo bản nháp Mẫu biểu").click();
    await expect(shown(page, "Tên quá dài Loại không hợp lệ")).toBeVisible();
    await expect(page.getByLabel("Tên Mẫu biểu")).toHaveValue("A02 Tạo lỗi");
    await restore();
    await button(page, "Tạo bản nháp Mẫu biểu").click();
    await expect(page).toHaveURL(/\/app\/forms\/\d+$/);
    await page.context().close();
  });

  test("UC-A02 thoát khi chưa chọn nguồn hoặc mở Mẫu biểu không tồn tại đều về được thư viện", async ({ browser }) => {
    const page = await openAs(browser, AUTHOR, "/app/forms/new");
    await button(page, "Tạo từ Preset").click();
    await button(page, "tải DOCX làm mẫu").click();
    await expect(page.getByRole("heading", { name: "DOCX nguồn" })).toBeVisible();
    await button(page, "← Lưu và quay lại thư viện").click();
    await expect(page).toHaveURL(/\/app\/forms$/); // nothing was created, so nothing to save
    await page.goto("/app/forms/999999");
    const heading = page.getByRole("heading", { name: "Không tải được mẫu biểu" });
    await expect(heading).toBeVisible();
    await button(page, "Về Thư viện biểu mẫu").click();
    await expect(page).toHaveURL(/\/app\/forms$/);
    await page.goto("/app/forms/999999");
    await expect(heading).toBeVisible();
    await button(page, "← Quay lại thư viện").click();
    await expect(page).toHaveURL(/\/app\/forms$/);
    await page.context().close();
  });

  test("UC-A02 A1: chọn Preset đối chiếu khi tải DOCX, đối chiếu hoặc chuẩn hoá lỗi thì tệp không đổi", async ({
    browser,
  }) => {
    const page = await openAs(browser, AUTHOR, "/app/forms/new");
    const preset = await presetId();
    await page.getByLabel("Preset đối chiếu khi tải DOCX").selectOption(String(preset));
    await page.getByLabel("Chọn tệp DOCX", { exact: true }).setInputFiles({
      name: "A02 Đối chiếu ngay.docx",
      mimeType: DOCX_MIME,
      buffer: fixture("vb-04-to-trinh-kinh-phi.docx"),
    });
    await expect(page).toHaveURL(/\/app\/forms\/\d+$/);
    const id = Number(page.url().split("/").pop());
    await page.getByRole("tab", { name: /Đối chiếu thể thức/ }).click();
    const panel = page.getByRole("tabpanel", { name: "Đối chiếu thể thức" });
    await expect(panel.getByLabel("Preset đối chiếu")).toHaveValue(String(preset));
    const deviations = await panel.getByRole("listitem").count();
    expect(deviations).toBeGreaterThan(0);

    await failing(page, /\/normalize-page-font$/, "Chưa chuẩn hoá được", { method: "POST" });
    await button(page, "Chuẩn hóa khổ giấy và phông mặc định").click();
    await expect(shown(page, "Chưa chuẩn hoá được")).toBeVisible();
    await failing(page, /\/compliance-preset$/, "Chưa đổi được preset", { method: "PUT" });
    await panel.getByLabel("Preset đối chiếu").selectOption({ label: "Không đối chiếu" });
    await expect(shown(page, "Chưa đổi được preset")).toBeVisible();
    await expect(panel.getByRole("listitem")).toHaveCount(deviations);
    expect((await loadTemplate(id)).preset_id).toBe(preset);
    await page.getByRole("tab", { name: "Duyệt các field" }).click();
    await expect(fieldList(page)).toBeVisible();
    await page.context().close();
  });
});

test.describe("UC-A03 Vị trí và quy tắc của trường", () => {
  test("UC-A03 bước 4: thêm vị trí thứ hai cho một trường rồi gỡ ra", async ({ browser }) => {
    const template = await approvedTemplate(AUTHOR, "vb-02-cong-van-thue.docx", "A03 Vị trí.docx");
    const block = template.review.blocks.find((item) => item.text.startsWith("Mã số thuế:"))!;
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}`);
    await fieldList(page).getByRole("button", { name: "Tên doanh nghiệp" }).click();
    await page.getByText("Đánh dấu vị trí thủ công").click();
    await page.getByLabel("Đoạn văn trong DOCX nguồn").selectOption(block.id);
    const source = page.getByLabel(/^Bôi chọn phần cần thay thế/);
    await source.evaluate((element) => (element as HTMLTextAreaElement).setSelectionRange(0, 2));
    await source.press("Shift");
    await expect(page.getByText("Sẽ thay thế: “Mã”")).toBeVisible();
    await page.getByRole("button", { name: /^Thêm vị trí vào/ }).click();
    await expect(shown(page, "Đã thêm vị trí và cập nhật bản xem trước.")).toBeVisible();

    const occurrences = async () => {
      const saved = await loadTemplate(template.id);
      const field = saved.review.candidates.find((item) => item.label === "Tên doanh nghiệp")!;
      return (field as unknown as { occurrences: { block_id: string }[] }).occurrences;
    };
    const added = await occurrences();
    expect(added.at(-1)).toMatchObject({ block_id: block.id, start: 0, end: 2 });

    await page.getByText("Nâng cao").click();
    await button(page, "Bỏ vị trí").last().click();
    await expect(shown(page, "Đã gỡ vị trí và cập nhật bản xem trước.")).toBeVisible();
    expect(await occurrences()).toHaveLength(added.length - 1);
    await page.context().close();
  });

  test("UC-A03 luồng chính: giới hạn số tiền, đổi đơn vị; cấu hình đã đổi ở nơi khác thì không ghi đè", async ({
    browser,
  }) => {
    const template = await approvedTemplate(AUTHOR, "phieu-cau-lac-bo.docx", "A03 Số tiền.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}`);
    await fieldList(page).getByRole("button", { name: "Số tiền đóng quỹ" }).click();
    await page.getByLabel("Giá trị nhỏ nhất").fill("50000");
    await page.getByLabel("Đơn vị tiền").selectOption("USD");
    await button(page, "Đưa về chờ duyệt").click();
    await expect(page.getByText("1 Field chờ duyệt")).toBeVisible();
    await button(page, "Duyệt Field").click();
    await button(page, "Lưu cấu hình").click();
    await expect(shown(page, "Đã lưu cấu hình trường.")).toBeVisible();
    const saved = await loadTemplate(template.id);
    const money = saved.review.candidates.find((item) => item.label === "Số tiền đóng quỹ")!;
    expect(money).toMatchObject({ status: "accepted", rules: { minimum: 50000, currency: "USD" } });

    // Another tab saves first: this page still holds the older revision.
    await api(AUTHOR, `/templates/${template.id}/field-review`, "PUT", {
      revision: saved.review.revision,
      candidates: saved.review.candidates,
    });
    await page.getByLabel("Giá trị nhỏ nhất").fill("1");
    for (const action of ["Lưu cấu hình", "Checklist kiểm tra", "Chế độ test"]) {
      await button(page, action).click();
      await expect(shown(page, "Dữ liệu đã được thay đổi ở nơi khác.")).toBeVisible();
      await expect(button(page, action)).toBeEnabled();
    }
    await button(page, "← Lưu và quay lại thư viện").click();
    await expect(page.getByLabel("Giá trị nhỏ nhất")).toHaveValue("1");
    await expect(page).toHaveURL(new RegExp(`/app/forms/${template.id}$`));
    await button(page, "Quay lại danh sách Field").click();
    await expect(fieldList(page)).toBeVisible();
    const kept = await loadTemplate(template.id);
    expect(
      kept.review.candidates.find((item) => item.label === "Số tiền đóng quỹ")!.rules.minimum,
    ).toBe(50000);
    await page.context().close();
  });
});

test.describe("UC-A04 Checklist khi có lỗi", () => {
  test("UC-A04 A2: giới hạn số sai, máy chủ từ chối, rời trang khi chưa lưu", async ({ browser }) => {
    const template = await approvedTemplate(AUTHOR, "phieu-cau-lac-bo.docx", "A04 Lỗi lưu.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}/checklist`);
    const card = page.locator(`[data-checklist-field="${keyOf(template, "Số tiền đóng quỹ")}"]`);
    await button(card, "+ Thêm quy tắc").click();
    await button(card, "+ Thêm quy tắc").click();
    const minimum = card.getByRole("spinbutton").first();
    await minimum.fill("500");
    await card.getByRole("spinbutton").last().fill("20");
    await expect(card.getByRole("alert")).toContainText("không được lớn hơn giá trị lớn nhất");
    await card.getByRole("spinbutton").last().fill("900");
    const kinds = card.getByLabel("Loại quy tắc cho Số tiền đóng quỹ");
    await kinds.last().selectOption("minimum");
    await expect(card.getByRole("alert")).toContainText("bị trùng lặp");
    await expect(button(page, "Duyệt & lưu Checklist")).toBeDisabled();
    await kinds.last().selectOption("maximum");
    await card.getByRole("spinbutton").last().fill("900");
    await button(card, "+ Thêm tiêu chí").click();
    await expect(card.getByRole("alert")).toContainText("Tiêu chí ngữ nghĩa không được để trống.");
    await card.getByLabel(/^Tiêu chí ngữ nghĩa 1/).fill("Nêu rõ kỳ đóng quỹ");
    await expect(card.getByRole("alert")).toHaveCount(0);

    const restore = await failing(page, /\/checklist$/, "Quy tắc không hợp lệ", {
      status: 422,
      method: "PUT",
    });
    await button(page, "Duyệt & lưu Checklist").click();
    await expect(page.locator(".doc-message[role=alert]")).toHaveText("Quy tắc không hợp lệ");
    await failing(page, /\/checklist\/propose$/, "Chưa phân tách được", { method: "POST" });
    await button(page, "Phân tách từ hướng dẫn").click();
    await expect(shown(page, "Chưa phân tách được")).toBeVisible();
    await expect(minimum).toHaveValue("500");
    await restore();

    const back = button(page, "← Quay lại cấu hình trường");
    const dialog = page.getByRole("alertdialog");
    await back.click();
    await expect(dialog).toContainText("Checklist có thay đổi chưa lưu");
    await dialog.getByRole("button", { name: "Ở lại" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(minimum).toHaveValue("500");
    await back.click();
    await dialog.getByRole("button", { name: "Rời trang" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(fieldList(page)).toBeVisible();
    await button(page, "Checklist kiểm tra").click();
    await expect(page.getByText("Chưa duyệt checklist")).toBeVisible();
    await expect(card.getByRole("spinbutton")).toHaveCount(0); // nothing had been saved
    await page.context().close();
  });

  test("UC-A04 không tải được Checklist thì báo lỗi, mở lại vẫn thấy", async ({ browser }) => {
    const template = await approvedTemplate(AUTHOR, "phieu-cau-lac-bo.docx", "A04 Tải lỗi.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}`);
    const restore = await failing(page, /\/checklist$/, "Chưa đọc được Checklist");
    await button(page, "Checklist kiểm tra").click();
    await expect(shown(page, "Chưa đọc được Checklist")).toBeVisible();
    await expect(page.locator(".doc-checklist-card")).toHaveCount(0);
    await restore();
    await button(page, "Cấu hình trường").click();
    await button(page, "Checklist kiểm tra").click();
    await expect(page.locator(".doc-checklist-card")).toHaveCount(template.fields.length);
    await page.context().close();
  });
});

test.describe("UC-A05 Điền thử và xuất bản khi có lỗi", () => {
  test("UC-A05 bước 2-5: kiểm tra, tải thử hoặc xuất bản lỗi thì mẫu vẫn là bản đang cấu hình", async ({
    browser,
  }) => {
    const template = await approvedTemplate(AUTHOR, "vb-02-cong-van-thue.docx", "A05 Lỗi.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}`);
    const drawer = page.getByRole("dialog", { name: "Chế độ test" });
    await button(page, "Chế độ test").click();
    await drawer.getByRole("textbox", { name: "Tên doanh nghiệp" }).fill("Công ty Điền Thử");
    await failing(page, /\/test-check$/, "Chưa kiểm tra được", { method: "POST" });
    await button(drawer, "Kiểm tra nội dung").click();
    await expect(shown(page, "Chưa kiểm tra được")).toBeVisible();
    await failing(page, /\/test-fill$/, "Chưa dựng được bản thử", { method: "POST" });
    await button(drawer, "Tải DOCX test-fill").click();
    await expect(shown(page, "Chưa dựng được bản thử")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await button(page, "Chế độ test").click();
    await expect(drawer.getByRole("textbox", { name: "Tên doanh nghiệp" })).toHaveValue(
      "Công ty Điền Thử",
    );
    await page.locator(".doc-test-backdrop").click({ position: { x: 5, y: 5 } });
    await expect(drawer).toHaveCount(0);

    const restore = await failing(page, /\/publish$/, "Chưa xuất bản được", { method: "POST" });
    await button(page, "Xuất bản Mẫu biểu").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Vẫn xuất bản" }).click();
    await expect(shown(page, "Chưa xuất bản được")).toBeVisible();
    expect((await loadTemplate(template.id)).status).toBe("draft");
    await restore();
    await button(page, "Xuất bản Mẫu biểu").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Vẫn xuất bản" }).click();
    await expect(page.getByLabel("Tên Bản nháp")).toBeVisible();
    expect((await loadTemplate(template.id)).status).toBe("published");
    await page.context().close();
  });
});

test.describe("UC-A05 Xuất bản khi còn thay đổi chưa lưu", () => {
  test("UC-A05 bước 4-5: xuất bản thì lưu cấu hình trường và khung đang sửa trước", async ({
    browser,
  }) => {
    const uploaded = await approvedTemplate(AUTHOR, "vb-02-cong-van-thue.docx", "A05 Chưa lưu.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${uploaded.id}`);
    await fieldList(page).getByRole("button", { name: "Tên doanh nghiệp" }).click();
    await page.getByLabel("Bắt buộc").check();
    await expect(page.getByText("Chưa lưu cấu hình")).toBeVisible();
    await button(page, "Xuất bản Mẫu biểu").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Vẫn xuất bản" }).click();
    await expect(page.getByLabel("Tên Bản nháp")).toBeVisible();
    const published = await loadTemplate(uploaded.id);
    expect(published.status).toBe("published");
    expect(
      published.review.candidates.find((item) => item.label === "Tên doanh nghiệp")!.rules.required,
    ).toBe(true);

    const { id } = await presetTemplate("A05 Khung chưa áp dụng");
    await page.goto(`/app/forms/${id}`);
    await page.getByLabel("Họ tên người ký cố định").fill("Trần Kiểm Thử");
    await expect(page.getByText("Chưa áp dụng khung")).toBeVisible();
    await button(page, "Xuất bản Mẫu biểu").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Vẫn xuất bản" }).click();
    await expect(page.getByLabel("Tên Bản nháp")).toBeVisible();
    const frame = await loadTemplate(id);
    expect(frame.status).toBe("published");
    expect(JSON.stringify(frame.preset_composition)).toContain("Trần Kiểm Thử");
    await page.context().close();
  });
});

async function openLetter(browser: Browser, title: string, summary: string) {
  const template = await publishedToTrinh(AUTHOR, title);
  const draft = await draftFrom(AUTHOR, template, title, { trich_yeu: summary });
  const page = await openAs(browser, AUTHOR, `/app/drafts/${draft.id}`);
  await expect(page.getByText("Đã tự động lưu")).toBeVisible();
  return { page, draft, template, input: page.getByRole("textbox", { name: /^Trích yếu/ }) };
}

test.describe("UC-A06 Điền biểu mẫu khi có lỗi", () => {
  test("UC-A06 địa chỉ Bản nháp sai hoặc không tồn tại thì báo rõ", async ({ browser }) => {
    const page = await openAs(browser, AUTHOR, "/app/drafts/khong-phai-so");
    await expect(page.getByText("Mã Bản nháp không hợp lệ.")).toBeVisible();
    await page.goto("/app/drafts/999999");
    await expect(page.getByRole("heading", { name: "Không thể mở Bản nháp" })).toBeVisible();
    await expect(page.getByText("Không tìm thấy bản nháp.")).toBeVisible();
    await page.context().close();
  });

  test("UC-A06 mở từ liên kết tới một trường thì con trỏ nằm sẵn ở trường đó", async ({
    browser,
  }) => {
    const template = await publishedTemplate(AUTHOR, "A06 Liên kết trường.docx");
    const draft = await draftFrom(AUTHOR, template, "A06 Liên kết trường");
    const key = keyOf(template, "Họ tên Giám đốc");
    const page = await openAs(browser, AUTHOR, `/app/drafts/${draft.id}?field=${key}`);
    await expect(page.getByRole("textbox", { name: /^Họ tên Giám đốc/ })).toBeFocused();
    await page.context().close();
  });

  test("UC-A06 A3: mất mạng khi gõ thì giữ nội dung, có mạng lại là tự lưu", async ({ browser }) => {
    const { page, draft, input } = await openLetter(browser, "A06 Mất mạng", "Bản đầu");
    await page.context().setOffline(true);
    await input.fill("Gõ lúc mất mạng");
    await expect(page.getByText(/^Không thể kết nối tới máy chủ/).first()).toBeVisible();
    await expect(page.getByText("Lưu thất bại — chỉnh sửa cục bộ vẫn còn")).toBeVisible();
    await page.context().setOffline(false);
    await expect(page.getByText("Đã tự động lưu")).toBeVisible();
    expect((await storedDraft(draft.id)).field_values.trich_yeu).toBe("Gõ lúc mất mạng");
    await page.context().close();
  });

  test("UC-A06 bước 3: gõ tiếp khi đang lưu thì phần gõ sau cũng được lưu", async ({ browser }) => {
    const { page, draft, input } = await openLetter(browser, "A06 Gõ tiếp", "Bản đầu");
    const path = new RegExp(`/api/drafts/${draft.id}$`);
    await page.route(path, async (route) => {
      if (route.request().method() === "PUT") await new Promise((done) => setTimeout(done, 1500));
      await route.fallback();
    });
    await input.fill("Phần gõ trước");
    await expect(page.getByText("Đang tự động lưu…")).toBeVisible();
    await input.fill("Phần gõ trước và phần gõ sau");
    await expect
      .poll(async () => (await storedDraft(draft.id)).field_values.trich_yeu, { timeout: 15_000 })
      .toBe("Phần gõ trước và phần gõ sau");
    await expect(page.getByText("Đã tự động lưu")).toBeVisible();
    await expect(input).toHaveValue("Phần gõ trước và phần gõ sau");
    await page.context().close();
  });

  test("UC-A06 A3: đóng tab khi chưa lưu được thì trình duyệt hỏi lại", async ({ browser }) => {
    const { page, draft, input } = await openLetter(browser, "A06 Đóng tab", "Bản đầu");
    await failing(page, new RegExp(`/api/drafts/${draft.id}$`), "Dịch vụ tạm dừng", {
      status: 503,
      method: "PUT",
    });
    await input.click();
    await input.fill("Chưa lưu được");
    await expect(page.getByText("Lưu thất bại — chỉnh sửa cục bộ vẫn còn")).toBeVisible();
    const asked = page.waitForEvent("dialog");
    await page.close({ runBeforeUnload: true });
    const dialog = await asked;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
    await expect(input).toHaveValue("Chưa lưu được");
    await page.context().close();
  });

  test("UC-A06 bước 5: không tải được tệp PDF xem trước thì thử lại được", async ({ browser }) => {
    const page = await openAs(browser, AUTHOR, "/app/forms");
    const content = /\/api\/.*\/content(\?|$)/;
    const template = await publishedToTrinh(AUTHOR, "A06 Tệp xem trước");
    const draft = await draftFrom(AUTHOR, template, "A06 Tệp xem trước", { trich_yeu: "Nội dung" });
    const restore = await failing(page, content, "Rendered artifact not found", { status: 404 });
    await page.goto(`/app/drafts/${draft.id}`);
    await expect(
      page.getByText("Không tải được bản xem trước PDF: Không tìm thấy tệp kết xuất."),
    ).toBeVisible({ timeout: 30_000 });
    await restore();
    await button(page, "Thử tạo lại preview").click();
    await expect(page.getByTitle(/^PDF preview /)).toBeVisible({ timeout: 30_000 });
    await page.context().close();
  });
});

test.describe("UC-A07/UC-A08 Kiểm tra AI và gợi ý khi có lỗi", () => {
  test("UC-A07 kiểm tra AI lỗi hoặc bản nháp vừa đổi thì báo để chạy lại", async ({ browser }) => {
    const { page, draft, input } = await openLetter(browser, "A07 Lỗi AI", "Kinh phí hội thao");
    const path = /\/semantic-check$/;
    const restore = await failing(page, path, "Dịch vụ AI đang bận", { method: "POST" });
    await button(page, "Kiểm tra ngữ nghĩa (AI)").click();
    await expect(page.getByText("Lỗi AI: Dịch vụ AI đang bận")).toBeVisible();
    await restore();

    await page.route(path, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), is_stale: true } });
    });
    await button(page, "Kiểm tra ngữ nghĩa (AI)").click();
    await expect(shown(page, "Bản nháp vừa thay đổi trong khi kiểm tra AI.")).toBeVisible();
    await expect(page.getByText("AI: cần kiểm tra lại")).toBeVisible();
    await expect(button(page, "Gợi ý sửa lỗi")).toBeDisabled();
    await expect(input).toHaveValue("Kinh phí hội thao");
    expect((await storedDraft(draft.id)).field_values.trich_yeu).toBe("Kinh phí hội thao");
    await page.context().close();
  });

  test("UC-A08 soát lỗi hỏng, bản nháp vừa đổi hoặc không có lỗi nào", async ({ browser }) => {
    const { page } = await openLetter(browser, "A08 Không có lỗi", "Về việc tổ chức hội thao");
    await button(page, "Kiểm tra ngữ nghĩa (AI)").click();
    const ask = button(page, "Gợi ý sửa lỗi");
    await expect(ask).toBeEnabled();
    const path = /\/correction-suggestions$/;
    const restore = await failing(page, path, "Dịch vụ soát lỗi đang bận", { method: "POST" });
    await ask.click();
    await expect(page.getByText("Lỗi soát lỗi: Dịch vụ soát lỗi đang bận")).toBeVisible();
    await restore();

    const answer = (is_stale: boolean) =>
      page.route(path, async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), suggestions: [], llm_status: "ok", is_stale },
        });
      });
    await answer(true);
    await ask.click();
    await expect(shown(page, "Bản nháp vừa thay đổi trong khi soát lỗi.")).toBeVisible();
    await page.unroute(path);
    await answer(false);
    await ask.click();
    await expect(shown(page, "Không phát hiện lỗi nhỏ cần đề xuất sửa.")).toBeVisible();
    const pill = button(page, "Gợi ý sửa: 0 còn chờ");
    const panel = page.locator(".doc-suggestions-panel");
    await expect(panel).toBeVisible();
    await pill.click();
    await expect(panel).toHaveCount(0);
    await pill.click();
    await expect(panel).toBeVisible();
    await page.context().close();
  });

  test("UC-A08 gợi ý không còn khớp nội dung thì bị bỏ qua, không sửa nhầm chữ", async ({
    browser,
  }) => {
    const text = "Kính gữi  đề xuất hội thao";
    const { page, draft, input } = await openLetter(browser, "A08 Lệch vị trí", text);
    await button(page, "Kiểm tra ngữ nghĩa (AI)").click();
    await page.route(/\/correction-suggestions$/, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { suggestions: { original_text: string }[] };
      const suggestions = body.suggestions.map((item) => ({ ...item, original_text: "chữ khác" }));
      await route.fulfill({ response, json: { ...body, suggestions } });
    });
    const cards = page.locator('[data-field-key="trich_yeu"] .doc-suggestion-card');
    await button(page, "Gợi ý sửa lỗi").click();
    await expect(cards.first()).toBeVisible();
    const offered = await cards.count();
    await button(cards.first(), "✓ Nhận").click();
    await expect(page.getByText("· Đã cũ do chỉnh sửa: 1")).toBeVisible();
    await page.getByRole("button", { name: /Nhận tất cả gợi ý an toàn/ }).click();
    await expect(page.getByText(`· Đã cũ do chỉnh sửa: ${offered}`)).toBeVisible();
    await expect(input).toHaveValue(text);
    expect((await storedDraft(draft.id)).version).toBe(draft.version);
    await page.context().close();
  });

  test("UC-A08 bước 4: huỷ xác nhận gợi ý nhạy cảm thì ngày tháng không đổi", async ({ browser }) => {
    const text = "Họp ngày 5 tháng 2 năm 2026";
    const { page, input } = await openLetter(browser, "A08 Huỷ xác nhận", text);
    await button(page, "Kiểm tra ngữ nghĩa (AI)").click();
    await button(page, "Gợi ý sửa lỗi").click();
    const card = page.locator('[data-field-key="trich_yeu"] .doc-suggestion-card.is-sensitive');
    await button(card, "✓ Nhận").click();
    await expect(button(card, "Xác nhận áp dụng")).toBeVisible();
    await button(card, "Hủy").click();
    await expect(button(card, "✓ Nhận")).toBeVisible();
    await expect(input).toHaveValue(text);
    await page.context().close();
  });

  test("UC-A08 sửa lỗi trong danh sách gạch đầu dòng vẫn giữ danh sách và chữ đậm", async ({
    browser,
  }) => {
    const template = await publishedToTrinh(AUTHOR, "A08 Danh sách");
    const long = template.fields.find((field) => field.field_type === "long_text")!;
    const item = (...content: unknown[]) => ({
      type: "listItem",
      content: [{ type: "paragraph", content }],
    });
    const rich = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Danh sách gửi" }] },
        {
          type: "bulletList",
          content: [
            item({ type: "text", text: "Kính gữi ", marks: [{ type: "bold" }] }, { type: "text", text: "Ban Giám hiệu" }),
            item({ type: "text", text: "Phòng Đào tạo" }),
          ],
        },
      ],
    };
    const created = await draftFrom(AUTHOR, template, "A08 Danh sách", { trich_yeu: "Hội thao" });
    await saveDraft(AUTHOR, created, { [long.field_key]: JSON.stringify(rich) });
    const page = await openAs(browser, AUTHOR, `/app/drafts/${created.id}`);
    await button(page, "Kiểm tra ngữ nghĩa (AI)").click();
    await button(page, "Gợi ý sửa lỗi").click();
    const card = page
      .locator(`[data-field-key="${long.field_key}"] .doc-suggestion-card`)
      .filter({ has: page.locator("del", { hasText: "gữi" }) });
    await button(card, "✓ Nhận").click();
    await expect
      .poll(async () => (await storedDraft(created.id)).field_values[long.field_key])
      .toContain("Kính gửi");
    const saved = JSON.parse((await storedDraft(created.id)).field_values[long.field_key]!);
    expect(saved.content[1].type).toBe("bulletList");
    expect(saved.content[1].content).toHaveLength(2);
    expect(saved.content[1].content[0].content[0].content[0]).toMatchObject({
      marks: [{ type: "bold" }],
    });
    await page.context().close();
  });
});

test.describe("UC-C01/UC-C03 Thư viện cá nhân", () => {
  /** Personal Drafts "`prefix` 1".."`prefix` n", created in that order. */
  async function personalDrafts(prefix: string, count: number): Promise<Draft[]> {
    const drafts: Draft[] = [];
    for (let index = 1; index <= count; index += 1) {
      const template = await approvedTemplate(
        LIBRARY_USER,
        "bm-02-phieu-dang-ky.docx",
        `${prefix} ${index}.docx`,
        {},
        true,
      );
      const { draft } = await api<{ draft: Draft }>(
        LIBRARY_USER,
        `/templates/${template.id}/one-off-draft`,
        "POST",
        { title: `${prefix} ${index}` },
      );
      drafts.push(draft);
    }
    return drafts;
  }
  const strip = (page: Page) => page.getByRole("list", { name: "Bản nháp cá nhân" });
  const titles = (page: Page) => strip(page).getByRole("article").locator(".lib-entry-title");
  const search = (page: Page) => page.getByLabel("Tìm kiếm mẫu biểu hoặc bản nháp");

  test("UC-C03 bước 2: sắp xếp, cuộn ngang và xem dạng lưới", async ({ browser }) => {
    await personalDrafts("C03 Sắp xếp", 8);
    const page = await openAs(browser, LIBRARY_USER, "/app/forms");
    await search(page).fill("c03 sắp xếp");
    await expect(titles(page)).toHaveCount(8);
    const ascending = Array.from({ length: 8 }, (_, index) => `C03 Sắp xếp ${index + 1}`);
    const sort = page.getByRole("group", { name: "Sắp xếp bản nháp cá nhân" });

    await button(sort, "Tên").click();
    await expect(titles(page)).toHaveText(ascending);
    await button(sort, "Tên").click();
    await expect(titles(page)).toHaveText([...ascending].reverse());
    await button(sort, "Ngày tạo").click();
    await expect(titles(page)).toHaveText(ascending);
    await sort.getByRole("button", { name: /^Đổi chiều sắp xếp/ }).click();
    await expect(titles(page)).toHaveText([...ascending].reverse());

    const left = button(page, "Cuộn bản nháp sang trái");
    await expect(left).toBeDisabled();
    await button(page, "Cuộn bản nháp sang phải").click();
    await expect(left).toBeEnabled();
    await left.click();
    await expect(left).toBeDisabled();

    await button(page, "Xem dạng lưới").click();
    await expect(left).toHaveCount(0);
    await expect(titles(page)).toHaveCount(8);
    await strip(page).getByRole("link", { name: "C03 Sắp xếp 3" }).click();
    await expect(page).toHaveURL(/\/app\/drafts\/\d+$/);
    await page.goto("/app/forms");
    await search(page).fill("c03 sắp xếp");
    await expect(titles(page).first()).toHaveText("C03 Sắp xếp 3"); // the last one opened
    await strip(page).getByRole("link", { name: "C03 Sắp xếp 5" }).click();
    await expect(page).toHaveURL(/\/app\/drafts\/\d+$/);
    await page.goto("/app/forms");
    await search(page).fill("c03 sắp xếp");
    await expect(titles(page).first()).toHaveText("C03 Sắp xếp 5");
    await expect(titles(page).nth(1)).toHaveText("C03 Sắp xếp 3");
    await button(page, "Xem dạng lưới").click();
    await button(page, "Thu gọn").click();
    await expect(button(page, "Cuộn bản nháp sang phải")).toBeVisible();
    await page.context().close();
  });

  test("UC-C03 A3: đổi tên hoặc xoá lỗi thì tài liệu và Mẫu biểu còn nguyên", async ({ browser }) => {
    const [draft] = await personalDrafts("C03 Lỗi máy chủ", 1);
    const template = await approvedTemplate(
      LIBRARY_USER,
      "bm-02-phieu-dang-ky.docx",
      "C03 Mẫu gặp lỗi.docx",
    );
    const page = await openAs(browser, LIBRARY_USER, "/app/forms");
    const options = button(page, "Tùy chọn C03 Lỗi máy chủ 1");
    const menu = page.getByRole("menu");
    await options.click();
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await options.click();
    await search(page).click();
    await expect(menu).toHaveCount(0);

    const paths = [
      [/\/api\/drafts\/\d+$/, "C03 Lỗi máy chủ 1", "bản nháp"],
      [/\/api\/templates\/\d+$/, "C03 Mẫu gặp lỗi.docx", "mẫu biểu"],
    ] as const;
    const deleteDialog = page.getByRole("alertdialog");
    await page
      .getByRole("group", { name: "Lọc trạng thái mẫu biểu" })
      .getByRole("button", { name: /^Tất cả/ })
      .click();
    for (const [path, name, kind] of paths) {
      await failing(page, path, "Máy chủ đang lỗi", { method: "PATCH" });
      await failing(page, path, "Máy chủ đang lỗi", { method: "DELETE" });
      await button(page, `Tùy chọn ${name}`).click();
      await page.getByRole("menuitem", { name: "Đổi tên" }).click();
      const form = page.getByRole("form", { name: new RegExp(`^Đổi tên ${kind}`) });
      await form.getByLabel("Tên mới").fill("Tên không lưu được");
      await button(form, "Lưu").click();
      await expect(shown(page, `Không thể đổi tên ${kind}.`)).toBeVisible();
      await expect(form.getByLabel("Tên mới")).toHaveValue("Tên không lưu được");
      await button(form, "Hủy").click();
      await button(page, `Tùy chọn ${name}`).click();
      await page.getByRole("menuitem", { name: "Xóa" }).click();
      await deleteDialog.getByRole("button", { name: "Xóa" }).click();
      await expect(shown(page, `Không thể xóa ${kind}.`)).toBeVisible();
      await expect(page.getByRole("article").filter({ hasText: name })).toBeVisible();
    }
    expect((await send(LIBRARY_USER, `/drafts/${draft!.id}`)).status).toBe(200);
    expect((await send(LIBRARY_USER, `/templates/${template.id}`)).status).toBe(200);
    await page.context().close();
  });

  test("UC-C03 đang đổi tên mà xoá chính mục đó thì ô đổi tên đóng lại", async ({ browser }) => {
    const [draft] = await personalDrafts("C03 Vừa đổi vừa xoá", 1);
    const template = await approvedTemplate(
      LIBRARY_USER,
      "bm-02-phieu-dang-ky.docx",
      "C03 Mẫu vừa đổi vừa xoá.docx",
    );
    const page = await openAs(browser, LIBRARY_USER, "/app/forms");
    const deleteDialog = page.getByRole("alertdialog");
    await page
      .getByRole("group", { name: "Lọc trạng thái mẫu biểu" })
      .getByRole("button", { name: /^Tất cả/ })
      .click();
    for (const name of ["C03 Vừa đổi vừa xoá 1", "C03 Mẫu vừa đổi vừa xoá.docx"]) {
      await button(page, `Tùy chọn ${name}`).click();
      await page.getByRole("menuitem", { name: "Đổi tên" }).click();
      const form = page.getByRole("form", { name: /^Đổi tên/ });
      await expect(form.getByLabel("Tên mới")).toHaveValue(name);
      await button(page, `Tùy chọn ${name}`).click();
      await page.getByRole("menuitem", { name: "Xóa" }).click();
      await deleteDialog.getByRole("button", { name: "Xóa" }).click();
      await expect(form).toHaveCount(0);
      await expect(page.getByRole("article").filter({ hasText: name })).toHaveCount(0);
    }
    expect((await send(LIBRARY_USER, `/drafts/${draft!.id}`)).status).toBe(404);
    // Work already started from a deleted Template must go on, so the server only archives it.
    const kept = await api<Template>(LIBRARY_USER, `/templates/${template.id}`);
    expect(kept.status).toBe("archived");
    await page.context().close();
  });

  test("UC-C03 A3: thư viện không tải được thì báo lỗi, tải lại là thấy", async ({ browser }) => {
    await personalDrafts("C03 Tải lại", 1);
    const page = await openAs(browser, LIBRARY_USER, "/app/presets");
    const restore = await failing(page, /\/api\/drafts$/, "Cơ sở dữ liệu đang bận");
    await page.goto("/app/forms");
    await expect(shown(page, "Không thể tải thư viện.")).toBeVisible();
    await expect(titles(page)).toHaveCount(0);
    await restore();
    await page.reload();
    await expect(titles(page).filter({ hasText: "C03 Tải lại 1" })).toBeVisible();
    await page.context().close();
  });

  test("UC-C01 bước 5: tạo bản nháp cá nhân lỗi thì tên và trường đã duyệt vẫn còn", async ({
    browser,
  }) => {
    const { id } = await uploadByApi(
      AUTHOR,
      fixture("bm-02-phieu-dang-ky.docx"),
      "C01 Tạo lỗi.docx",
      true,
    );
    const page = await openAs(browser, AUTHOR, `/app/forms/${id}`);
    const pending = (await loadTemplate(id)).review.candidates.length;
    await fieldList(page).getByRole("button").first().click();
    for (let left = pending; left > 0; left -= 1) {
      await expect(page.getByText(`${left} Field chờ duyệt`)).toBeVisible();
      await button(page, "Duyệt Field").click();
    }
    const title = page.getByLabel("Tên tài liệu cá nhân");
    await title.fill(" ");
    await expect(page.getByText(/^Nhập tên trước khi tạo/)).toBeVisible();
    await title.fill("C01 Đơn của tôi");
    const restore = await failing(page, /\/one-off-draft$/, "Chưa tạo được bản nháp", {
      method: "POST",
    });
    await button(page, "Tạo bản nháp & Điền ngay").click();
    await expect(shown(page, "Chưa tạo được bản nháp")).toBeVisible();
    await expect(title).toHaveValue("C01 Đơn của tôi");
    await expect(page.getByText("Đã duyệt hết Field")).toBeVisible();
    await restore();
    await button(page, "Tạo bản nháp & Điền ngay").click();
    await expect(page).toHaveURL(/\/app\/drafts\/\d+$/);
    await expect(page.getByRole("heading", { name: "C01 Đơn của tôi" })).toBeVisible();
    await page.context().close();
  });
});
