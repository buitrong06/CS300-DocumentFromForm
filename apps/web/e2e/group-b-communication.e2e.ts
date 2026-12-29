import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * E2E coverage for Group B communication flows (Workspaces, Tasks/Progress,
 * Submissions, Two-Channel Discussion, Subtasks) against e2e/seed_api.py.
 * Runs serially after apply-inbox.e2e.ts on the shared seeded database.
 */
test.describe.configure({ mode: "serial" });

async function openAs(browser: Browser, uid: string, path: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  await context.addInitScript((value) => {
    window.localStorage.setItem("docfill.dev_persona_uid", value);
  }, uid);
  const page = await context.newPage();
  await page.goto(path);
  return page;
}

test.describe("Workspaces & Members", () => {
  test("admin creates a workspace and manages its members tab", async ({ browser }) => {
    const page = await openAs(browser, "ws-admin", "/app/workspaces");
    await expect(page.getByRole("link", { name: "Ban Tổ chức" })).toBeVisible();

    await page.getByLabel("Tên không gian làm việc mới").fill("Nhóm Truyền thông E2E");
    await page.getByRole("button", { name: "Tạo", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/workspaces\/\d+$/);
    await expect(page.getByRole("heading", { name: "Chi tiết Workspace" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Đường dẫn điều hướng" })).toContainText(
      "Nhóm Truyền thông E2E",
    );

    await page.getByRole("tab", { name: "Thành viên" }).click();
    await expect(page.getByRole("tab", { name: "Thành viên" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("region", { name: "Thành viên", exact: true })).toContainText("Admin An");
    await page.context().close();
  });

  test("outsider cannot view a private workspace", async ({ browser }) => {
    const page = await openAs(browser, "ws-outsider", "/app/workspaces/1");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ban Tổ chức" })).toHaveCount(0);
    await page.context().close();
  });
});

test.describe("UC-B02 My Tasks", () => {
  test("UC-B02 assignee finds task in My Tasks and sees their assignment", async ({ browser }) => {
    const page = await openAs(browser, "ws-assignee-a", "/app/tasks");
    const taskLink = page.getByRole("link", { name: "Lập tờ trình kinh phí MHX" });
    await expect(taskLink).toBeVisible();
    await taskLink.click();

    await expect(page).toHaveURL(/\/app\/tasks\/1$/);
    await expect(page.getByRole("heading", { name: "Phân công của tôi" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Mở bản nháp" })).toBeVisible();
    await page.context().close();
  });

});

test.describe("UC-B08 Tasks, Progress & Admin Privacy", () => {
  test("UC-B08 assigner sees progress for both recipients", async ({ browser }) => {
    const page = await openAs(browser, "ws-assigner", "/app/tasks/1");
    const section = page.getByRole("region", { name: "Chi tiết công việc" });
    await expect(section.getByRole("heading", { name: "Tiến độ thực hiện" })).toBeVisible();
    await expect(section.getByText("Phó ban Chi", { exact: true })).toBeVisible();
    await expect(section.getByText("Phó ban Khánh", { exact: true })).toBeVisible();
    await expect(section.getByRole("heading", { name: "Phân công của tôi" })).toHaveCount(0);
    await page.context().close();
  });

  test("UC-B08 non-participating admin sees progress/cancel only (DEC-026)", async ({ browser }) => {
    const page = await openAs(browser, "ws-admin", "/app/tasks/1");
    await expect(page.getByRole("heading", { name: "Tiến độ thực hiện" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Hủy công việc" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Bài nộp" })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Thảo luận" })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Tích hợp kết quả" })).toHaveCount(0);
    await page.context().close();
  });
});

test.describe("UC-B05 Submissions History", () => {
  test("UC-B05 assigner inspects recipient submission snapshot", async ({ browser }) => {
    const page = await openAs(browser, "ws-assigner", "/app/tasks/1?tab=submissions");
    await page.getByLabel("Người nhận:").selectOption("2");
    const subLink = page.getByRole("link", { name: "SUB-ROOT-0001" });
    await expect(subLink).toBeVisible();
    await subLink.click();

    await expect(page).toHaveURL(/\/app\/tasks\/1\/submissions\/\d+$/);
    await expect(page.getByRole("heading", { name: "SUB-ROOT-0001" })).toBeVisible();
    await expect(page.getByText("11000000")).toBeVisible();
    await page.context().close();
  });

  test("UC-B05 outsider cannot open a subtask submission", async ({ browser }) => {
    const page = await openAs(browser, "ws-outsider", "/app/tasks/2/submissions/2");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("heading", { name: "SUB-2026-0002" })).toHaveCount(0);
    await page.context().close();
  });
});

test.describe("UC-B07 Two-Channel Task Discussion", () => {
  test("UC-B07 shared and private channels isolate messages between siblings", async ({ browser }) => {
    const assignerPage = await openAs(browser, "ws-assigner", "/app/tasks/1?tab=discussion");
    await assignerPage.getByRole("textbox", { name: "Bình luận" }).fill("Thông báo chung E2E");
    await assignerPage.getByRole("button", { name: "Gửi bình luận" }).click();
    await expect(assignerPage.getByText("Thông báo chung E2E")).toBeVisible();

    await assignerPage.locator("select.dsc-channel-select").selectOption("1");
    await expect(assignerPage).toHaveURL(/assignmentId=1/);
    await assignerPage.getByRole("textbox", { name: "Bình luận" }).fill("Tin riêng cho Chi E2E");
    await assignerPage.getByRole("button", { name: "Gửi bình luận" }).click();
    await expect(assignerPage.getByText("Tin riêng cho Chi E2E")).toBeVisible();
    await assignerPage.context().close();

    const chiPage = await openAs(browser, "ws-assignee-a", "/app/tasks/1?tab=discussion&assignmentId=1");
    await expect(chiPage.getByText("Tin riêng cho Chi E2E")).toBeVisible();
    await chiPage.context().close();

    const khanhPage = await openAs(browser, "ws-assignee-b", "/app/tasks/1?tab=discussion&assignmentId=1");
    await expect(khanhPage.getByRole("alert")).toBeVisible();
    await expect(khanhPage.getByText("Tin riêng cho Chi E2E")).toHaveCount(0);
    await khanhPage.context().close();
  });
});

test.describe("UC-B03 Subtasks Delegation", () => {
  test("UC-B03 parent assignee previews overlap warning and creates a cross-workspace subtask", async ({
    browser,
  }) => {
    const page = await openAs(browser, "ws-assignee-a", "/app/tasks/1?tab=subtasks");
    await expect(page.getByText("Tính mục kinh phí dự kiến")).toBeVisible();

    await page.getByRole("button", { name: "Tạo việc con" }).click();
    await page.getByLabel("Tiêu đề việc con").fill("Rà soát kinh phí E2E");
    await page.getByLabel("Thành viên Dũng").check();
    await page.getByLabel("Quyền trường Kinh phí dự kiến").selectOption("editable");

    // Live non-blocking warning against active sibling subtask
    await expect(page.getByRole("status")).toContainText("đang trùng với việc con");

    await page.getByRole("button", { name: "Xác nhận tạo việc con" }).click();
    await expect(page).toHaveURL(/\/app\/tasks\/\d+$/);
    await expect(page.getByRole("heading", { name: "Rà soát kinh phí E2E" })).toBeVisible();
    await page.context().close();
  });
});
