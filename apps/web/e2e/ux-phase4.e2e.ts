import { expect, test, type Page } from "@playwright/test";

async function openOverview(page: Page, uid = "ws-outsider") {
  await page.addInitScript((value) => localStorage.setItem("docfill.dev_persona_uid", value), uid);
  await page.goto("/app/overview");
}

test("an empty account can start creating a Template or focus the personal DOCX action", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openOverview(page);
  const starter = page.getByRole("navigation", { name: "Bắt đầu với DocFill" });
  await expect(starter.getByRole("link")).toHaveCount(3);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await starter.getByRole("link", { name: "Tạo Mẫu biểu", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/forms\/new$/);
  await page.getByRole("button", { name: /Tạo từ thể thức/ }).click();
  await expect(page.getByLabel("Thể thức", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "← Tổng quan" }).click();
  await expect(page).toHaveURL(/\/app\/overview$/);

  await starter.getByRole("link", { name: "Soạn văn bản cá nhân" }).click();
  await expect(page).toHaveURL(/\/app\/forms#them-tai-lieu-ca-nhan$/);
  const upload = page.getByRole("button", { name: /Thêm tài liệu/ });
  await expect(upload).toBeFocused();
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  expect((await chooser).isMultiple()).toBe(false);
  await page.goBack();
  await expect(starter).toBeVisible();
});

test("an account with activity keeps its work queue instead of the starter actions", async ({ page }) => {
  await openOverview(page, "ws-assignee-a");
  await expect(page.getByRole("region", { name: "Hàng chờ xử lý" })).toContainText("Lập tờ trình kinh phí MHX");
  await expect(page.getByRole("navigation", { name: "Bắt đầu với DocFill" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Giao việc mới", exact: true })).toBeVisible();
});

test("a failing Template check keeps the ordinary Overview until retry succeeds", async ({ page }) => {
  let finishRequest!: () => void;
  const intercepted = new Promise<void>((resolve) => { finishRequest = resolve; });
  await page.route(/\/api\/templates$/, async (route) => {
    await intercepted;
    await route.fulfill({ status: 503, json: { detail: "Tạm thời không tải được Mẫu biểu." } });
  }, { times: 1 });
  await openOverview(page);
  await expect(page.getByText("Chưa có công việc nào được giao cho bạn.")).toBeVisible();
  const starter = page.getByRole("navigation", { name: "Bắt đầu với DocFill" });
  await expect(starter).toHaveCount(0);
  finishRequest();
  const alert = page.getByRole("alert").filter({ hasText: "Chưa kiểm tra được các mẫu biểu và tài liệu đang chuẩn bị." });
  await expect(alert).toBeVisible();
  await expect(starter).toHaveCount(0);
  await alert.getByRole("button", { name: "Thử lại", exact: true }).click();
  await expect(starter).toBeVisible();
});

test("legacy bookmarks keep their destinations, queries and fragments", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("docfill.dev_persona_uid", "ws-assignee-a"));
  const aliases = [
    ["/library", "/app/forms"],
    ["/templates/new", "/app/forms/new"],
    ["/templates/import", "/app/forms/new"],
    ["/templates/1", "/app/forms/1"],
    ["/drafts/1", "/app/drafts/1"],
    ["/app/forms/extract", "/app/forms/new"],
    ["/app/forms/config", "/app/forms"],
    ["/app/forms/checklist", "/app/forms"],
    ["/app/forms/finalize", "/app/forms"],
    ["/app/tasks/fill", "/app/tasks"],
    ["/app/tasks/check", "/app/tasks"],
    ["/app/tasks/export", "/app/tasks"],
    ["/app/team", "/app/workspaces"],
    ["/app/workspace", "/app/workspaces"],
  ];
  for (const [alias, target] of aliases) {
    const suffix = "?from=bookmark#phan-cu";
    await page.goto(alias + suffix);
    await expect(page).toHaveURL((url) => url.pathname + url.search + url.hash === target + suffix);
  }
  await page.goto("/app/khong-ton-tai");
  await expect(page).toHaveURL(/\/app\/overview$/);
  await page.goto("/khong-ton-tai");
  await expect(page).toHaveURL(/\/app\/forms\/new$/);
});

test("the starter Workspace action focuses the name and reaches the new Workspace", async ({ page }) => {
  await openOverview(page);
  await page.getByRole("link", { name: "Lập Không gian làm việc" }).click();
  await expect(page).toHaveURL(/\/app\/workspaces#tao-khong-gian-lam-viec$/);
  const name = page.getByRole("textbox", { name: "Tên không gian làm việc mới" });
  await expect(name).toBeFocused();
  await name.fill("Nhóm thử UX Đợt 4");
  await page.getByRole("form", { name: "Tạo không gian làm việc" }).getByRole("button", { name: "Tạo", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/workspaces\/\d+$/);
  await expect(page.getByRole("region", { name: "Không gian làm việc" })).toContainText("Nhóm thử UX Đợt 4");
});
