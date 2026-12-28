import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { Client } from "pg";

/**
 * UC-B06 manual Apply + in-app Inbox, driven through the real UI, API and PostgreSQL.
 * The data comes from e2e/seed_api.py (ids are stable because the schema is recreated):
 *   Task 1 = Root Task (assigner Bình, assignees Chi + Khánh), Task 2 = Chi's Subtask,
 *   Draft 1 = Chi's draft (v2, kinh_phi_du_kien=10000000), Draft 3 = Bình's personal draft.
 * The Parent Assignee scenarios share draft state and run serially.
 */
const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql://docfill:docfill@127.0.0.1:55432/docfill_e2e";
const API = `http://127.0.0.1:${process.env.E2E_API_PORT ?? "8000"}`;
const APPLY_BUTTON = "Áp dụng vào bản nháp";

let db: Client;

test.beforeAll(async () => {
  db = new Client({ connectionString: DATABASE_URL });
  await db.connect();
});

test.afterAll(async () => {
  await db.end();
});

async function scalar(sql: string): Promise<string> {
  const result = await db.query(sql);
  return String(Object.values(result.rows[0] ?? {})[0]);
}

async function openAs(browser: Browser, uid: string, path: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  await context.addInitScript((value) => {
    window.localStorage.setItem("docfill.dev_persona_uid", value);
  }, uid);
  const page = await context.newPage();
  await page.goto(path);
  return page;
}

function moneyCard(page: Page): Locator {
  return page.getByRole("article", { name: "Trường Kinh phí dự kiến" });
}

test.describe("Apply — Parent Assignee", () => {
  test.describe.configure({ mode: "serial" });
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await openAs(browser, "ws-assignee-a", "/app/tasks/1?tab=apply");
  });
  test.afterAll(async () => {
    await page.context().close();
  });

  test("shows current vs incoming value and only approved, in-scope sources", async () => {
    const card = moneyCard(page);
    await expect(card.getByTestId("current-value")).toHaveText("10000000");
    await expect(card.getByTestId("incoming-value")).toHaveText("15000000");
    await expect(card).toContainText("SUB-2026-0002");
    await expect(card).not.toContainText("SUB-2026-0001"); // revision_requested
    await expect(page.getByText("Đề xuất trình lãnh đạo")).toHaveCount(0); // hidden field
  });

  test("overwrite needs an explicit confirmation", async () => {
    const card = moneyCard(page);
    const apply = card.getByRole("button", { name: APPLY_BUTTON });
    await expect(apply).toBeDisabled();
    await card.getByLabel(/xác nhận ghi đè/).check();
    await expect(apply).toBeEnabled();
  });

  test("a stale draft version is refused (409), nothing is written, the form reloads", async () => {
    await db.query("update document_drafts set version = version + 1 where id = 1"); // concurrent edit
    const card = moneyCard(page);
    await card.getByRole("button", { name: APPLY_BUTTON }).click();
    await expect(page.locator(".app-toast-title-text", { hasText: "Xung đột phiên bản." })).toBeVisible();
    expect(await scalar("select count(*) from field_apply_logs")).toBe("0");
    expect(await scalar("select field_values->>'kinh_phi_du_kien' from document_drafts where id = 1")).toBe("10000000");
    await expect(page.getByText("Bản nháp đích: bản nháp của bạn cho công việc này (v3).")).toBeVisible();
    await expect(card.getByLabel(/xác nhận ghi đè/)).not.toBeChecked();
  });

  test("retrying applies one field with provenance in a single step", async () => {
    const card = moneyCard(page);
    await card.getByLabel(/xác nhận ghi đè/).check();
    await card.getByRole("button", { name: APPLY_BUTTON }).click();
    await expect(page.locator(".app-toast-title-text", { hasText: "phiên bản 4" })).toBeVisible();

    expect(await scalar("select version from document_drafts where id = 1")).toBe("4");
    expect(await scalar("select field_values->>'kinh_phi_du_kien' from document_drafts where id = 1")).toBe("15000000");
    expect(await scalar("select field_values->>'ten_chuong_trinh' from document_drafts where id = 1")).toBe("Chiến dịch MHX 2026");
    expect(await scalar("select count(*) from field_apply_logs")).toBe("1");
    expect(await scalar("select count(*) from field_apply_sources")).toBe("1");
    expect(await scalar("select apply_mode from field_apply_logs")).toBe("direct");
    expect(await scalar("select value_before::text || ' -> ' || value_after::text from field_apply_logs")).toBe('"10000000" -> "15000000"');
    // Sources and the delegated Assignment are never mutated by Apply.
    expect(await scalar("select status from task_assignments where id = 3")).toBe("approved");
    expect(await scalar("select count(*) from submissions")).toBe("3");
    await expect(card.getByTestId("current-value")).toHaveText("15000000");
  });

  test("combine mode pre-fills an editable final text and logs apply_mode=combine", async () => {
    await page.reload();
    const card = moneyCard(page);
    await card.getByLabel("Kết hợp nhiều nguồn").check();
    const editor = card.getByLabel("Nội dung cuối cùng");
    await expect(editor).toHaveValue(/15000000/);
    await editor.fill("17500000");
    await expect(card.getByTestId("incoming-value")).toHaveText("17500000");
    await card.getByLabel(/xác nhận ghi đè/).check();
    await card.getByRole("button", { name: APPLY_BUTTON }).click();
    await expect(page.locator(".app-toast-title-text").first()).toBeVisible();
    expect(await scalar("select field_values->>'kinh_phi_du_kien' from document_drafts where id = 1")).toBe("17500000");
    expect(await scalar("select apply_mode from field_apply_logs order by id desc limit 1")).toBe("combine");
    expect(await scalar("select version from document_drafts where id = 1")).toBe("5");
  });

  test("an invalid money value is rejected with a readable error and the draft is unchanged", async () => {
    await page.reload();
    const card = moneyCard(page);
    await card.getByLabel("Viết lại").check();
    await card.getByLabel("Nội dung cuối cùng").fill("không phải số tiền");
    await card.getByLabel(/xác nhận ghi đè/).check();
    await card.getByRole("button", { name: APPLY_BUTTON }).click();
    await expect(page.locator(".app-toast-title-text", { hasText: "Không thể áp dụng." })).toBeVisible();
    expect(await scalar("select version from document_drafts where id = 1")).toBe("5");
  });

  test("a stale editor keeps a remotely applied value in an untouched field after retrying", async () => {
    const editor = await page.context().newPage();
    try {
      const source = new URL("/app/drafts/1", page.url());
      await editor.goto(source.href);
      const budget = editor.getByRole("textbox", { name: /Kinh phí dự kiến/ });
      await expect(budget).toHaveValue("17500000");

      await page.reload();
      const card = moneyCard(page);
      await card.getByLabel(/xác nhận ghi đè/).check();
      await card.getByRole("button", { name: APPLY_BUTTON }).click();
      await expect(page.locator(".app-toast-title-text", { hasText: "phiên bản 6" })).toBeVisible();

      const title = editor.getByRole("textbox", { name: /Tên chương trình/ });
      await title.fill("Chiến dịch MHX đã chỉnh sửa");
      await editor.getByRole("button", { name: "Lưu ngay" }).click();
      await editor.getByRole("button", { name: "Tải phiên bản mới" }).click();
      await expect(title).toHaveValue("Chiến dịch MHX đã chỉnh sửa");
      await expect(budget).toHaveValue("15000000");
      await editor.getByRole("button", { name: "Lưu thay đổi của tôi" }).click();
      await expect(editor.getByText("Đã tự động lưu")).toBeVisible();
      expect(await scalar("select field_values->>'ten_chuong_trinh' from document_drafts where id = 1"))
        .toBe("Chiến dịch MHX đã chỉnh sửa");
      expect(await scalar("select field_values->>'kinh_phi_du_kien' from document_drafts where id = 1"))
        .toBe("15000000");
      await page.getByRole("link", { name: "Mở bản nháp đích" }).click();
      await expect(page).toHaveURL(/\/app\/drafts\/1$/);
      await expect(page.getByRole("textbox", { name: /Kinh phí dự kiến/ })).toHaveValue("15000000");
      await page.getByRole("link", { name: /Về tích hợp kết quả/ }).click();
      await expect(page).toHaveURL(/\/app\/tasks\/1\?tab=apply$/);
    } finally {
      await editor.close();
    }
  });
});

test.describe("Apply — Root Assigner and outsiders", () => {
  test("Root Assigner picks a personal draft first, then applies a root-task source", async ({ browser }) => {
    const page = await openAs(browser, "ws-assigner", "/app/tasks/1?tab=apply");
    const picker = page.locator("section[aria-label='Tích hợp kết quả'] select");
    await expect(picker).toBeVisible();
    await expect(page.getByText("Giá trị hiện tại")).toHaveCount(0);

    await picker.selectOption({ index: 1 });
    const card = moneyCard(page);
    await expect(card.getByTestId("current-value")).toHaveText("9000000");
    await expect(card).toContainText("SUB-ROOT-0001");
    await expect(card).not.toContainText("SUB-2026-0002"); // a Subtask result is not a root source

    await card.getByLabel(/xác nhận ghi đè/).check();
    await card.getByRole("button", { name: APPLY_BUTTON }).click();
    await expect(page.locator(".app-toast-title-text").first()).toBeVisible();
    expect(await scalar("select field_values->>'kinh_phi_du_kien' from document_drafts where id = 3")).toBe("11000000");
    expect(await scalar("select version from document_drafts where id = 3")).toBe("2");
    await page.getByRole("link", { name: "Mở bản nháp đích" }).click();
    await expect(page).toHaveURL(/\/app\/drafts\/3$/);
    await expect(page.getByRole("textbox", { name: /Kinh phí dự kiến/ })).toHaveValue("11000000");
    await page.getByRole("link", { name: /Về tích hợp kết quả/ }).click();
    await expect(page).toHaveURL(/\/app\/tasks\/1\?tab=apply&targetDraftId=3$/);
    await expect(picker).toHaveValue("3");
    await page.context().close();
  });

  test("an outsider gets an error and no data", async ({ browser }) => {
    const page = await openAs(browser, "ws-outsider", "/app/tasks/1?tab=apply");
    await expect(page.getByRole("alert")).toHaveText("Không tìm thấy công việc.");
    await expect(page.getByRole("tab", { name: "Tích hợp kết quả" })).toHaveCount(0);
    await expect(page.getByText("Giá trị hiện tại")).toHaveCount(0);
    await expect(page.getByText("15000000")).toHaveCount(0);
    const response = await page.request.get(`${API}/api/tasks/1/apply-options`, {
      headers: { Authorization: "Bearer dev:ws-outsider" },
    });
    expect(response.status()).toBe(404);
    await page.context().close();
  });
});

test.describe("Inbox", () => {
  test("pages with 'Tải thêm', has no read state and hides a sibling's private comment", async ({ browser }) => {
    const page = await openAs(browser, "ws-assignee-a", "/app/inbox");
    const inbox = page.getByRole("region", { name: "Thông báo" });
    const items = inbox.getByRole("listitem");
    await expect(items).toHaveCount(25);

    await inbox.getByRole("button", { name: "Tải thêm" }).click();
    await expect(items).toHaveCount(36); // the whole feed, appended to the first page
    await expect(inbox.getByRole("button", { name: "Tải thêm" })).toHaveCount(0);

    await expect(page.getByText(/đã đọc|chưa đọc/i)).toHaveCount(0);
    await expect(page.getByText("Khánh đã nhắn riêng")).toHaveCount(0);

    await inbox.getByRole("link").first().click();
    await expect(page).toHaveURL(/\/app\/tasks\/1/);
    await page.context().close();
  });

  test("an outsider sees an empty Inbox", async ({ browser }) => {
    const page = await openAs(browser, "ws-outsider", "/app/inbox");
    const inbox = page.getByRole("region", { name: "Thông báo" });
    await expect(inbox.getByText("Chưa có thông báo nào dành cho bạn.")).toBeVisible();
    await expect(inbox.getByRole("listitem")).toHaveCount(0);
    await page.context().close();
  });

  test("a non-participating admin is not a recipient of Submission, review or comment events", async ({ browser }) => {
    const page = await openAs(browser, "ws-admin", "/app/inbox");
    const inbox = page.getByRole("region", { name: "Thông báo" });
    await expect(inbox.getByText("Chưa có thông báo nào dành cho bạn.")).toBeVisible();
    const response = await page.request.get(`${API}/api/me/notifications?limit=100`, {
      headers: { Authorization: "Bearer dev:ws-admin" },
    });
    const body = (await response.json()) as { items: unknown[] };
    expect(body.items).toEqual([]);
    await page.context().close();
  });
});

test.describe("Workflow regressions", () => {
  test("the Overview action creates a Task in an eligible Workspace", async ({ browser }) => {
    const page = await openAs(browser, "ws-assigner", "/app/overview");
    try {
      await page.getByRole("link", { name: "Giao việc mới" }).click();
      await page.getByRole("link", { name: "Ban Tổ chức", exact: true }).click();
      await page.getByLabel("Mẫu tài liệu (đã xuất bản)").selectOption({ label: "Tờ trình kinh phí" });
      await page.getByLabel("Tiêu đề công việc").fill("Giao việc từ Tổng quan");
      await page.getByRole("checkbox", { name: /Phó ban Chi/ }).check();
      await page.getByRole("button", { name: "Giao việc", exact: true }).click();
      await expect(page).toHaveURL(/\/app\/tasks\/\d+$/);
      await expect(page.getByRole("heading", { name: "Giao việc từ Tổng quan" })).toBeVisible();
      await expect(page.getByText("Phó ban Chi", { exact: true })).toBeVisible();
    } finally {
      await page.context().close();
    }
  });

  test("scoped Subtask Submit does not send an older Draft when saving fails", async ({ browser }) => {
    const parent = await openAs(browser, "ws-assignee-a", "/app/tasks/1?tab=subtasks");
    try {
      await parent.getByRole("button", { name: "Tạo việc con", exact: true }).click();
      await parent.getByLabel("Không gian làm việc đích").selectOption({ label: "Đội Kinh phí" });
      await parent.getByLabel("Tiêu đề việc con").fill("Kiểm thử nộp việc con");
      await parent.getByRole("checkbox", { name: /Thành viên Dũng/ }).check();
      const scope = parent.getByRole("group", { name: "Phạm vi trường dữ liệu" });
      await expect(scope).toContainText("Chỉ xem tham khảo");
      await expect(scope).not.toContainText("kinh_phi_du_kien");
      await parent.getByLabel("Quyền trường Kinh phí dự kiến").selectOption("editable");
      await parent.getByLabel("Quyền trường Tên chương trình").selectOption("readonly");
      await parent.getByRole("button", { name: "Xác nhận tạo việc con" }).click();
      await expect(parent.getByRole("heading", { name: "Kiểm thử nộp việc con" })).toBeVisible();

      const child = await openAs(browser, "ws-subtask-user", parent.url());
      try {
        await child.getByRole("link", { name: "Mở bản nháp" }).click();
        await expect(child.getByLabel(/Tên chương trình/)).toBeDisabled();
        await expect(child.getByLabel(/Đề xuất trình lãnh đạo/)).toHaveCount(0);
        const amount = child.getByLabel(/Kinh phí dự kiến/);
        const submit = child.getByRole("button", { name: "Nộp bài", exact: true });
        await expect(submit).toBeDisabled();
        await amount.fill("12000000");
        await child.getByRole("button", { name: "Lưu ngay" }).click();
        await expect(submit).toBeEnabled();

        let submissionRequests = 0;
        child.on("request", (request) => {
          if (request.method() === "POST" && request.url() === `${API}/api/submissions`) submissionRequests++;
        });
        await child.route("**/api/drafts/*", (route) => route.request().method() === "PUT"
          ? route.fulfill({ status: 503, json: { detail: "Synthetic save failure" } })
          : route.continue());
        await amount.fill("13000000");
        await submit.click();
        const confirmation = child.getByRole("dialog", { name: "Xác nhận nộp bài" });
        await expect(confirmation).toContainText("Phạm vi nộp: Kinh phí dự kiến.");
        await expect(confirmation).not.toContainText("Tên chương trình");
        await child.getByRole("button", { name: "Xác nhận nộp", exact: true }).click();
        await expect(child.getByRole("dialog").getByRole("alert")).toContainText("Không thể lưu bản nháp");
        expect(submissionRequests).toBe(0);

        await child.unroute("**/api/drafts/*");
        await child.getByRole("button", { name: "Thử lại", exact: true }).click();
        await expect(child.locator(".app-toast-title-text", { hasText: "Đã nộp bài thành công." })).toBeVisible();
        expect(submissionRequests).toBe(1);
        const draftUrl = child.url();
        const submittedLink = child.getByRole("link", { name: "Xem bài nộp", exact: true });
        const submittedPath = await submittedLink.getAttribute("href");
        expect(submittedPath).toMatch(/\/app\/tasks\/\d+\/submissions\/\d+$/);
        await submittedLink.click();
        await expect(child).toHaveURL(new URL(submittedPath!, draftUrl).href);
        await child.getByRole("link", { name: /Về bản nháp/ }).click();
        await expect(child).toHaveURL(draftUrl);
        await expect(amount).toHaveValue("13000000");

        await parent.reload();
        const reviewLink = parent.getByRole("link", { name: "Xem bài cần duyệt", exact: true });
        await expect(reviewLink).toHaveAttribute("href", submittedPath!);
        await reviewLink.click();
        await parent.getByRole("textbox", { name: /Nhận xét/ }).fill("Kiểm tra lại số tiền trước khi nộp.");
        await parent.getByRole("button", { name: "Yêu cầu chỉnh sửa", exact: true }).click();
        await expect(parent.getByText("Kiểm tra lại số tiền trước khi nộp.")).toBeVisible();

        await child.goto("/app/tasks?status=revision_needed");
        const revisionRow = child.getByRole("row").filter({ hasText: "Kiểm thử nộp việc con" });
        await revisionRow.getByRole("link", { name: "Xem yêu cầu sửa" }).click();
        await expect(child.getByText("Kiểm tra lại số tiền trước khi nộp.")).toBeVisible();
        await child.getByRole("link", { name: /Việc của tôi/ }).filter({ hasText: "←" }).click();
        await expect(child).toHaveURL(/\/app\/tasks\?status=revision_needed$/);
        await revisionRow.getByRole("link", { name: "Mở bản nháp" }).click();
        const taskContext = child.getByRole("region", { name: "Thông tin công việc" });
        await expect(taskContext).toContainText("Kiểm tra lại số tiền trước khi nộp.");
        await taskContext.getByRole("link", { name: "Xem yêu cầu sửa" }).click();
        await child.getByRole("link", { name: /Về bản nháp/ }).click();
        await expect(child).toHaveURL(draftUrl);
      } finally {
        await child.context().close();
      }
    } finally {
      await parent.context().close();
    }
  });
});
