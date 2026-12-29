import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

const ROOT_TASK = "Lập tờ trình kinh phí MHX";
const SUPERIOR_WORKSPACE = "Ban Tổ chức";

test("UC-B02 an assignee can open their live draft directly from the mobile task card", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("docfill.dev_persona_uid", "ws-assignee-a"));
  await page.goto("/app/tasks");

  const card = page.getByRole("row").filter({
    has: page.getByRole("link", { name: ROOT_TASK, exact: true }),
  });
  await expect(card).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await card.getByRole("link", { name: "Mở bản nháp" }).click();
  await expect(page).toHaveURL(/\/app\/drafts\/1$/);
});

test("a Workspace task keeps its back link when switching tabs on mobile", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("docfill.dev_persona_uid", "ws-assigner"));
  await page.goto("/app/workspaces");
  await page.getByRole("link", { name: SUPERIOR_WORKSPACE, exact: true }).click();

  await page.getByRole("tab", { name: "Tổng quan", exact: true }).click();
  const overview = page.getByRole("region", { name: "Tổng quan Workspace" });
  await overview.getByRole("link", { name: ROOT_TASK, exact: true }).click();
  await page.getByRole("tab", { name: "Bài nộp" }).click();

  await expect(page.getByRole("region", { name: "Lịch sử bài nộp" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole("link", { name: `← ${SUPERIOR_WORKSPACE}`, exact: true }).click();
  await expect(page).toHaveURL(/\/app\/workspaces\/\d+$/);
  await expect(page.getByRole("tab", { name: "Tổng quan", exact: true })).toHaveAttribute("aria-selected", "true");
});
