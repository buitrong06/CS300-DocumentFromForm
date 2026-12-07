import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { Client } from "pg";

/**
 * UC-B06 manual Apply + in-app Inbox, driven through the real UI, API and PostgreSQL.
 * The data comes from e2e/seed_api.py (ids are stable because the schema is recreated):
 *   Task 1 = Root Task (assigner Bình, assignees Chi + Khánh), Task 2 = Chi's Subtask,
 *   Draft 1 = Chi's draft (v2, kinh_phi_du_kien=10000000), Draft 3 = Bình's personal draft.
 * Tests share one database and depend on each other's side effects, so they run serially.
 */
test.describe.configure({ mode: "serial" });

const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql://docfill:docfill@127.0.0.1:55432/docfill_e2e";
const API = "http://localhost:8000";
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
    await expect(card.getByRole("alert")).toContainText("vừa được cập nhật ở nơi khác");
    expect(await scalar("select count(*) from field_apply_logs")).toBe("0");
    expect(await scalar("select field_values->>'kinh_phi_du_kien' from document_drafts where id = 1")).toBe("10000000");
    await expect(card.getByLabel(/xác nhận ghi đè/)).not.toBeChecked();
  });

  test("retrying applies one field with provenance in a single step", async () => {
    const card = moneyCard(page);
    await card.getByLabel(/xác nhận ghi đè/).check();
    await card.getByRole("button", { name: APPLY_BUTTON }).click();
    await expect(card.getByRole("status")).toContainText("phiên bản 4");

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
    await expect(card.getByRole("status")).toBeVisible();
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
    await expect(card.getByRole("alert")).toContainText("phải là một số hợp lệ");
    expect(await scalar("select version from document_drafts where id = 1")).toBe("5");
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
    await expect(card.getByRole("status")).toBeVisible();
    expect(await scalar("select field_values->>'kinh_phi_du_kien' from document_drafts where id = 3")).toBe("11000000");
    expect(await scalar("select version from document_drafts where id = 3")).toBe("2");
    await page.context().close();
  });

  test("an outsider gets an error and no data", async ({ browser }) => {
    const page = await openAs(browser, "ws-outsider", "/app/tasks/1?tab=apply");
    await expect(page.getByText("Bạn không có quyền tích hợp kết quả")).toBeVisible();
    await expect(page.getByText("Giá trị hiện tại")).toHaveCount(0);
    await expect(page.getByText("15000000")).toHaveCount(0);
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
