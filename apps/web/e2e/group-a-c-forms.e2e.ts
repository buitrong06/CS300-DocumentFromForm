import { readFileSync } from "node:fs";

import { type Browser, type Download, expect, type Page, test } from "@playwright/test";

import {
  api,
  approvedTemplate,
  ASSIGNEE,
  ASSIGNER,
  button,
  docxHtml,
  docxText,
  draftFrom,
  DOCX_MIME,
  type Draft,
  fixture,
  keyOf,
  openAs,
  PRESET,
  publishedFromPreset,
  publishedTemplate,
  publishedToTrinh,
  saveCompany,
  saveDraft,
  send,
  submittedTask,
  type Template,
  toast,
  uploadByApi,
} from "./support";

/**
 * Template authoring (UC-A02, UC-A03, UC-A05), filling in (UC-A06), export (UC-A09) and personal documents
 * (UC-C01..UC-C03), at least five scenarios per use case. "A1".."A4" in a title is the alternative
 * flow of that use case in docs/requirements/use-case-specification.md. Each test creates its own
 * data, so any one of them can run alone. The DOCX files are listed in e2e/README.md.
 */
const AUTHOR = "ws-admin";
const PERSONAL = "ws-outsider";
const EMPTY_USER = "ws-subtask-user"; // must never own a Template or personal Draft here

/** A personal Draft of the BM-02 form with "Họ tên phụ huynh" (required) already filled in. */
async function personalDraft(
  uid: string,
  title: string,
  parentName: string,
  rules: Record<string, unknown> = {},
): Promise<Draft> {
  const template = await approvedTemplate(
    uid,
    "bm-02-phieu-dang-ky.docx",
    `${title}.docx`,
    { "Họ tên phụ huynh": { required: true, ...rules } },
    true,
  );
  const { draft } = await api<{ draft: Draft }>(
    uid,
    `/templates/${template.id}/one-off-draft`,
    "POST",
    { title },
  );
  if (!parentName) return draft;
  return saveDraft(uid, draft, { [keyOf(template, "Họ tên phụ huynh")]: parentName });
}

function draftTitles(uid: string): Promise<string[]> {
  return api<Draft[]>(uid, "/drafts").then((drafts) => drafts.map((draft) => draft.title));
}

function templateNames(uid: string): Promise<string[]> {
  return api<Template[]>(uid, "/templates").then((items) => items.map((item) => item.name));
}

const fieldList = (page: Page) => page.getByRole("region", { name: "Danh sách Field phát hiện" });
const sourcePreview = (page: Page) => page.getByRole("region", { name: "Bản xem trước DOCX nguồn" });
/** The review page has the same labels and stays up until the Draft page has loaded. */
const draftForm = (page: Page) => page.locator(".doc-draft-form");
const testDrawer = (page: Page) => page.getByRole("dialog", { name: "Chế độ test" });
const libraryEntry = (page: Page, list: "Mẫu biểu" | "Bản nháp cá nhân", title: string) =>
  page.getByRole("list", { name: list }).getByRole("article").filter({ hasText: title });

async function chooseFile(page: Page, input: string, name: string, buffer: Buffer): Promise<void> {
  await page.getByLabel(input, { exact: true }).setInputFiles({ name, mimeType: DOCX_MIME, buffer });
}

/** Approve every pending Field; approving one selects the next. */
async function approveAllFields(page: Page, count: number): Promise<void> {
  await fieldList(page).getByRole("button").first().click();
  for (let left = count; left > 0; left -= 1) {
    await expect(page.getByText(`${left} Field chờ duyệt`)).toBeVisible();
    await button(page, "Duyệt Field").click();
  }
  await expect(page.getByText("Đã duyệt hết Field")).toBeVisible();
}

/** UC-A03 step 4: mark characters `start`..`end` of one source paragraph as a new Field. */
async function addManualField(
  page: Page,
  block: { id: string },
  [start, end]: [number, number],
  label: string,
): Promise<void> {
  await button(page, "+ Thêm Field thủ công").click();
  await page.getByLabel("Đoạn văn trong DOCX nguồn").selectOption(block.id);
  const source = page.getByLabel(/^Bôi chọn phần cần thay thế/);
  await source.evaluate(
    (element, range) => (element as HTMLTextAreaElement).setSelectionRange(range[0]!, range[1]!),
    [start, end],
  );
  await source.press("Shift"); // React reports a scripted selection only after a key or mouse event
  await expect(page.getByText("Sẽ thay thế:")).toBeVisible();
  await page.getByLabel("Tên Field mới").fill(label);
  await button(page, "Tạo Field tại vị trí này").click();
}

test.describe("UC-A02 Tạo Mẫu biểu", () => {
  test("UC-A02 luồng chính: tạo từ Preset, thiếu tên cơ quan thì chưa cho tạo", async ({
    browser,
  }) => {
    const page = await openAs(browser, AUTHOR, "/app/forms/new");
    await button(page, "Tạo từ Preset").click();
    await page.getByLabel(/^FormattingPreset/).selectOption({ label: `${PRESET} · v1` });
    await page.getByLabel("Loại văn bản").selectOption({ label: "Tờ trình" });
    await page.getByLabel("Tên Mẫu biểu").fill("A02 Tờ trình từ Preset");

    await button(page, "Tạo bản nháp Mẫu biểu").click();
    await expect(toast(page)).toHaveText("Cần nhập: Cơ quan ban hành, Chức vụ người ký.");
    expect(await templateNames(AUTHOR)).not.toContain("A02 Tờ trình từ Preset");

    await page.getByRole("textbox", { name: "Cơ quan ban hành" }).fill("TRƯỜNG ĐẠI HỌC KIỂM THỬ");
    await page.getByRole("textbox", { name: "Chức vụ người ký" }).fill("HIỆU TRƯỞNG");
    await button(page, "Tạo bản nháp Mẫu biểu").click();

    await expect(page).toHaveURL(/\/app\/forms\/\d+$/);
    await expect(page.getByRole("heading", { name: "A02 Tờ trình từ Preset" })).toBeVisible();
    await expect(sourcePreview(page)).toContainText("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM");
    await expect(sourcePreview(page)).toContainText("TRƯỜNG ĐẠI HỌC KIỂM THỬ");
    const id = Number(page.url().split("/").pop());
    const created = await api<Template>(AUTHOR, `/templates/${id}`);
    expect(created).toMatchObject({ source_type: "preset", status: "draft" });
    expect(created.preset_id).not.toBeNull();
    await page.context().close();
  });

  test("UC-A02 A1: tải DOCX, giữ nguyên tệp gốc và mở cấu hình trường", async ({ browser }) => {
    const page = await openAs(browser, AUTHOR, "/app/forms/new");
    const original = fixture("nd30-07-to-trinh.docx");
    await chooseFile(page, "Chọn tệp DOCX", "A02 Tờ trình.docx", original);

    await expect(page).toHaveURL(/\/app\/forms\/\d+$/);
    await expect(
      fieldList(page).getByRole("button", { name: "Trích yếu nội dung tờ trình" }),
    ).toBeVisible();
    await expect(page.getByText("23 Field chờ duyệt")).toBeVisible();
    await expect(sourcePreview(page)).toContainText("TỜ TRÌNH");

    const id = page.url().split("/").pop();
    const stored = await send(AUTHOR, `/templates/${id}/source-docx`);
    expect(Buffer.from(await stored.arrayBuffer()).equals(original)).toBe(true);
    await page.context().close();
  });

  test("UC-A02 A3: từ chối tệp .doc và DOCX hỏng, không tạo Mẫu biểu", async ({ browser }) => {
    const before = await templateNames(AUTHOR);
    const page = await openAs(browser, AUTHOR, "/app/forms/new");

    await chooseFile(page, "Chọn tệp DOCX", "VB-03 Thông báo.doc", Buffer.from("\xD0\xCF\x11\xE0", "latin1"));
    await expect(toast(page).filter({ hasText: "Vui lòng tải lên tệp .docx." })).toBeVisible();
    await chooseFile(page, "Chọn tệp DOCX", "hỏng.docx", Buffer.from("PK không phải tệp zip"));
    await expect(
      toast(page).filter({ hasText: "The file is not a readable DOCX document" }),
    ).toBeVisible();

    await expect(page).toHaveURL(/\/app\/forms\/new$/);
    await expect(button(page, "Chọn tệp DOCX")).toBeEnabled();
    expect(await templateNames(AUTHOR)).toEqual(before);
    await page.context().close();
  });

  test("UC-A02 A2: không có Preset phù hợp thì import Preset hoặc tải DOCX", async ({
    browser,
  }) => {
    const page = await openAs(browser, AUTHOR, "/app/forms/new");
    await button(page, "Tạo từ Preset").click();
    await page.getByRole("link", { name: "Import preset từ DOCX mẫu" }).click();
    await expect(page).toHaveURL(/\/app\/presets\/import$/);

    await page.goto("/app/forms/new");
    await button(page, "Tạo từ Preset").click();
    await button(page, "tải DOCX làm mẫu").click();
    await expect(button(page, "Tải DOCX")).toHaveAttribute("aria-pressed", "true");
    await chooseFile(page, "Chọn tệp DOCX", "A02 Thay Preset.docx", fixture("vb-02-cong-van-thue.docx"));
    await expect(page.getByRole("heading", { name: "A02 Thay Preset.docx" })).toBeVisible();
    await page.context().close();
  });

  test("UC-A02 mở lại Mẫu biểu đang cấu hình từ thư viện, thay đổi vẫn còn", async ({
    browser,
  }) => {
    const { id } = await uploadByApi(AUTHOR, fixture("vb-02-cong-van-thue.docx"), "A02 Làm dở.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${id}`);
    await fieldList(page).getByRole("button", { name: "Tên doanh nghiệp" }).click();
    await page.getByLabel("Nhãn Field").fill("Tên công ty đầy đủ");
    await button(page, "← Lưu và quay lại thư viện").click();

    await expect(libraryEntry(page, "Mẫu biểu", "A02 Làm dở.docx")).toHaveCount(0);
    await page.getByRole("button", { name: /^Đang cấu hình/ }).click();
    const entry = libraryEntry(page, "Mẫu biểu", "A02 Làm dở.docx");
    await expect(entry).toContainText("Đang cấu hình");
    await entry.getByRole("link", { name: "A02 Làm dở.docx" }).click();
    await expect(fieldList(page).getByRole("button", { name: "Tên công ty đầy đủ" })).toBeVisible();
    await expect(page.getByText("9 Field chờ duyệt")).toBeVisible();
    await page.context().close();
  });
});

test.describe("UC-A02 Thể thức", () => {
  test("UC-A02 bước 3: chọn phần tuỳ chọn, mục và đoạn cố định của Mẫu biểu từ Preset", async ({
    browser,
  }) => {
    const presets = await api<{ id: number; name: string }[]>(AUTHOR, "/presets");
    const created = await api<Template>(AUTHOR, "/templates/from-preset", "POST", {
      preset_id: presets.find((preset) => preset.name === PRESET)!.id,
      document_type_key: "to_trinh",
      name: "A02 Tờ trình tuỳ chọn",
      org_constants: { issuing_org: "TRƯỜNG KIỂM THỬ", signer_title: "HIỆU TRƯỞNG" },
    });
    const page = await openAs(browser, AUTHOR, `/app/forms/${created.id}`);
    await page.getByLabel("Họ tên người ký cố định").fill("Nguyễn Văn Mẫu");
    await page.getByLabel("Căn cứ", { exact: true }).selectOption({ label: "Cố định" });
    await page.getByLabel("Căn cứ cố định").fill("Căn cứ kế hoạch năm học;");
    await page.getByLabel("Nơi nhận cố định").fill("- Phòng Kế toán;");
    await page.getByRole("button", { name: /Thêm mục/ }).click();
    const sections = page.getByRole("article", { name: /^Mục \d+$/ });
    const last = sections.last();
    await last.getByRole("textbox", { name: /^Tiêu đề mục/ }).fill("Kinh phí thực hiện");
    await last.getByLabel("Nhãn trường").fill("Nguồn kinh phí");
    await last.getByLabel("Kiểu dữ liệu").selectOption({ label: "Lựa chọn" });
    await last.getByLabel("Các lựa chọn").fill("Ngân sách\nTài trợ");
    await button(last, "+ Thêm đoạn cố định").click();
    await last.getByLabel("Đoạn cố định").fill("Thanh toán theo quy định.");
    const download = page.waitForEvent("download");
    await button(page, "Tải khung .docx").click(); // applies the changes first
    const text = await docxText(await download);
    for (const fixed of [
      "Căn cứ kế hoạch năm học",
      "Phòng Kế toán",
      "Kinh phí thực hiện",
      "Thanh toán theo quy định.",
      "Nguyễn Văn Mẫu",
    ])
      expect(text).toContain(fixed);
    const saved = await api<Template>(AUTHOR, `/templates/${created.id}`);
    expect(saved.review.candidates.find((item) => item.label === "Nguồn kinh phí")?.type).toBe(
      "choice",
    );
    await page.context().close();
  });

  test("UC-A02 đối chiếu DOCX với Preset rồi chuẩn hoá khổ giấy và phông", async ({ browser }) => {
    const template = await approvedTemplate(
      AUTHOR,
      "vb-04-to-trinh-kinh-phi.docx",
      "A02 Đối chiếu.docx",
    );
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}`);
    await page.getByRole("tab", { name: /Đối chiếu thể thức/ }).click();
    const panel = page.getByRole("tabpanel", { name: "Đối chiếu thể thức" });
    await expect(panel.getByText("Chưa chọn preset để đối chiếu.")).toBeVisible();
    await panel.getByLabel("Preset đối chiếu").selectOption({ label: `${PRESET} (v1)` });
    await expect(panel.getByRole("listitem").first()).toBeVisible();
    const before = await panel.getByRole("listitem").count();
    await button(page, "Chuẩn hóa khổ giấy và phông mặc định").click();
    await expect(toast(page)).toContainText(/Đã (chuẩn hóa|chỉnh) khổ giấy/);
    expect(await panel.getByRole("listitem").count()).toBeLessThan(before);
    const after = await api<Template>(AUTHOR, `/templates/${template.id}`);
    expect(after.review.candidates).toHaveLength(template.review.candidates.length);
    await panel.getByLabel("Preset đối chiếu").selectOption({ label: "Không đối chiếu" });
    await expect(panel.getByText("Chưa chọn preset để đối chiếu.")).toBeVisible();
    await page.context().close();
  });
});

test.describe("UC-A03 Cấu hình trường", () => {
  test("UC-A03 A1: DOCX không có chỗ trống, người tạo tự đánh dấu trường", async ({ browser }) => {
    const created = await uploadByApi(AUTHOR, fixture("khong-co-truong.docx"), "A03 Trống.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${created.id}`);
    await expect(page.getByText("Không có Field phù hợp bộ lọc.")).toBeVisible();
    await expect(button(page, "Xuất bản Mẫu biểu")).toBeDisabled();

    const block = created.review.blocks.find((item) => item.text.includes("thứ Hai tuần sau"))!;
    const start = block.text.indexOf("thứ Hai tuần sau");
    await addManualField(page, block, [start, start + "thứ Hai tuần sau".length], "Ngày nghỉ");

    await expect(toast(page)).toHaveText('Đã tạo và lưu trường "Ngày nghỉ".');
    await expect(button(page, "Xuất bản Mẫu biểu")).toBeEnabled();
    const saved = await api<Template>(AUTHOR, `/templates/${created.id}`);
    expect(saved.fields.map((field) => field.label)).toEqual(["Ngày nghỉ"]);
    await page.context().close();
  });

  test("UC-A03 luồng chính: đổi kiểu dữ liệu, bắt buộc và hướng dẫn", async ({ browser }) => {
    const { id } = await uploadByApi(AUTHOR, fixture("vb-02-cong-van-thue.docx"), "A03 Kiểu.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${id}`);
    await fieldList(page).getByRole("button", { name: "Chi cục Thuế" }).click();
    await page.getByLabel("Kiểu dữ liệu").selectOption({ label: "Lựa chọn" });
    await expect(page.getByText("Thêm ít nhất một lựa chọn trước khi duyệt.")).toBeVisible();
    await expect(button(page, "Duyệt Field")).toBeDisabled();

    await page.getByLabel("Lựa chọn, mỗi dòng một giá trị").fill("Quận 1\nQuận 5");
    await page.getByLabel("Hướng dẫn").fill("Chọn nơi công ty nộp thuế");
    await page.getByLabel("Bắt buộc").check();
    await button(page, "Duyệt Field").click();
    await button(page, "Lưu cấu hình").click();
    await expect(toast(page)).toHaveText("Đã lưu cấu hình trường.");

    await page.reload();
    await button(page, "Chế độ test").click();
    const field = testDrawer(page).getByRole("combobox", { name: /Chi cục Thuế/ });
    await expect(field.getByRole("option")).toHaveText(["Chọn một giá trị", "Quận 1", "Quận 5"]);
    await expect(testDrawer(page).getByText("Chọn nơi công ty nộp thuế")).toBeVisible();
    await expect(testDrawer(page).getByLabel("Bắt buộc")).toBeVisible();
    await page.context().close();
  });

  test("UC-A03 A2: hai trường chồng lên nhau bị báo lỗi và phải sửa", async ({ browser }) => {
    const template = await approvedTemplate(AUTHOR, "vb-02-cong-van-thue.docx", "A03 Chồng.docx");
    const block = template.review.blocks.find((item) => item.text.startsWith("Mã số thuế:"))!;
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}`);
    await addManualField(page, block, [15, 20], "Trường đè");

    await expect(toast(page)).toHaveText(
      "Bindings of 'Mã số thuế' and 'Trường đè' overlap the same text",
    );
    const unchanged = await api<Template>(AUTHOR, `/templates/${template.id}`);
    expect(unchanged.review.revision).toBe(template.review.revision);

    await page.getByText("Nâng cao").click();
    await button(page, "Xóa Field").click();
    await expect(
      toast(page).filter({ hasText: "Đã xóa trường và cập nhật bản xem trước." }),
    ).toBeVisible();
    await expect(fieldList(page).getByRole("button", { name: "Trường đè" })).toHaveCount(0);
    await expect(fieldList(page).getByRole("button", { name: "Mã số thuế" })).toBeVisible();
    await page.context().close();
  });

  test("UC-A03 A3: khoá một đoạn thành chữ cố định rồi mở khoá lại", async ({ browser }) => {
    const template = await approvedTemplate(AUTHOR, "vb-02-cong-van-thue.docx", "A03 Khoá.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}`);
    const row = fieldList(page).getByRole("button", { name: "Họ tên Giám đốc" });
    const drawerField = testDrawer(page).getByRole("textbox", { name: "Họ tên Giám đốc" });

    await row.click();
    await button(page, "Giữ cố định").click();
    await button(page, "Chế độ test").click();
    await expect(testDrawer(page).getByRole("textbox", { name: "Tên doanh nghiệp" })).toBeVisible();
    await expect(drawerField).toHaveCount(0);
    const download = page.waitForEvent("download");
    await button(page, "Tải DOCX test-fill").click();
    expect(await docxText(await download)).toContain("[Họ tên Giám đốc]");
    await button(page, "Đóng chế độ test").click();

    await button(page, "Duyệt Field").click();
    await button(page, "Chế độ test").click();
    await expect(drawerField).toBeVisible();
    await page.context().close();
  });

  test("UC-A03 A4: gộp ba ô ngày, tháng, năm thành một trường ngày", async ({ browser }) => {
    const created = await uploadByApi(AUTHOR, fixture("nd30-07-to-trinh.docx"), "A03 Gộp.docx");
    const block = created.review.blocks.find((item) => item.text.startsWith("[Địa danh], ngày"))!;
    const gaps = [...block.text.matchAll(/(?<=ngày|tháng|năm)\s+/g)].map(
      (match): [number, number] => [match.index, match.index + match[0].length],
    );
    expect(gaps).toHaveLength(3);
    const page = await openAs(browser, AUTHOR, `/app/forms/${created.id}`);
    for (const [index, label] of ["Ô ngày", "Ô tháng", "Ô năm"].entries()) {
      await addManualField(page, block, gaps[index]!, label);
      await expect(
        toast(page).filter({ hasText: `Đã tạo và lưu trường "${label}".` }),
      ).toBeVisible();
    }

    for (const label of ["Ô tháng", "Ô năm"]) {
      await fieldList(page).getByRole("button", { name: label }).click();
      await page.getByText("Nâng cao").click();
      await page.getByLabel("Gộp Field này vào").selectOption({ label: "Ô ngày" });
      // The list comes back once the merge is saved.
      await expect(fieldList(page).getByRole("button", { name: "Ô ngày" })).toBeVisible();
      await expect(fieldList(page).getByRole("button", { name: label })).toHaveCount(0);
    }
    await fieldList(page).getByRole("button", { name: "Ô ngày" }).click();
    await page.getByLabel("Kiểu dữ liệu").selectOption({ label: "Ngày" });
    await button(page, "Chế độ test").click();
    await testDrawer(page).getByLabel("Ô ngày").fill("2026-03-15");
    const download = page.waitForEvent("download");
    await button(page, "Tải DOCX test-fill").click();

    expect(await docxText(await download)).toMatch(/, ngày 15\/03\/2026\s*$/m);
    const { fields } = await api<Template>(AUTHOR, `/templates/${created.id}`);
    expect(fields.map((field) => field.label)).toEqual(["Ô ngày"]);
    await page.context().close();
  });
});

test.describe("UC-A03 Nhận diện chỗ trống", () => {
  const CLUB = "phieu-cau-lac-bo.docx";

  test("UC-A03 bước 1: nhận ô đánh dấu, ô bảng trống, ngoặc vuông và chú thích Word", async ({
    browser,
  }) => {
    const page = await openAs(browser, AUTHOR, "/app/forms/new");
    await chooseFile(page, "Chọn tệp DOCX", "A03 Phiếu CLB.docx", fixture(CLUB));
    const list = fieldList(page);
    for (const label of [
      "Họ và tên",
      "Giới tính",
      "Tên đơn vị",
      "Số điện thoại",
      "Dòng 2: Hoạt động",
      "Lý do tham gia",
      "Số tiền đóng quỹ",
      "Sở trường",
    ])
      await expect(list.getByRole("button", { name: new RegExp(label) }).first()).toBeVisible();

    const id = Number(page.url().split("/").pop());
    const { review } = await api<Template>(AUTHOR, `/templates/${id}`);
    const byLabel = (label: string) => review.candidates.find((item) => item.label === label)!;
    expect(byLabel("Giới tính").type).toBe("choice");
    expect(byLabel("Ngày sinh").type).toBe("date");
    expect(byLabel("Số tiền đóng quỹ").type).toBe("money");
    expect(JSON.stringify(byLabel("Sở trường"))).toContain("Ghi tối đa 100 ký tự");
    await page.context().close();
  });

  test("UC-A03 bước 2: giá trị điền vào đúng ô đã nhận diện trong văn bản xuất ra", async ({
    browser,
  }) => {
    const template = await approvedTemplate(AUTHOR, CLUB, "A03 Điền đúng ô.docx", {}, true);
    const { draft } = await api<{ draft: Draft }>(
      AUTHOR,
      `/templates/${template.id}/one-off-draft`,
      "POST",
      { title: "A03 Điền đúng ô" },
    );
    await saveDraft(AUTHOR, draft, {
      [keyOf(template, "Họ và tên")]: "Người Đăng Ký Thử",
      [keyOf(template, "Ngày sinh")]: "2005-02-09",
      [keyOf(template, "Giới tính")]: "nữ",
      [keyOf(template, "Số điện thoại")]: "0900000000",
      [keyOf(template, "Dòng 1: Hoạt động")]: "Hiến máu nhân đạo",
      [keyOf(template, "Lý do tham gia")]: "Muốn rèn luyện kỹ năng tổ chức.",
      [keyOf(template, "Số tiền đóng quỹ")]: "150000",
    });
    const page = await openAs(browser, AUTHOR, `/app/drafts/${draft.id}`);
    await button(page, "Xuất văn bản").click();
    const download = page.waitForEvent("download");
    await button(page, "Tải DOCX bản cuối").click();
    const text = await docxText(await download);
    for (const value of [
      "Người Đăng Ký Thử",
      "0900000000",
      "Hiến máu nhân đạo",
      "Muốn rèn luyện kỹ năng tổ chức.",
      "150.000",
    ])
      expect(text).toContain(value);
    expect(text).toMatch(/☒\s*Nữ/);
    expect(text).toMatch(/☐\s*Nam/);
    await page.context().close();
  });
});

test.describe("UC-A05 Điền thử và lưu Mẫu biểu", () => {
  const REQUIRED_TAX_CODE = { "Mã số thuế": { required: true } };

  test("UC-A05 luồng chính: điền thử, sửa lỗi, tải bản thử rồi xuất bản", async ({ browser }) => {
    const { id } = await approvedTemplate(
      AUTHOR,
      "vb-02-cong-van-thue.docx",
      "A05 Đủ bước.docx",
      REQUIRED_TAX_CODE,
    );
    const drafts = await draftTitles(AUTHOR);
    const page = await openAs(browser, AUTHOR, `/app/forms/${id}`);
    await button(page, "Chế độ test").click();
    await button(page, "Kiểm tra nội dung").click();
    await expect(testDrawer(page).getByRole("status")).toContainText("Có 1 lỗi cần xem lại.");

    await testDrawer(page).getByLabel(/^Mã số thuế/).fill("0312345678");
    await testDrawer(page).getByLabel("Tên doanh nghiệp").fill("Công ty Kiểm Thử");
    await button(page, "Kiểm tra nội dung").click();
    await expect(testDrawer(page).getByRole("status")).toContainText("Qua kiểm tra bắt buộc");
    const download = page.waitForEvent("download");
    await button(page, "Tải DOCX test-fill").click();
    const text = await docxText(await download);
    expect(text).toContain("Mã số thuế: 0312345678");
    expect(text).toContain("Tên doanh nghiệp: Công ty Kiểm Thử");

    await button(page, "Đóng chế độ test").click();
    await button(page, "Xuất bản Mẫu biểu").click();
    await expect(button(page, "Tạo Bản nháp")).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect((await api<Template>(AUTHOR, `/templates/${id}`)).status).toBe("published");
    expect(await draftTitles(AUTHOR)).toEqual(drafts); // no test content is stored
    await page.context().close();
  });

  test("UC-A05 A1: bỏ qua điền thử thì có cảnh báo, từ chối thì chưa xuất bản", async ({
    browser,
  }) => {
    const { id } = await approvedTemplate(AUTHOR, "vb-02-cong-van-thue.docx", "A05 Bỏ qua.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${id}`);
    const dialog = page.getByRole("alertdialog");
    await button(page, "Xuất bản Mẫu biểu").click();
    await expect(dialog).toContainText("Bạn chưa chạy kiểm tra nội dung trong chế độ test");
    await dialog.getByRole("button", { name: "Quay lại" }).click();
    await expect(dialog).toHaveCount(0);
    expect((await api<Template>(AUTHOR, `/templates/${id}`)).status).toBe("draft");

    await button(page, "Xuất bản Mẫu biểu").click();
    await dialog.getByRole("button", { name: "Vẫn xuất bản" }).click();
    await expect(toast(page)).toHaveText(
      "Mẫu biểu đã được xuất bản và không thể sửa trực tiếp.",
    );
    await expect(dialog).toHaveCount(0);
    expect((await api<Template>(AUTHOR, `/templates/${id}`)).status).toBe("published");
    await page.context().close();
  });

  test("UC-A05 A2: không có AI, kiểm tra chỉ trả kết quả quy tắc tự động", async ({ browser }) => {
    const presets = await api<{ id: number; name: string }[]>(AUTHOR, "/presets");
    const { id } = await api<Template>(AUTHOR, "/templates/from-preset", "POST", {
      preset_id: presets.find((preset) => preset.name === PRESET)!.id,
      document_type_key: "to_trinh",
      name: "A05 Không có AI",
      org_constants: { issuing_org: "TRƯỜNG KIỂM THỬ", signer_title: "HIỆU TRƯỞNG" },
    });
    const page = await openAs(browser, AUTHOR, `/app/forms/${id}`);
    await button(page, "Chế độ test").click();
    await button(page, "Kiểm tra nội dung").click();

    await expect(testDrawer(page).getByRole("status")).toContainText(
      /Có \d+ lỗi cần xem lại\. Chưa có kiểm tra ngữ nghĩa\./,
    );
    await expect(testDrawer(page).locator(".doc-field-error").first()).toBeVisible();
    await expect(testDrawer(page).locator(".doc-finding-badge")).toHaveCount(0); // AI findings
    await page.context().close();
  });

  test("UC-A05 A3: điền thử thấy sai thì quay lại sửa trường", async ({ browser }) => {
    const { id } = await approvedTemplate(AUTHOR, "vb-02-cong-van-thue.docx", "A05 Sửa lại.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${id}`);
    await button(page, "Chế độ test").click();
    await button(page, "Kiểm tra nội dung").click();
    await expect(testDrawer(page).getByRole("status")).toContainText("Qua kiểm tra bắt buộc");
    await button(page, "Đóng chế độ test").click();

    await fieldList(page).getByRole("button", { name: "Mã số thuế" }).click();
    await page.getByLabel("Bắt buộc").check();
    await button(page, "Chế độ test").click();
    // The earlier result no longer applies to the edited Field.
    await expect(testDrawer(page).getByRole("status")).toHaveCount(0);
    await button(page, "Kiểm tra nội dung").click();
    await expect(testDrawer(page).getByRole("status")).toContainText("Có 1 lỗi cần xem lại.");
    await page.context().close();
  });

  test("UC-A05 Mẫu biểu đã xuất bản nằm trong thư viện và không sửa được nữa", async ({
    browser,
  }) => {
    const name = "A05 Trong thư viện.docx";
    await approvedTemplate(AUTHOR, "vb-02-cong-van-thue.docx", "A05 Chưa xuất bản.docx");
    await publishedTemplate(AUTHOR, name);
    const page = await openAs(browser, AUTHOR, "/app/forms");
    await page.getByRole("button", { name: /^Đã xuất bản \(/ }).click();
    await expect(libraryEntry(page, "Mẫu biểu", name)).toContainText("Đã xuất bản");
    await expect(libraryEntry(page, "Mẫu biểu", "A05 Chưa xuất bản.docx")).toHaveCount(0);

    await libraryEntry(page, "Mẫu biểu", name).getByRole("link", { name }).click();
    await expect(button(page, "Tạo Bản nháp")).toBeEnabled();
    await expect(button(page, "Lưu cấu hình")).toHaveCount(0);
    await fieldList(page).getByRole("button", { name: "Mã số thuế" }).click();
    await expect(page.getByLabel("Nhãn Field")).toBeDisabled();
    await page.context().close();
  });
});

test.describe("UC-A06 Điền biểu mẫu", () => {
  const MONEY = "Kinh phí dự kiến";

  async function openToTrinh(browser: Browser, title: string): Promise<{ page: Page; id: number }> {
    const { id } = await draftFrom(AUTHOR, await publishedToTrinh(AUTHOR, title), title);
    return { page: await openAs(browser, AUTHOR, `/app/drafts/${id}`), id };
  }
  const stored = async (id: number) =>
    (await api<{ draft: Draft }>(AUTHOR, `/drafts/${id}`)).draft.field_values;

  test("UC-A06 A1: nhập sai kiểu dữ liệu thì báo lỗi ngay tại trường, sửa xong mới lưu", async ({
    browser,
  }) => {
    const { page, id } = await openToTrinh(browser, "A06 Sai kiểu");
    const field = page.locator('[data-field-key="kinh_phi_du_kien"]');
    const money = page.getByLabel(new RegExp(`^${MONEY}`));
    await money.pressSequentially("mười triệu"); // letters are not accepted at all
    await expect(money).toHaveValue("");
    await money.fill("1.500.000,5");
    await expect(field.locator(".doc-field-error").first()).toContainText("Chỉ nhập số");
    await expect(money).toHaveAttribute("aria-invalid", "true");
    expect((await stored(id)).kinh_phi_du_kien ?? "").toBe("");

    await money.fill("1500000");
    await expect(field.getByText(/Hiển thị trên văn bản: 1\.500\.000/)).toBeVisible();
    await expect(field.locator(".doc-field-error")).toHaveCount(0);
    await expect.poll(async () => String((await stored(id)).kinh_phi_du_kien)).toBe("1500000");
    await page.context().close();
  });

  test("UC-A06 A3: tự động lưu lỗi thì giữ nguyên nội dung, bấm lưu lại là được", async ({
    browser,
  }) => {
    const { page, id } = await openToTrinh(browser, "A06 Lưu lỗi");
    await page.route(`**/api/drafts/${id}`, (route) =>
      route.request().method() === "PUT"
        ? route.fulfill({ status: 503, json: { detail: "Dịch vụ tạm dừng" } })
        : route.continue(),
    );
    const summary = page.getByLabel(/^Trích yếu/);
    await summary.fill("Về việc sửa chữa phòng học");
    await expect(page.getByText("Lưu thất bại — chỉnh sửa cục bộ vẫn còn")).toBeVisible();
    await expect(summary).toHaveValue("Về việc sửa chữa phòng học");
    expect((await stored(id)).trich_yeu ?? "").toBe("");

    await page.unroute(`**/api/drafts/${id}`);
    await button(page, "Thử lưu lại").click();
    await expect(page.getByText("Đã tự động lưu")).toBeVisible();
    expect((await stored(id)).trich_yeu).toBe("Về việc sửa chữa phòng học");
    await page.context().close();
  });

  test("UC-A06 trường văn bản dài: chữ đậm, nghiêng, danh sách còn nguyên khi mở lại và trong DOCX", async ({
    browser,
  }) => {
    const { page, id } = await openToTrinh(browser, "A06 Định dạng");
    await page.getByLabel(/^Trích yếu/).fill("Về việc sửa chữa phòng học");
    const field = page.locator('[data-field-key="noi_dung_de_xuat"]');
    const text = field.locator("[contenteditable]");
    // A toolbar button returns the focus to the text one frame later; typing before that is lost.
    const format = async (name: string) => {
      await button(field, name).click();
      await expect(text).toBeFocused();
    };
    await text.click();
    await format("In đậm");
    await page.keyboard.type("Phần chữ đậm");
    await format("In đậm");
    await format("In nghiêng");
    await page.keyboard.type(" và chữ nghiêng");
    await format("In nghiêng");
    await page.keyboard.press("Enter");
    await format("Danh sách đánh số");
    await page.keyboard.type("Sửa mái");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Thay cửa");
    await expect.poll(async () => String((await stored(id)).noi_dung_de_xuat)).toContain("Thay cửa");

    await page.reload();
    await expect(field.locator("strong")).toHaveText("Phần chữ đậm");
    await expect(field.locator("em")).toContainText("chữ nghiêng");
    await expect(field.locator("ol li")).toHaveText(["Sửa mái", "Thay cửa"]);
    await button(page, "Xuất văn bản").click();
    const download = page.waitForEvent("download");
    await button(page, "Tải DOCX bản cuối").click();
    const html = await docxHtml(await download);
    expect(html).toMatch(/<(strong|b)\b[^>]*>[^<]*Phần chữ đậm/);
    expect(html).toMatch(/<(em|i)\b[^>]*>[^<]*chữ nghiêng/);
    expect(html).toContain("Thay cửa");
    await page.context().close();
  });

  test("UC-A06 mở hai tab: tab cũ không ghi đè lên bản đã lưu ở tab kia", async ({ browser }) => {
    const { page, id } = await openToTrinh(browser, "A06 Hai tab");
    const other = await page.context().newPage();
    await other.goto(`/app/drafts/${id}`);
    await other.getByLabel(/^Trích yếu/).fill("Nội dung của tab thứ hai");
    await expect.poll(async () => (await stored(id)).trich_yeu).toBe("Nội dung của tab thứ hai");

    await page.getByLabel(/^Trích yếu/).fill("Nội dung của tab thứ nhất");
    await expect(page.getByText("Xung đột phiên bản").first()).toBeVisible();
    expect((await stored(id)).trich_yeu).toBe("Nội dung của tab thứ hai");
    await button(page, "Tải phiên bản mới").click();
    // What this tab typed is kept, and replaces the saved text only when the user says so.
    await expect(page.getByLabel(/^Trích yếu/)).toHaveValue("Nội dung của tab thứ nhất");
    expect((await stored(id)).trich_yeu).toBe("Nội dung của tab thứ hai");
    await button(page, "Lưu thay đổi của tôi").click();
    await expect(page.getByText("Đã tự động lưu")).toBeVisible();
    expect((await stored(id)).trich_yeu).toBe("Nội dung của tab thứ nhất");
    await page.context().close();
  });

  for (const file of [
    "bm-01-don-hoc-bong",
    "bm-05-bao-cao-cong-trinh",
    "vb-04-to-trinh-kinh-phi",
    "nd30-06-cong-van",
  ]) {
    test(`UC-A06 biểu mẫu thật ${file}: điền mọi trường, DOCX có đủ nội dung`, async ({
      browser,
    }) => {
      const approved = await approvedTemplate(AUTHOR, `${file}.docx`, `A06 ${file}.docx`);
      const template = await api<Template>(AUTHOR, `/templates/${approved.id}/publish`, "POST");
      const typed: string[] = [];
      const values = Object.fromEntries(
        template.fields.map((field, index) => {
          if (field.field_type === "date") return [field.field_key, "2026-12-15"];
          if (field.field_type === "choice")
            return [field.field_key, field.choice_options![0]!.value];
          if (field.field_type !== "short_text" && field.field_type !== "long_text")
            return [field.field_key, "1500000"];
          typed.push(`Giá trị số ${index} hết`);
          return [field.field_key, `Giá trị số ${index} hết`];
        }),
      );
      const draft = await draftFrom(AUTHOR, template, `A06 ${file}`, values);
      const page = await openAs(browser, AUTHOR, `/app/drafts/${draft.id}`);
      await button(page, "Xuất văn bản").click();
      const download = page.waitForEvent("download");
      await button(page, "Tải DOCX bản cuối").click();
      const text = await docxText(await download);
      for (const value of typed) expect(text).toContain(value);
      await page.context().close();
    });
  }
});

test.describe("UC-A09 Xuất tài liệu", () => {
  const downloadBy = async (page: Page, name: string): Promise<Download> => {
    const download = page.waitForEvent("download");
    await button(page, name).click();
    return download;
  };
  const bytes = async (download: Download) => readFileSync(await download.path());
  /** The PDF the page shows; ask for it before the action that loads it. */
  const previewPdf = (page: Page) =>
    page
      .waitForResponse(/\/api\/render-snapshots\/\d+\/content$/)
      .then((response) => response.body());

  test("UC-A09 luồng chính: tải DOCX bản cuối, bản nháp trong app không đổi", async ({
    browser,
  }) => {
    const draft = await personalDraft(PERSONAL, "A09 DOCX", "Phụ huynh Bản Cuối");
    const page = await openAs(browser, PERSONAL, `/app/drafts/${draft.id}`);
    await button(page, "Xuất văn bản").click();
    const download = await downloadBy(page, "Tải DOCX bản cuối");
    expect(download.suggestedFilename()).toBe("A09 DOCX-final.docx");
    await expect(toast(page)).toHaveText("Đã tạo bản cuối DOCX.");
    const text = await docxText(download);
    expect(text).toMatch(/Họ tên phụ huynh:\s*Phụ huynh Bản Cuối/);
    expect(text).not.toContain("BẢN NHÁP");

    const after = await api<{ draft: Draft }>(PERSONAL, `/drafts/${draft.id}`);
    expect(after.draft.version).toBe(draft.version);
    expect(after.draft.field_values).toEqual(draft.field_values);
    await page.context().close();
  });

  test("UC-A09 luồng chính: PDF bản cuối giống hệt bản xem trước", async ({ browser }) => {
    const draft = await personalDraft(PERSONAL, "A09 PDF", "Phụ huynh Pê Đê Ép");
    const page = await openAs(browser, PERSONAL, "/app/forms");
    const preview = previewPdf(page);
    await page.goto(`/app/drafts/${draft.id}`);
    const shown = await preview;
    await expect(page.getByTitle(/^PDF preview /)).toBeVisible();
    await button(page, "Xuất văn bản").click();
    const download = await downloadBy(page, "Tải PDF bản cuối");
    expect(download.suggestedFilename()).toBe("A09 PDF-final.pdf");
    const pdf = await bytes(download);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.includes("/FontName")).toBe(true); // a renderer without fonts returns a blank page
    expect(pdf.equals(shown)).toBe(true);
    await page.context().close();
  });

  test("UC-A09 A1: thiếu trường hoặc sai quy tắc thì chỉ tải được bản nháp có đánh dấu", async ({
    browser,
  }) => {
    const draft = await personalDraft(PERSONAL, "A09 Bị chặn", "", { max_length: 10 });
    const page = await openAs(browser, PERSONAL, `/app/drafts/${draft.id}`);
    await button(page, "Xuất văn bản").click();
    const problems = page.getByRole("list", { name: "Lỗi cần xử lý trước khi xuất bản cuối" });
    const expectFinalBlocked = async () => {
      await expect(problems.getByRole("listitem")).toHaveCount(1);
      await expect(button(page, "Tải DOCX bản cuối")).toBeDisabled();
      await expect(button(page, "Tải PDF bản cuối")).toBeDisabled();
    };
    await expectFinalBlocked();
    const missing = await problems.innerText();

    await page.getByLabel(/^Họ tên phụ huynh/).fill("Tên dài hơn mười ký tự");
    await expect(problems).not.toHaveText(missing);
    await expectFinalBlocked();

    const docx = await downloadBy(page, "Tải DOCX bản nháp");
    expect(docx.suggestedFilename()).toBe("A09 Bị chặn-draft.docx");
    const text = await docxText(docx);
    expect(text).toContain("BẢN NHÁP");
    expect(text).toContain("Tên dài hơn mười ký tự");
    const pdf = await downloadBy(page, "Tải PDF bản nháp");
    expect(pdf.suggestedFilename()).toBe("A09 Bị chặn-draft.pdf");
    expect((await bytes(pdf)).includes("/FontName")).toBe(true);

    await page.getByLabel(/^Họ tên phụ huynh/).fill("Tên ngắn");
    await expect(page.getByText("Đạt điều kiện xuất bản cuối")).toBeVisible();
    await expect(button(page, "Tải PDF bản cuối")).toBeEnabled();
    await page.context().close();
  });

  test("UC-A09 A1: sai quy cách thể thức thì chặn bản cuối và chỉ rõ từng lỗi, sửa xong tải được", async ({
    browser,
  }) => {
    const template = await publishedFromPreset(PERSONAL, "quyet_dinh", "A09 Thể thức");
    const good = {
      so_ky_hieu: "05/QĐ-ĐHKHTN",
      trich_yeu: "Phê duyệt kế hoạch mua sắm thiết bị",
      tham_quyen_ban_hanh: "HIỆU TRƯỞNG TRƯỜNG KIỂM THỬ",
      can_cu: "Luật Giáo dục đại học;\nNghị quyết của Hội đồng trường.",
      noi_dung: "Phê duyệt kế hoạch mua sắm thiết bị.",
      noi_nhan: "- Như Điều 3;\n- Lưu: VT.",
    };
    const draft = await draftFrom(PERSONAL, template, "A09 Thể thức", {
      ...good,
      so_ky_hieu: "5/QĐ-ĐHKHTN",
      tham_quyen_ban_hanh: "Hiệu trưởng",
      can_cu: "Căn cứ Luật Giáo dục đại học;",
      noi_nhan: "- Như Điều 3;\n- Phòng Đào tạo.",
    });
    const page = await openAs(browser, PERSONAL, `/app/drafts/${draft.id}`);
    await button(page, "Xuất văn bản").click();
    const problems = page.getByRole("list", { name: "Lỗi cần xử lý trước khi xuất bản cuối" });
    await expect(problems.getByRole("listitem")).toHaveCount(4);
    for (const message of [
      "phải có dạng 12/QĐ-ĐHKHTN",
      "phải viết hoa toàn bộ",
      "không gõ chữ “Căn cứ”",
      "dòng cuối phải là",
    ])
      await expect(problems).toContainText(message);
    await expect(button(page, "Tải DOCX bản cuối")).toBeDisabled();

    await saveDraft(PERSONAL, draft, good);
    await page.reload();
    await button(page, "Xuất văn bản").click();
    await expect(page.getByText("Đạt điều kiện xuất bản cuối")).toBeVisible();
    const download = await downloadBy(page, "Tải DOCX bản cuối");
    const text = await docxText(download);
    expect(text).toContain("05/QĐ-ĐHKHTN");
    expect(text).toContain("Nghị quyết của Hội đồng trường.");
    await page.context().close();
  });

  test("UC-A09 A3: dịch vụ PDF lỗi thì báo rõ, thử lại là tải được", async ({ browser }) => {
    const draft = await personalDraft(PERSONAL, "A09 Thử lại", "Phụ huynh Kiên Nhẫn");
    const page = await openAs(browser, PERSONAL, "/app/forms");
    const render = /\/api\/drafts\/\d+\/(exports|renders\/preview)$/;
    await page.route(render, (route) =>
      route.fulfill({
        status: 422, // what the API answers when the render service is down
        json: { detail: "The PDF render service is unavailable. Please try again." },
      }),
    );
    await page.goto(`/app/drafts/${draft.id}`);
    const unavailable = page.getByText(
      "Dịch vụ kết xuất PDF tạm thời không khả dụng. Vui lòng thử lại.",
    );
    await expect(unavailable).toHaveCount(1); // the preview
    await button(page, "Xuất văn bản").click();
    await button(page, "Tải PDF bản cuối").click();
    await expect(unavailable).toHaveCount(2); // and the export
    await expect(page.getByLabel(/^Họ tên phụ huynh/)).toHaveValue("Phụ huynh Kiên Nhẫn");

    await page.unroute(render);
    await button(page, "Thử tạo lại preview").click();
    // LibreOffice starts cold here, which takes longer than the default 5 s.
    await expect(page.getByTitle(/^PDF preview /)).toBeVisible({ timeout: 40_000 });
    const download = await downloadBy(page, "Tải PDF bản cuối");
    expect(download.suggestedFilename()).toBe("A09 Thử lại-final.pdf");
    await expect(unavailable).toHaveCount(0);
    await page.context().close();
  });

  test("UC-A09 A4: người giao xuất đúng bản đã nộp, không theo bản nháp sửa sau đó", async ({
    browser,
  }) => {
    const work = await submittedTask("A09 Bài nộp", "Công ty Lúc Nộp");
    await saveCompany(work, "Công ty Sửa Sau");
    const path = `/app/tasks/${work.taskId}/submissions/${work.submissionId}`;
    const before = await api(ASSIGNER, `/submissions/${work.submissionId}`);

    const page = await openAs(browser, ASSIGNER, path);
    const text = await docxText(await downloadBy(page, "Tải DOCX"));
    expect(text).toContain("Tên doanh nghiệp: Công ty Lúc Nộp");
    expect(text).not.toContain("Công ty Sửa Sau");

    const preview = previewPdf(page);
    await button(page, "Xem trước PDF").click();
    const shown = await preview;
    await expect(page.getByTitle(/^Xem trước PDF SUB-/)).toBeVisible();
    const pdf = await bytes(await downloadBy(page, "Tải PDF"));
    expect(pdf.includes("/FontName")).toBe(true);
    expect(pdf.equals(shown)).toBe(true);
    expect(await api(ASSIGNER, `/submissions/${work.submissionId}`)).toEqual(before);
    await page.context().close();

    const assignee = await openAs(browser, ASSIGNEE, path);
    await expect(button(assignee, "Xem trước PDF")).toBeVisible();
    await expect(button(assignee, "Tải DOCX")).toHaveCount(0);
    await assignee.context().close();
  });
});

test.describe("UC-C01 Nhập tài liệu cá nhân", () => {
  test("UC-C01 luồng chính: nhập DOCX, duyệt trường, điền và mở lại", async ({ browser }) => {
    const page = await openAs(browser, PERSONAL, "/app/forms");
    await chooseFile(page, "Chọn tệp DOCX cá nhân", "C01 Phiếu.docx", fixture("bm-02-phieu-dang-ky.docx"));
    await expect(page).toHaveURL(/\/app\/forms\/\d+$/);
    await approveAllFields(page, 5);
    await page.getByLabel("Tên tài liệu cá nhân").fill("C01 Phiếu của tôi");
    await button(page, "Tạo bản nháp & Điền ngay").click();

    await expect(page).toHaveURL(/\/app\/drafts\/\d+$/);
    await draftForm(page).getByLabel("Họ tên phụ huynh").fill("Phụ huynh Thử");
    await expect(page.getByText("Đã tự động lưu")).toBeVisible();
    await page.reload();
    await expect(draftForm(page).getByLabel("Họ tên phụ huynh")).toHaveValue("Phụ huynh Thử");
    expect(await draftTitles(PERSONAL)).toContain("C01 Phiếu của tôi");
    await page.context().close();
  });

  test("UC-C01 A1: DOCX hỏng bị từ chối, không tạo tài liệu", async ({ browser }) => {
    const before = await draftTitles(PERSONAL);
    const page = await openAs(browser, PERSONAL, "/app/forms");
    await chooseFile(page, "Chọn tệp DOCX cá nhân", "hỏng.docx", Buffer.from("PK không phải tệp zip"));
    await expect(toast(page)).toHaveText("Không thể phân tích tài liệu DOCX cá nhân.");
    await expect(page).toHaveURL(/\/app\/forms$/);
    expect(await draftTitles(PERSONAL)).toEqual(before);
    await page.context().close();
  });

  test("UC-C01 A2: không nhận ra trường nào thì tự thêm trường rồi điền", async ({ browser }) => {
    const created = await uploadByApi(
      PERSONAL,
      fixture("khong-co-truong.docx"),
      "C01 Trống.docx",
      true,
    );
    const page = await openAs(browser, PERSONAL, `/app/forms/${created.id}`);
    await expect(
      page.getByText("Cần duyệt ít nhất 1 trường trước khi tạo bản nháp."),
    ).toBeVisible();
    await expect(button(page, "Tạo bản nháp & Điền ngay")).toBeDisabled();

    const block = created.review.blocks.find((item) => item.text.startsWith("Văn phòng Khoa"))!;
    await addManualField(page, block, [0, "Văn phòng Khoa".length], "Đơn vị");
    await button(page, "Tạo bản nháp & Điền ngay").click();
    await expect(page).toHaveURL(/\/app\/drafts\/\d+$/);
    await expect(draftForm(page).getByLabel("Đơn vị")).toBeVisible();
    await page.context().close();
  });

  test("UC-C01 xuất DOCX: thiếu trường bắt buộc chỉ cho tải bản nháp", async ({ browser }) => {
    const draft = await personalDraft(PERSONAL, "C01 Xuất tệp", "");
    const page = await openAs(browser, PERSONAL, `/app/drafts/${draft.id}`);
    await button(page, "Xuất văn bản").click();
    await expect(button(page, "Tải DOCX bản cuối")).toBeDisabled();
    await expect(button(page, "Tải DOCX bản nháp")).toBeEnabled();

    await page.getByLabel(/^Họ tên phụ huynh/).fill("Phụ huynh Xuất");
    await expect(page.getByText("Đạt điều kiện xuất bản cuối")).toBeVisible();
    const download = page.waitForEvent("download");
    await button(page, "Tải DOCX bản cuối").click();
    const text = await docxText(await download);
    expect(text).toMatch(/Họ tên phụ huynh:\s*Phụ huynh Xuất/);
    expect(text).toContain("PHIẾU ĐĂNG KÝ NHẬN THÔNG TIN");
    await page.context().close();
  });

  test("UC-C01 tài liệu cá nhân là riêng tư, người khác không mở được", async ({ browser }) => {
    const draft = await personalDraft(PERSONAL, "C01 Riêng tư", "Phụ huynh Kín");
    const page = await openAs(browser, AUTHOR, `/app/drafts/${draft.id}`);
    await expect(page.getByRole("heading", { name: "Không thể mở Bản nháp" })).toBeVisible();
    await expect(page.getByText("Phụ huynh Kín")).toHaveCount(0);
    await page.goto("/app/forms");
    await expect(page.getByRole("heading", { name: /^Bản nháp cá nhân \(\d+\)$/ })).toBeVisible();
    await expect(libraryEntry(page, "Bản nháp cá nhân", "C01 Riêng tư")).toHaveCount(0);
    await page.context().close();
  });
});

test.describe("UC-C02 Tạo tài liệu cá nhân từ mẫu", () => {
  test("UC-C02 luồng chính: chọn mẫu trong thư viện, đặt tên và điền", async ({ browser }) => {
    await publishedTemplate(AUTHOR, "C02 Mẫu công văn.docx");
    const page = await openAs(browser, AUTHOR, "/app/forms");
    await libraryEntry(page, "Mẫu biểu", "C02 Mẫu công văn.docx")
      .getByRole("link", { name: "C02 Mẫu công văn.docx" })
      .click();
    await expect(fieldList(page).getByRole("button", { name: "Tên doanh nghiệp" })).toBeVisible();
    await page.getByLabel("Tên Bản nháp").fill("C02 Công văn tháng 3");
    await button(page, "Tạo Bản nháp").click();

    await expect(page).toHaveURL(/\/app\/drafts\/\d+$/);
    await page.getByLabel("Tên doanh nghiệp").fill("Công ty C02");
    await expect(page.getByText("Đã tự động lưu")).toBeVisible();
    await page.goto("/app/forms");
    await expect(libraryEntry(page, "Bản nháp cá nhân", "C02 Công văn tháng 3")).toBeVisible();
    await page.context().close();
  });

  test("UC-C02 A1: chưa có mẫu thì gợi ý tải tài liệu hoặc tạo mẫu", async ({ browser }) => {
    const page = await openAs(browser, EMPTY_USER, "/app/forms");
    await expect(page.getByText("Chưa có Mẫu biểu nào.")).toBeVisible();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Thêm tài liệu" }).click();
    await chooser;
    await page.getByRole("link", { name: "Thêm mẫu biểu" }).click();
    await expect(page.getByRole("heading", { name: "Tạo Mẫu biểu" })).toBeVisible();
    await page.context().close();
  });

  test("UC-C02 A2: tên trống hoặc mẫu đã bị xoá thì không tạo tài liệu", async ({ browser }) => {
    const template = await publishedTemplate(AUTHOR, "C02 Mẫu bị xoá.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}`);
    await page.getByLabel("Tên Bản nháp").fill("   ");
    await expect(button(page, "Tạo Bản nháp")).toBeDisabled();

    expect((await send(AUTHOR, `/templates/${template.id}`, "DELETE")).status).toBe(204);
    await page.getByLabel("Tên Bản nháp").fill("C02 Không được tạo");
    await button(page, "Tạo Bản nháp").click();
    await expect(toast(page)).toHaveText("Không tìm thấy mẫu biểu đã xuất bản.");
    expect(await draftTitles(AUTHOR)).not.toContain("C02 Không được tạo");
    await page.context().close();
  });

  test("UC-C02 A3: máy chủ lỗi khi tạo thì mẫu còn nguyên và thử lại được", async ({
    browser,
  }) => {
    const template = await publishedTemplate(AUTHOR, "C02 Mẫu gặp lỗi.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}`);
    await page.route(`**/api/templates/${template.id}/drafts`, (route) =>
      route.fulfill({ status: 500, json: { detail: "Máy chủ đang lỗi" } }),
    );
    await page.getByLabel("Tên Bản nháp").fill("C02 Thử lại");
    await button(page, "Tạo Bản nháp").click();
    await expect(toast(page)).toHaveText("Máy chủ đang lỗi");
    await expect(page.getByLabel("Tên Bản nháp")).toHaveValue("C02 Thử lại");
    expect(await draftTitles(AUTHOR)).not.toContain("C02 Thử lại");
    expect((await api<Template>(AUTHOR, `/templates/${template.id}`)).status).toBe("published");

    await page.unroute(`**/api/templates/${template.id}/drafts`);
    await button(page, "Tạo Bản nháp").click();
    await expect(page).toHaveURL(/\/app\/drafts\/\d+$/);
    await page.context().close();
  });

  test("UC-C02 điền một tài liệu không đổi mẫu gốc và tài liệu khác", async ({ browser }) => {
    const template = await publishedTemplate(AUTHOR, "C02 Mẫu gốc.docx");
    const before = await api<Template>(AUTHOR, `/templates/${template.id}`);
    const create = (title: string) =>
      api<{ draft: Draft }>(AUTHOR, `/templates/${template.id}/drafts`, "POST", { title });
    const first = (await create("C02 Bản một")).draft;
    const second = (await create("C02 Bản hai")).draft;

    const page = await openAs(browser, AUTHOR, `/app/drafts/${first.id}`);
    await page.getByLabel("Tên doanh nghiệp").fill("Chỉ ở bản một");
    await expect(page.getByText("Có chỉnh sửa chưa lưu")).toBeVisible();
    await expect(page.getByText("Đã tự động lưu")).toBeVisible();
    await page.goto(`/app/drafts/${second.id}`);
    await expect(page.getByLabel("Tên doanh nghiệp")).toHaveValue("");
    expect(await api<Template>(AUTHOR, `/templates/${template.id}`)).toEqual(before);
    await page.context().close();
  });
});

test.describe("UC-C03 Quản lý tài liệu cá nhân", () => {
  test("UC-C03 A1: chưa có tài liệu thì hiện trạng thái trống", async ({ browser }) => {
    const page = await openAs(browser, EMPTY_USER, "/app/forms");
    await expect(page.getByRole("heading", { name: "Bản nháp cá nhân (0)" })).toBeVisible();
    await expect(page.getByText("Chưa có tài liệu cá nhân nào.")).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Bản nháp cá nhân" }).getByRole("article"),
    ).toHaveCount(0);
    await page.context().close();
  });

  test("UC-C03 luồng chính: tìm tài liệu và mở lại đúng nội dung", async ({ browser }) => {
    await personalDraft(PERSONAL, "C03 Cần tìm", "Phụ huynh Tìm");
    await personalDraft(PERSONAL, "C03 Không liên quan", "Người khác");
    const page = await openAs(browser, PERSONAL, "/app/forms");
    await expect(libraryEntry(page, "Bản nháp cá nhân", "C03 Không liên quan")).toBeVisible();
    await page.getByLabel("Tìm kiếm mẫu biểu hoặc bản nháp").fill("cần tìm");
    await expect(libraryEntry(page, "Bản nháp cá nhân", "C03 Không liên quan")).toHaveCount(0);

    await libraryEntry(page, "Bản nháp cá nhân", "C03 Cần tìm")
      .getByRole("link", { name: "C03 Cần tìm" })
      .click();
    await expect(page.getByLabel(/^Họ tên phụ huynh/)).toHaveValue("Phụ huynh Tìm");
    await page.context().close();
  });

  test("UC-C03 đổi tên tài liệu, không cho để trống", async ({ browser }) => {
    await personalDraft(PERSONAL, "C03 Tên cũ", "");
    const page = await openAs(browser, PERSONAL, "/app/forms");
    await button(page, "Tùy chọn C03 Tên cũ").click();
    await page.getByRole("menuitem", { name: "Đổi tên" }).click();
    const form = page.getByRole("form", { name: "Đổi tên bản nháp C03 Tên cũ" });
    await form.getByLabel("Tên mới").fill("  ");
    await expect(form.getByRole("button", { name: "Lưu" })).toBeDisabled();
    await form.getByLabel("Tên mới").fill("C03 Tên mới");
    await form.getByRole("button", { name: "Lưu" }).click();
    await expect(form).toHaveCount(0);

    await page.reload();
    await expect(libraryEntry(page, "Bản nháp cá nhân", "C03 Tên mới")).toBeVisible();
    await expect(libraryEntry(page, "Bản nháp cá nhân", "C03 Tên cũ")).toHaveCount(0);
    await page.context().close();
  });

  test("UC-C03 A2: xoá phải xác nhận, bấm huỷ thì giữ lại", async ({ browser }) => {
    await personalDraft(PERSONAL, "C03 Sắp xoá", "");
    const page = await openAs(browser, PERSONAL, "/app/forms");
    const entry = libraryEntry(page, "Bản nháp cá nhân", "C03 Sắp xoá");
    const dialog = page.getByRole("alertdialog");
    const openDelete = async () => {
      await button(page, "Tùy chọn C03 Sắp xoá").click();
      await page.getByRole("menuitem", { name: "Xóa" }).click();
    };

    await openDelete();
    await expect(dialog).toContainText('Xóa bản nháp "C03 Sắp xoá"?');
    await dialog.getByRole("button", { name: "Hủy" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(entry).toBeVisible();
    expect(await draftTitles(PERSONAL)).toContain("C03 Sắp xoá");

    await openDelete();
    await dialog.getByRole("button", { name: "Xóa" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(entry).toHaveCount(0);
    expect(await draftTitles(PERSONAL)).not.toContain("C03 Sắp xoá");
    await page.context().close();
  });

  test("UC-C03 A3: tài liệu vừa đổi ở nơi khác thì báo lỗi và giữ nguyên", async ({ browser }) => {
    const draft = await personalDraft(PERSONAL, "C03 Xung đột", "Bản đầu");
    const page = await openAs(browser, PERSONAL, "/app/forms");
    await expect(libraryEntry(page, "Bản nháp cá nhân", "C03 Xung đột")).toBeVisible();
    const key = Object.keys(draft.field_values).find((item) => draft.field_values[item] === "Bản đầu")!;
    await saveDraft(PERSONAL, draft, { [key]: "Sửa ở máy khác" });

    await button(page, "Tùy chọn C03 Xung đột").click();
    await page.getByRole("menuitem", { name: "Đổi tên" }).click();
    await page.getByRole("textbox", { name: "Tên mới" }).fill("C03 Ghi đè");
    await button(page, "Lưu").click();
    await expect(toast(page)).toHaveText("Không thể đổi tên bản nháp.");
    const kept = await api<{ draft: Draft }>(PERSONAL, `/drafts/${draft.id}`);
    expect(kept.draft.title).toBe("C03 Xung đột");
    expect(kept.draft.field_values[key]).toBe("Sửa ở máy khác");
    await page.context().close();
  });
});

test.describe("UC-C03 Xem trước trong thư viện", () => {
  // Every card renders a picture, one after another, so use a person who owns little else.
  const OWNER = "ws-assignee-a";

  test("UC-C03 bước 2: danh sách hiện ảnh trang đầu của tài liệu và đổi theo nội dung đã lưu", async ({
    browser,
  }) => {
    test.setTimeout(120_000); // LibreOffice draws each picture
    const draft = await personalDraft(OWNER, "C03 Ảnh xem trước", "Phụ huynh Ảnh Một");
    // A context of its own: openAs blocks the thumbnails to keep the other scenarios fast.
    const context = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
    await context.addInitScript((uid) => {
      window.localStorage.setItem("docfill.dev_persona_uid", uid);
    }, OWNER);
    const page = await context.newPage();
    // The card hides its picture from assistive technology, so it is found by its alt text.
    const image = page.getByAltText("Bản xem trước trang đầu của C03 Ảnh xem trước");
    const preview = () =>
      page
        .waitForResponse((res) => res.url().includes(`/api/drafts/${draft.id}/preview`) && res.ok(), {
          timeout: 45_000,
        })
        .then((res) => res.body());

    const first = preview();
    await page.goto("/app/forms");
    const before = await first;
    expect(before.subarray(1, 4).toString()).toBe("PNG");
    await expect(image.first()).toBeVisible();

    await saveDraft(OWNER, draft, {
      [Object.keys(draft.field_values)[0]!]: "Một họ tên khác hẳn và dài hơn nhiều",
    });
    const second = preview();
    await page.reload();
    expect((await second).equals(before)).toBe(false);
    await expect(image.first()).toBeVisible();
    await context.close();
  });
});
