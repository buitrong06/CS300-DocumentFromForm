import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

const ROOT_TASK = "Lập tờ trình kinh phí MHX";
const SUPERIOR_WORKSPACE = "Ban Tổ chức";

test("an assignee can open their live draft directly from the mobile task list", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("docfill.dev_persona_uid", "ws-assignee-a"));
  await page.goto("/app/tasks");

  const row = page.getByRole("row").filter({
    has: page.getByRole("link", { name: ROOT_TASK, exact: true }),
  });
  await expect(row).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await row.getByRole("link", { name: "Mở bản nháp" }).click();
  await expect(page).toHaveURL(/\/app\/drafts\/1$/);
});

test("a Workspace task keeps its back link when switching tabs on mobile", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("docfill.dev_persona_uid", "ws-assigner"));
  await page.goto("/app/workspaces");
  await page.getByRole("link", { name: SUPERIOR_WORKSPACE, exact: true }).click();

  await page.getByRole("tab", { name: "Công việc", exact: true }).click();
  await page.getByRole("tabpanel").getByRole("link", { name: ROOT_TASK, exact: true }).click();
  await page.getByRole("tab", { name: "Bài nộp" }).click();

  await expect(page.getByRole("region", { name: "Lịch sử bài nộp" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole("link", { name: `← ${SUPERIOR_WORKSPACE}`, exact: true }).click();
  await expect(page).toHaveURL(/\/app\/workspaces\/\d+\?tab=tasks$/);
  await expect(page.getByRole("tab", { name: "Công việc", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("the mobile draft blocks browser Back while an edit is still unsaved", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("docfill.dev_persona_uid", "ws-assignee-a"));
  await page.goto("/app/tasks");
  const row = page.getByRole("row").filter({
    has: page.getByRole("link", { name: ROOT_TASK, exact: true }),
  });
  await row.getByRole("link", { name: "Mở bản nháp" }).click();
  const title = page.getByRole("textbox", { name: /Tên chương trình/ });
  // Trigger the history traversal in the same browser task as the input change.
  await title.evaluate((input: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Thay đổi chưa lưu");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    window.history.back();
  });
  const dialog = page.getByRole("dialog", { name: "Rời bản nháp?" });
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/app\/drafts\/1$/);
  await expect(title).toHaveValue("Thay đổi chưa lưu");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await dialog.getByRole("button", { name: "Rời đi và bỏ thay đổi" }).click();
  await expect(page).toHaveURL(/\/app\/tasks$/);
});

test("the data router preserves the dev entry and legacy Draft search and hash", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("docfill.dev_persona_uid", "ws-assignee-a"));
  await page.goto("/");
  await expect(page).toHaveURL(/\/app\/forms\/new$/);
  await page.getByRole("link", { name: "← Thư viện tài liệu" }).click();
  await expect(page).toHaveURL(/\/app\/forms$/);

  await page.goto("/drafts/1?from=legacy#note");
  await expect(page).toHaveURL(/\/app\/drafts\/1\?from=legacy#note$/);
  await expect(page.getByRole("heading", { name: "Nháp của Chi" })).toBeVisible();
});

test("the revision KPI opens a URL-backed filter that can be cleared and restored", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("docfill.dev_persona_uid", "ws-assignee-a"));
  await page.goto("/app/overview");
  const revision = page.getByRole("region", { name: "Số liệu nhanh" }).getByRole("link", { name: /Cần sửa/ });
  const request = page.waitForRequest((candidate) => {
    const url = new URL(candidate.url());
    return url.pathname === "/api/me/assignments" && url.searchParams.get("status") === "revision_needed";
  });
  await revision.click();
  await request;
  await expect(page).toHaveURL(/\/app\/tasks\?status=revision_needed$/);
  const filter = page.getByRole("combobox", { name: "Lọc theo trạng thái" });
  await expect(filter).toHaveValue("revision_needed");
  await page.getByRole("button", { name: "Xóa lọc" }).click();
  await expect(page).toHaveURL(/\/app\/tasks$/);
  await page.evaluate(() => window.history.back());
  await expect(filter).toHaveValue("revision_needed");
});
