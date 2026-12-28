import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

import type { AuthUser } from "../src/features/auth/types";
import type { TaskCardItem } from "../src/features/tasks/types";

const API = `http://127.0.0.1:${process.env.E2E_API_PORT ?? "8000"}`;
const DOCX_SAMPLE = path.resolve(import.meta.dirname, "../../../docs/seed/templates/BM-02 - Phiếu đăng ký nhận thông tin học tập sinh viên.docx");

async function usePersona(page: Page, uid: string) {
  await page.addInitScript((value) => localStorage.setItem("docfill.dev_persona_uid", value), uid);
}

test("a published Library card can create a Draft after retrying with the same title", async ({ page }) => {
  await usePersona(page, "ws-assigner");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/forms");
  const useTemplate = page.getByRole("button", { name: "Dùng mẫu Tờ trình kinh phí", exact: true });
  await expect(page.getByRole("link", { name: "Tờ trình kinh phí", exact: true })).toHaveAttribute("href", "/app/forms/1");
  await useTemplate.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Dùng mẫu" });
  const title = dialog.getByRole("textbox", { name: "Tên tài liệu cá nhân" });
  await expect(title).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(useTemplate).toBeFocused();

  await useTemplate.click();
  await title.fill("Bản nháp tạo từ thẻ mẫu");
  await page.route("**/api/templates/1/drafts", (route) => route.fulfill({
    status: 503,
    json: { detail: "Tạm thời không tạo được bản nháp." },
  }), { times: 1 });
  await dialog.getByRole("button", { name: "Tạo bản nháp" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(title).toHaveValue("Bản nháp tạo từ thẻ mẫu");
  await dialog.getByRole("button", { name: "Tạo bản nháp" }).click();
  await expect(page).toHaveURL(/\/app\/drafts\/\d+$/);
  await expect(page.getByRole("heading", { name: "Bản nháp tạo từ thẻ mẫu" })).toBeVisible();
  await page.getByRole("link", { name: /← Thư viện tài liệu/ }).click();
  await expect(page.getByRole("link", { name: "Bản nháp tạo từ thẻ mẫu" })).toBeVisible();

  const options = page.getByRole("button", { name: "Tùy chọn Bản nháp tạo từ thẻ mẫu", exact: true });
  await options.click();
  await page.getByRole("menuitem", { name: "Đổi tên", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Tên mới" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(options).toBeFocused();
});

test("Draft gates point to the affected field and Submit restores focus at mobile width", async ({ page }) => {
  await usePersona(page, "ws-assignee-b");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/drafts/2");
  await expect(page.getByRole("button", { name: "Nộp bài", exact: true })).toBeDisabled();
  const blocker = page.getByRole("button", { name: /Chưa thể xuất bản cuối/ });
  await blocker.click();
  await expect(page.getByRole("list", { name: "Lỗi cần xử lý trước khi xuất bản cuối" })).toBeVisible();
  const amount = page.locator('[data-field-key="kinh_phi_du_kien"] input');
  await expect(amount).toBeFocused();
  await expect(page.getByRole("button", { name: "Tải DOCX bản nháp" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Tải DOCX bản cuối" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Kiểm tra ngữ nghĩa (AI)" })).toHaveCount(0);
  await amount.fill("12000000");
  await page.locator('[data-field-key="de_xuat_lanh_dao"] .doc-rich-editor-content[contenteditable]').fill("Trình lãnh đạo phê duyệt.");
  const submit = page.getByRole("button", { name: "Nộp bài", exact: true });
  await expect(submit).toBeEnabled();
  await submit.focus();
  await page.keyboard.press("Enter");
  const confirm = page.getByRole("dialog", { name: "Xác nhận nộp bài" });
  const cancel = confirm.getByRole("button", { name: "Hủy", exact: true });
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(confirm.getByRole("button", { name: "Xác nhận nộp" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(submit).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

for (const viewport of [{ width: 1360, height: 900 }, { width: 390, height: 844 }]) {
  test(`DOCX preview keeps its review position and Test Mode focus at ${viewport.width}px`, async ({ page }) => {
    await usePersona(page, "ws-assignee-b");
    await page.setViewportSize(viewport);
    await page.goto("/app/forms/new");
    await page.getByRole("button", { name: /Tạo từ thể thức/ }).click();
    await expect(page.getByLabel("Thể thức", { exact: true })).toHaveValue("");
    await expect(page.getByRole("option", { name: "Chọn thể thức", exact: true })).toBeAttached();
    await page.getByRole("button", { name: /Tải.*DOCX/ }).first().click();
    await page.getByLabel("Chọn tệp DOCX", { exact: true }).setInputFiles(DOCX_SAMPLE);
    await expect(page).toHaveURL(/\/app\/forms\/\d+$/);
    await expect(page.getByText(/Còn \d+ trường chờ duyệt/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Xuất bản Mẫu biểu" })).toBeDisabled();
    const preview = page.locator(".doc-authoring-grid .doc-source-preview");
    const field = page.locator(".doc-field-row").first();
    await expect(preview.locator("xpath=preceding-sibling::*[1]")).toHaveClass(/doc-fields-panel/);
    const before = await preview.boundingBox();
    await field.click();
    await expect(preview.locator("xpath=preceding-sibling::*[1]")).toHaveClass(/doc-field-editor/);
    expect((await preview.boundingBox())?.x).toBeCloseTo(before!.x, 0);
    const backToFields = page.locator(".doc-field-editor").getByRole("button", { name: "Danh sách trường" });
    await expect(preview.getByRole("button", { name: "Danh sách trường" })).toHaveCount(0);
    await backToFields.press("Enter");
    await expect(field).toBeFocused();
    await expect(preview.locator("xpath=preceding-sibling::*[1]")).toHaveClass(/doc-fields-panel/);
    const testButton = page.getByRole("button", { name: "Chế độ test", exact: true });
    await testButton.click();
    const drawer = page.getByRole("dialog", { name: "Chế độ test" });
    const close = drawer.getByRole("button", { name: "Đóng chế độ test" });
    await expect(close).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(drawer.getByRole("button", { name: "Tải DOCX test-fill" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(testButton).toBeFocused();
  });
}

test("Task tabs support arrow keys and Inbox keeps its current-page indicator", async ({ page }) => {
  await usePersona(page, "ws-assignee-a");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/tasks/1");
  await expect(page.getByRole("link", { name: "Mở bản nháp", exact: true })).toHaveCount(1);
  const overview = page.getByRole("tab", { name: "Tổng quan" });
  await overview.focus();
  await page.keyboard.press("ArrowRight");
  const submissions = page.getByRole("tab", { name: "Bài nộp", exact: true });
  await expect(submissions).toBeFocused();
  await expect(submissions).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Bài nộp" })).toBeVisible();
  await page.keyboard.press("Home");
  await expect(overview).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.goto("/app/inbox");
  await expect(page.getByRole("button", { name: "Thông báo", exact: true })).toHaveAttribute("aria-current", "page");
});

test("coordinator filtering uses the assigner ID when two cards have the same display name", async ({ page }) => {
  const uid = "ws-assigner";
  await usePersona(page, uid);
  const response = await page.request.get(`${API}/api/auth/me`, { headers: { Authorization: `Bearer dev:${uid}` } });
  await expect(response).toBeOK();
  const user = await response.json() as AuthUser;
  await page.route(/\/api\/workspaces\/\d+\/tasks\?.*limit=50/, async (route) => {
    const real = await route.fetch();
    const pageData = await real.json() as { items: TaskCardItem[]; next_cursor: string | null };
    const ownTask = pageData.items.find((item) => item.assigner_id === user.id);
    if (ownTask) {
      pageData.items.push({
        ...ownTask,
        id: 9999,
        title: "Việc của người giao trùng tên",
        assigner_id: user.id + 1000,
      });
    }
    await route.fulfill({ response: real, json: pageData });
  });
  await page.goto("/app/tasks");
  await page.getByRole("tab", { name: "Tôi đã giao / Điều phối" }).click();
  await expect(page.getByRole("link", { name: "Lập tờ trình kinh phí MHX", exact: true })).toBeVisible();
  const other = page.getByRole("link", { name: "Việc của người giao trùng tên" });
  await expect(other).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Chỉ việc do tôi giao" }).uncheck();
  await expect(other).toBeVisible();
  await expect(page.getByRole("row").filter({ has: other })).not.toContainText("Tôi giao");
});

test("the older Subtask snapshot uses its own editable field label", async ({ page }) => {
  await usePersona(page, "ws-assignee-a");
  await page.goto("/app/tasks/2/submissions/1");
  const snapshot = page.getByRole("region", { name: "Giá trị các trường đã chụp" });
  await expect(snapshot).toContainText("Kinh phí dự kiến");
  await expect(snapshot).not.toContainText("Tên chương trình");
  await expect(snapshot).not.toContainText("kinh_phi_du_kien");
});
