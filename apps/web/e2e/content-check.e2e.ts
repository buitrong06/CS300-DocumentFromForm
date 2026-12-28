import { type Browser, expect, type Page, test } from "@playwright/test";

import { api, button, type Draft, draftFrom, openAs, publishedToTrinh } from "./support";

/**
 * Checking the content of a Draft (UC-A07). seed_api.py runs a fake LLM whose verdict depends on a
 * phrase in the content, so these scenarios test the app's own rules about AI findings.
 */
const FILLER = "ws-admin";
const TRICH_YEU = "Về việc cấp kinh phí mua thiết bị";

async function openDraft(
  browser: Browser,
  title: string,
  noiDung: string,
  trichYeu = TRICH_YEU,
): Promise<{ page: Page; draft: Draft }> {
  const template = await publishedToTrinh(FILLER, title);
  const draft = await draftFrom(FILLER, template, title, {
    trich_yeu: trichYeu,
    noi_dung_de_xuat: noiDung,
  });
  return { page: await openAs(browser, FILLER, `/app/drafts/${draft.id}`), draft };
}

const openExportPanel = (page: Page) => button(page, "Mở thanh kiểm tra và xuất").click();
const checkWithAi = (page: Page) => button(page, "Kiểm tra ngữ nghĩa (AI)").click();
const content = (page: Page) => page.locator('[data-field-key="noi_dung_de_xuat"]');
const storedValues = async (draft: Draft) =>
  (await api<{ draft: Draft }>(FILLER, `/drafts/${draft.id}`)).draft.field_values;

test("UC-A07 luồng chính: thiếu trường hoặc sai quy tắc thì có liên kết tới đúng trường", async ({
  browser,
}) => {
  const { page } = await openDraft(browser, "A07 Lỗi quy tắc", "Quá ngắn", "");
  await expect(page.getByText("Cần xử lý 2 lỗi")).toBeVisible();
  await openExportPanel(page);
  const errors = page.getByRole("list", { name: "Lỗi cần xử lý trước khi xuất bản cuối" });
  await errors.getByRole("button", { name: /Trích yếu/ }).click();
  await expect(page.getByLabel(/^Trích yếu/)).toBeFocused();
  await expect(content(page).locator(".doc-field-error")).toBeVisible();
  await expect(button(page, "Tải DOCX bản cuối")).toBeDisabled();

  await page.keyboard.type(TRICH_YEU);
  await expect(page.getByText("Cần xử lý 1 lỗi")).toBeVisible(); // checked again after autosave
  await page.context().close();
});

test("UC-A07 A3: nội dung đạt thì báo đạt", async ({ browser }) => {
  const { page, draft } = await openDraft(
    browser,
    "A07 Đạt",
    "Trường đề nghị cấp kinh phí mua máy tính cho phòng thực hành.",
  );
  await expect(page.getByText("Đạt điều kiện xuất bản cuối")).toBeVisible();
  const before = await storedValues(draft);
  await checkWithAi(page);
  await expect(page.getByText("AI: đã kiểm tra")).toBeVisible();
  await expect(content(page).getByText("Đạt", { exact: true }).first()).toBeVisible();
  await expect(content(page).locator(".doc-field-warning")).toHaveCount(0);
  expect(await storedValues(draft)).toEqual(before);

  await page.reload(); // the result belongs to this Draft version and is kept
  await expect(page.getByText("AI: đã kiểm tra")).toBeVisible();
  await page.context().close();
});

test("UC-A07 AI góp ý có trích dẫn đúng thì hiện cảnh báo, không chặn xuất bản cuối", async ({
  browser,
}) => {
  const { page } = await openDraft(
    browser,
    "A07 Cảnh báo",
    "Theo quyết định trước đây, trường đề nghị cấp thêm kinh phí.",
  );
  await checkWithAi(page);
  await expect(page.getByText("AI: 1 lưu ý")).toBeVisible();
  const warning = content(page).locator(".doc-field-warning");
  await expect(warning).toContainText("Viện dẫn chưa ghi số, ký hiệu.");
  await expect(warning.locator("q")).toHaveText("quyết định trước đây");
  await expect(page.getByText("Đạt điều kiện xuất bản cuối")).toBeVisible();
  await openExportPanel(page);
  const download = page.waitForEvent("download");
  await button(page, "Tải DOCX bản cuối").click();
  await download;

  // An edit makes the earlier findings outdated instead of leaving them on screen.
  await page.getByLabel(/^Trích yếu/).fill(`${TRICH_YEU} mới`);
  await expect(page.getByText("AI: cần kiểm tra lại")).toBeVisible();
  await expect(warning).toHaveCount(0);
  await page.context().close();
});

test("UC-A07 bước 4: AI trích câu không có trong bài thì hạ xuống chưa chắc chắn", async ({
  browser,
}) => {
  const { page } = await openDraft(
    browser,
    "A07 Trích dẫn bịa",
    "Đoạn này khiến máy chủ trả về một trích dẫn bịa để kiểm thử.",
  );
  await checkWithAi(page);
  await expect(page.getByText(/^AI: \d+ lưu ý$/)).toBeVisible();
  await expect(content(page).locator(".doc-field-uncertain").first()).toContainText(
    "Trích dẫn bằng chứng từ AI không khớp nguyên văn",
  );
  await expect(content(page).locator(".doc-field-warning")).toHaveCount(0);
  await expect(page.getByText("câu này không có trong bài")).toHaveCount(0);
  await page.context().close();
});

test("UC-A07 A1: AI lỗi thì vẫn có kết quả quy tắc và nói rõ thiếu phần ngữ nghĩa", async ({
  browser,
}) => {
  const { page, draft } = await openDraft(
    browser,
    "A07 AI lỗi",
    "Đề nghị hỗ trợ vì dịch vụ gặp sự cố trong tháng vừa qua.",
    "Quá ngắn",
  );
  const before = await storedValues(draft);
  await checkWithAi(page);
  await expect(content(page).locator(".doc-field-uncertain").first()).toContainText(
    "Không nhận được đánh giá ngữ nghĩa từ dịch vụ AI",
  );
  await expect(page.getByText("Cần xử lý 1 lỗi")).toBeVisible();
  await expect(page.locator('[data-field-key="trich_yeu"] .doc-field-error')).toBeVisible();
  expect(await storedValues(draft)).toEqual(before);
  await page.context().close();
});
