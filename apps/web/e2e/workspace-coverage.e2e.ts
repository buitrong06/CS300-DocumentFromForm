import { expect, type Page, test } from "@playwright/test";

import {
  api,
  assignedTask,
  ASSIGNEE,
  ASSIGNER,
  button,
  type Draft,
  type LiveWork,
  myAssignment,
  openAs,
  publishedTemplate,
  saveCompany,
  saveDraft,
  send,
  submittedTask,
  toast,
  workspaceWith,
} from "./support";

/**
 * What the Group B screens (Workspaces, Tasks, Subtasks, Submissions, Apply, Discussion, Inbox,
 * Overview) do when a list is long, a request fails or the user changes their mind. Users that
 * must have an exact amount of work are created here, so the scenarios do not depend on order.
 */
const CHI = "ws-assignee-a";
const DAY = 86_400_000;
const DOWN = "Dịch vụ tạm dừng";

/** Title or detail of a visible toast. Page-wide text also matches its hidden screen-reader copy. */
const toastText = (page: Page, text: string | RegExp) =>
  page.locator(".app-toast-title-text, .app-toast-body").filter({ hasText: text });

/** The server refuses these requests until page.unroute(url). */
const failing = (page: Page, url: string | RegExp, method = "GET", status = 503, detail: unknown = DOWN) =>
  page.route(url, (route) =>
    route.request().method() === method
      ? route.fulfill({ status, json: { detail } })
      : route.fallback(),
  );

/** The first sign-in of a new account; its display name is the uid. */
async function newUser(uid: string): Promise<string> {
  await api(uid, "/auth/sync", "POST", {});
  return `${uid}@example.com`;
}

async function giveTask(
  workspaceId: number,
  templateId: number,
  title: string,
  assigneeIds: number[],
  dueAt: Date | null = null,
): Promise<number> {
  const { task } = await api<{ task: { id: number } }>(
    ASSIGNER,
    `/workspaces/${workspaceId}/tasks`,
    "POST",
    { template_id: templateId, title, assignee_ids: assigneeIds, due_at: dueAt?.toISOString() ?? null },
  );
  return task.id;
}

test.describe("UC-B01 Workspace và giao việc", () => {
  test("UC-B01 tạo Workspace lỗi thì giữ tên đã nhập, tạo lại được", async ({ browser }) => {
    const uid = "cov-tao-workspace";
    await newUser(uid);
    const page = await openAs(browser, uid, "/app/workspaces");
    await expect(page.getByText("Bạn chưa tham gia không gian làm việc nào.")).toBeVisible();
    await failing(page, "**/api/workspaces", "POST");
    const name = page.getByLabel("Tên không gian làm việc mới");
    await name.fill("B01 Tạo lại");
    await button(page, "Tạo").click();
    await expect(page.getByRole("alert")).toContainText(DOWN);
    await expect(name).toHaveValue("B01 Tạo lại");
    await page.unroute("**/api/workspaces");
    await button(page, "Tạo").click();
    await expect(page).toHaveURL(/\/app\/workspaces\/\d+$/);
    const { items } = await api<{ items: { name: string }[] }>(uid, "/workspaces");
    expect(items.map((item) => item.name)).toEqual(["B01 Tạo lại"]);
    await page.context().close();
  });

  test("UC-B01 danh sách Workspace: tải lỗi rồi tải lại, sang trang và lọc theo vai trò", async ({
    browser,
  }) => {
    const uid = "cov-nhieu-workspace";
    await newUser(uid);
    for (let index = 1; index <= 7; index += 1)
      await api(uid, "/workspaces", "POST", { name: `B01 Trang ${index}` });
    const page = await openAs(browser, uid, "/app/overview");
    const listUrl = /\/api\/workspaces(\?|$)/;
    await failing(page, listUrl);
    await page.getByRole("link", { name: "Không gian làm việc" }).first().click();
    await expect(page.getByRole("alert")).toContainText(DOWN);
    await page.unroute(listUrl);
    await button(page, "Tải lại").click();

    const rows = page.getByRole("link", { name: /^B01 Trang \d/ });
    await expect(rows).toHaveCount(5);
    await button(page, "Trang sau").click();
    await expect(rows).toHaveCount(2);
    await expect(button(page, "Trang sau")).toBeDisabled();
    await button(page, "Trang trước").click();
    await expect(rows).toHaveCount(5);

    const role = page.getByLabel("Lọc theo vai trò của bạn");
    await role.selectOption("member"); // their creator administers all of them
    await expect(page.getByText("Bạn không có không gian nào với vai trò này.")).toBeVisible();
    await role.selectOption("admin");
    await expect(rows).toHaveCount(5);
    await page.getByLabel("Tìm không gian làm việc").fill("không có tên này");
    await expect(page.getByText("Không có không gian nào khớp “không có tên này”.")).toBeVisible();
    await page.context().close();
  });

  test("UC-B01 thành viên: không gỡ được quản trị cuối cùng, đổi quyền lỗi thì giữ quyền cũ", async ({
    browser,
  }) => {
    const { id } = await workspaceWith("B01 Quản trị cuối", ["assignee-b@example.test"]);
    const page = await openAs(browser, ASSIGNER, `/app/workspaces/${id}?tab=members`);
    await button(page, "Gỡ Trưởng ban Bình").click();
    await button(page, "Xác nhận gỡ").click();
    await expect(toastText(page, "Không thể gỡ quản trị viên cuối cùng của không gian làm việc.")).toBeVisible();
    await expect(page.getByRole("group", { name: "Xác nhận gỡ thành viên" })).toHaveCount(0);
    await expect(button(page, "Gỡ Trưởng ban Bình")).toBeVisible();

    const memberUrl = /\/members\/\d+$/;
    await failing(page, memberUrl, "PATCH");
    const permission = page.getByLabel("Quyền giao việc của Phó ban Khánh");
    await expect(permission).toBeChecked();
    await permission.click();
    await expect(toastText(page, DOWN)).toBeVisible();
    await expect(permission).toBeChecked();
    const { items } = await api<{ items: { display_name: string; can_assign: boolean }[] }>(
      ASSIGNER,
      `/workspaces/${id}/members`,
    );
    expect(items.find((item) => item.display_name === "Phó ban Khánh")?.can_assign).toBe(true);
    await page.context().close();
  });

  test("UC-B01 thành viên: danh sách dài chia trang, tải lỗi và mời thành viên đều báo rõ", async ({
    browser,
  }) => {
    const emails: string[] = [];
    for (let index = 10; index <= 21; index += 1) emails.push(await newUser(`cov-tv-${index}`));
    const inviteeEmail = await newUser("cov-tv-22");
    const { id } = await workspaceWith("B01 Đông thành viên", emails);
    const page = await openAs(browser, ASSIGNER, `/app/workspaces/${id}`);
    const membersUrl = new RegExp(`/api/workspaces/${id}/members`);
    await expect(page.getByRole("tab", { name: "Thành viên" })).toBeVisible();
    await failing(page, membersUrl);
    await page.getByRole("tab", { name: "Thành viên" }).click();
    const panel = page.getByRole("region", { name: "Thành viên", exact: true });
    await expect(panel.getByRole("alert")).toContainText(DOWN);
    await page.unroute(membersUrl);
    await button(panel, "Tải lại").click();
    const remove = panel.getByRole("button", { name: /^Gỡ / });
    await expect(remove).toHaveCount(10);
    await button(panel, "Trang sau").click();
    await expect(remove).toHaveCount(3); // twelve members and the admin
    await button(panel, "Trang trước").click();
    await expect(remove).toHaveCount(10);

    await failing(page, membersUrl, "POST");
    await page.getByLabel("Email thành viên").fill(inviteeEmail);
    await button(panel, "Mời").click();
    await expect(panel.getByRole("alert")).toContainText(DOWN);
    await page.unroute(membersUrl);

    await page.getByLabel("Email thành viên").fill(emails[0]);
    await button(panel, "Mời").click();
    await expect(panel.getByRole("alert")).toHaveText(
      "Người dùng này đã là thành viên của không gian làm việc.",
    );

    await page.getByLabel("Email thành viên").fill(inviteeEmail);
    await button(panel, "Mời").click();
    await expect(toastText(page, "Đã thêm thành viên vào không gian làm việc.")).toBeVisible();
    await expect(page.getByLabel("Email thành viên")).toHaveValue("");
    await button(panel, "Trang sau").click();
    await expect(remove).toHaveCount(4); // thirteen members and the admin
    await page.context().close();
  });

  test("UC-B01 A1: hạn chỉ đổi khi xác nhận, lỗi từng trường hiện đúng chỗ", async ({ browser }) => {
    const { id } = await workspaceWith("B01 Lỗi trường", ["assignee-b@example.test"]);
    await publishedTemplate(ASSIGNER, "B01 Lỗi trường.docx");
    const page = await openAs(browser, ASSIGNER, `/app/workspaces/${id}/tasks/new`);
    const due = button(page, "Hạn hoàn thành (tùy chọn)");
    const picker = page.getByRole("dialog", { name: "Hạn hoàn thành (tùy chọn)" });
    const pick = async (action: () => Promise<void>) => {
      await due.click();
      await page.getByLabel("Ngày", { exact: true }).fill("2031-05-20");
      await page.getByLabel("Giờ", { exact: true }).fill("08:30");
      await action();
      await expect(picker).toHaveCount(0);
    };
    await pick(() => page.keyboard.press("Escape"));
    await expect(due).toHaveText("Chọn ngày giờ");
    await pick(() => page.getByLabel("Tiêu đề công việc").click());
    await expect(due).toHaveText("Chọn ngày giờ");
    await pick(() => button(picker, "Hủy").click());
    await expect(due).toHaveText("Chọn ngày giờ");
    await pick(() => button(picker, "Xác nhận").click());
    await expect(due).toContainText("2031");
    await due.click();
    await expect(page.getByLabel("Giờ", { exact: true })).toHaveValue("08:30");
    await button(picker, "Xóa").click();
    await expect(due).toHaveText("Chọn ngày giờ");
    await due.click();
    await button(picker, "Xác nhận").click(); // no date chosen means no due date
    await expect(due).toHaveText("Chọn ngày giờ");

    const recipient = page.getByRole("checkbox", { name: /Phó ban Khánh/ });
    await page.getByLabel("Tiêu đề công việc").fill("B01 Lỗi trường");
    await recipient.check();
    await recipient.uncheck();
    await expect(button(page, "Giao việc")).toBeDisabled();
    await recipient.check();
    await failing(page, `**/api/workspaces/${id}/tasks`, "POST", 422, {
      code: "INVALID_TASK",
      message: "Dữ liệu giao việc chưa hợp lệ.",
      field_errors: [
        { field: "title", message: "Tiêu đề đã được dùng." },
        { field: "assignee_ids", message: "Người nhận vừa rời Workspace." },
      ],
    });
    await button(page, "Giao việc").click();
    await expect(page.getByRole("alert")).toHaveText([
      "Dữ liệu giao việc chưa hợp lệ.",
      "Tiêu đề đã được dùng.",
      "Người nhận vừa rời Workspace.",
    ]);
    await expect(recipient).toBeChecked();
    await page.context().close();
  });

  test("UC-B01 địa chỉ Workspace sai hoặc không tải được biểu mẫu thì không cho giao việc", async ({
    browser,
  }) => {
    const { id } = await workspaceWith("B01 Không tải được", []);
    const page = await openAs(browser, ASSIGNER, "/app/workspaces/abc/tasks/new");
    await expect(page.getByRole("alert")).toHaveText("Mã Workspace không hợp lệ.");
    await failing(page, /\/api\/templates(\?|$)/);
    await page.goto(`/app/workspaces/${id}/tasks/new`);
    await expect(page.getByRole("alert")).toHaveText(DOWN);
    await expect(button(page, "Giao việc")).toHaveCount(0);
    await page.context().close();
  });
});

test.describe("UC-B02 Tổng quan và việc được giao", () => {
  test("UC-B02 A1: Tổng quan mất kết nối thì báo lỗi, thử lại được; menu thu gọn được giữ lại", async ({
    browser,
  }) => {
    const uid = "cov-tong-quan";
    await newUser(uid);
    const page = await openAs(browser, uid, "/app/inbox");
    const feeds = /\/api\/(me\/assignments|me\/notifications|workspaces|drafts)(\?|$)/;
    await failing(page, feeds);
    await page.goto("/app/overview");
    const alert = page.getByRole("alert").filter({ hasText: "Không tải được dữ liệu tổng quan" });
    await expect(alert).toBeVisible();
    await page.getByRole("button", { name: "Thông báo", exact: true }).click();
    const popover = page.getByRole("dialog", { name: "Thông báo" });
    await expect(popover.getByRole("alert")).toHaveText(DOWN);
    await page.unroute(feeds);
    await button(popover, "Làm mới").click();
    await expect(popover.getByText("Chưa có thông báo mới.")).toBeVisible();
    await page.mouse.click(400, 900); // outside the popover
    await expect(popover).toHaveCount(0);
    await button(alert, "Thử lại").click();
    await expect(alert).toHaveCount(0);
    await expect(page.getByText("Chưa có công việc nào được giao cho bạn.")).toBeVisible();

    await page.locator(".app-avatar-link").click();
    const profile = page.getByRole("dialog", { name: "Hồ sơ cá nhân" });
    await expect(profile).toContainText(`${uid}@example.com`);
    await page.mouse.click(400, 900);
    await expect(profile).toHaveCount(0);

    await button(page, "Thu gọn thanh điều hướng").click();
    await page.reload();
    await expect(button(page, "Mở rộng thanh điều hướng")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Điều hướng chính" })).not.toContainText("Tổng quan");
    await page.context().close();
  });

  test("UC-B02 bước 1: Tổng quan xếp quá hạn, cần sửa, đang làm, đã nộp; đóng hết thì báo xong", async ({
    browser,
  }) => {
    const uid = "cov-hang-cho";
    const { id, memberIds } = await workspaceWith("B02 Hàng chờ", [await newUser(uid)]);
    const template = await publishedTemplate(ASSIGNER, "B02 Hàng chờ.docx");
    const give = (title: string, due?: Date) => giveTask(id, template.id, title, memberIds, due);
    const submit = async (taskId: number) => {
      const mine = await myAssignment(uid, taskId);
      const { draft } = await api<{ draft: Draft }>(uid, `/drafts/${mine.draft_id}`);
      const values = Object.fromEntries(
        template.fields.map((field) => [field.field_key, draft.field_values[field.field_key] ?? ""]),
      );
      const key = template.fields.find((field) => field.label === "Tên doanh nghiệp")!.field_key;
      const saved = await saveDraft(uid, draft, { ...values, [key]: "Công ty Hàng Chờ" });
      return (
        await api<{ submission: { id: number } }>(uid, "/submissions", "POST", {
          assignment_id: mine.id,
          expected_draft_version: saved.version,
        })
      ).submission.id;
    };
    const overdue = await give("B02 Hàng quá hạn", new Date(Date.now() + 4_000));
    const revision = await give("B02 Hàng cần sửa");
    const first = await give("B02 Hàng mới 1");
    const second = await give("B02 Hàng mới 2", new Date(Date.now() + 3 * DAY));
    const submitted = await give("B02 Hàng đã nộp");
    await submit(submitted);
    await api(ASSIGNER, `/submissions/${await submit(revision)}/review`, "POST", {
      decision: "revision_requested",
      feedback: "Sửa lại.",
    });
    const mine = () => api<{ my_assignment: { overdue: boolean } }>(uid, `/tasks/${overdue}`);
    await expect
      .poll(async () => (await mine()).my_assignment.overdue, { timeout: 15_000 })
      .toBe(true);

    const page = await openAs(browser, uid, "/app/overview");
    const queue = page.getByRole("region", { name: "Hàng chờ xử lý" });
    await expect(queue.locator(".ov-row-title")).toHaveText([
      "B02 Hàng quá hạn",
      "B02 Hàng cần sửa",
      "B02 Hàng mới 2",
      "B02 Hàng mới 1",
      "B02 Hàng đã nộp",
    ]);
    await expect(page.getByText("Bạn có 4 việc cần xử lý, trong đó 1 việc đã quá hạn.")).toBeVisible();

    for (const taskId of [overdue, revision, first, second, submitted])
      await api(ASSIGNER, `/tasks/${taskId}/cancel`, "POST", {});
    await page.reload();
    await expect(queue.getByText("Bạn đã xử lý xong tất cả công việc đang mở.")).toBeVisible();
    await queue.getByRole("link", { name: /Xem lịch sử 5 việc/ }).click();
    await expect(page).toHaveURL(/\/app\/tasks$/);
    await page.context().close();
  });

  test("UC-B02 bước 2-3: nhiều việc thì chia trang ở cả danh sách của tôi và của Workspace", async ({
    browser,
  }) => {
    const uid = "cov-nhieu-viec";
    const { id, memberIds } = await workspaceWith("B02 Nhiều việc", [await newUser(uid)]);
    const template = await publishedTemplate(ASSIGNER, "B02 Nhiều việc.docx");
    for (let index = 1; index <= 12; index += 1)
      await giveTask(id, template.id, `B02 Việc số ${index}`, memberIds);
    const page = await openAs(browser, uid, "/app/tasks");
    const titles = page.locator("tbody tr");
    for (const path of ["/app/tasks", `/app/workspaces/${id}?tab=tasks`]) {
      await page.goto(path);
      await expect(titles).toHaveCount(10);
      await button(page, "Trang sau").click();
      await expect(titles).toHaveCount(2);
      await button(page, "Trang trước").click();
      await expect(titles).toHaveCount(10);
    }
    await page.getByLabel("Trạng thái phân công").selectOption("approved");
    await expect(titles).toHaveCount(0);
    await page.getByLabel("Trạng thái phân công").selectOption("");
    await page.getByLabel("Trạng thái công việc").selectOption("cancelled");
    await expect(titles).toHaveCount(0);
    await page.getByLabel("Trạng thái công việc").selectOption("active");
    await expect(titles).toHaveCount(10);
    await page.context().close();
  });
});

test.describe("UC-B03 Việc con", () => {
  test("UC-B03 A1: biểu mẫu việc con chặn từng chỗ thiếu và báo khi không tải được dữ liệu", async ({
    browser,
  }) => {
    const work = await assignedTask("B03 Chặn thiếu", { otherMembers: ["subtask@example.test"] });
    const page = await openAs(browser, ASSIGNEE, `/app/tasks/${work.taskId}?tab=subtasks`);
    await failing(page, "**/subtask-options");
    await button(page, "Tạo việc con").click();
    await expect(page.getByRole("alert")).toContainText(DOWN);
    await button(page, "Đóng").click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.unroute("**/subtask-options");

    const membersUrl = new RegExp(`/api/workspaces/${work.workspaceId}/members`);
    await failing(page, membersUrl);
    await button(page, "Tạo việc con").click();
    const target = page.getByLabel("Không gian làm việc đích");
    await target.selectOption({ label: "B03 Chặn thiếu" });
    await expect(page.getByRole("alert")).toHaveText(DOWN);
    await page.unroute(membersUrl);
    await target.selectOption("");
    await target.selectOption({ label: "B03 Chặn thiếu" });

    const dung = page.getByRole("checkbox", { name: "Thành viên Dũng" });
    const create = button(page, "Xác nhận tạo việc con");
    await page.getByLabel("Tiêu đề việc con").fill("   ");
    await create.click();
    await expect(page.getByRole("alert")).toHaveText("Tiêu đề việc con không được để trống.");
    await page.getByLabel("Tiêu đề việc con").fill("B03 Con");
    await dung.check();
    await dung.uncheck();
    await create.click();
    await expect(page.getByRole("alert")).toHaveText("Vui lòng chọn ít nhất một người nhận việc.");
    await dung.check();
    await page.getByLabel("Quyền trường Tên doanh nghiệp").selectOption("editable");
    await page.getByLabel("Hướng dẫn (tùy chọn)").fill("Chỉ điền tên.");
    await failing(page, "**/subtasks", "POST", 422, {
      code: "INVALID_SUBTASK",
      message: "Chưa hợp lệ.",
      field_errors: [{ field: "title", message: "Tiêu đề này đã có." }],
    });
    await create.click();
    await expect(page.getByRole("alert")).toHaveText("Tiêu đề này đã có.");
    await page.unroute("**/subtasks");
    await create.click();
    await expect(page.getByRole("heading", { name: "B03 Con" })).toBeVisible();
    await expect(page.getByText("Chỉ điền tên.")).toBeVisible();
    await page.context().close();
  });

  test("UC-B03 danh sách việc con: tải thêm, tải lỗi và lọc theo trạng thái", async ({ browser }) => {
    const work = await assignedTask("B03 Nhiều việc con", { otherMembers: ["subtask@example.test"] });
    const options = await api<{ fields: { template_field_id: number }[] }>(
      ASSIGNEE,
      `/assignments/${work.assignmentId}/subtask-options`,
    );
    const members = await api<{ items: { user_id: number; display_name: string }[] }>(
      ASSIGNEE,
      `/workspaces/${work.workspaceId}/members`,
    );
    const dung = members.items.find((item) => item.display_name === "Thành viên Dũng")!.user_id;
    const ids: number[] = [];
    for (let index = 1; index <= 27; index += 1) {
      const { task } = await api<{ task: { id: number } }>(
        ASSIGNEE,
        `/assignments/${work.assignmentId}/subtasks`,
        "POST",
        {
          workspace_id: work.workspaceId,
          title: `B03 Con số ${index}`,
          assignee_ids: [dung],
          editable_template_field_ids: [options.fields[0]!.template_field_id],
        },
      );
      ids.push(task.id);
    }
    await api(ASSIGNEE, `/tasks/${ids[0]}/cancel`, "POST", {});

    const page = await openAs(browser, ASSIGNEE, `/app/tasks/${work.taskId}?tab=subtasks`);
    const panel = page.getByRole("region", { name: "Việc con" });
    const rows = panel.getByRole("listitem");
    const more = button(panel, "Tải thêm");
    await expect(more).toBeVisible();
    const listUrl = /\/subtasks(\?|$)/;
    const shown = await rows.count();
    await failing(page, listUrl);
    await more.click();
    await expect(panel.getByRole("alert")).toHaveText(DOWN);
    await expect(rows).toHaveCount(shown); // what was loaded stays
    await page.unroute(listUrl);
    await more.click();
    await expect(rows).toHaveCount(27);
    await panel.getByLabel("Lọc trạng thái việc con").selectOption("cancelled");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Đã hủy");
    await page.context().close();
  });
});

test.describe("UC-B04 và UC-B05 Bài nộp", () => {
  test("UC-B04 đóng hộp xác nhận thì chưa nộp gì", async ({ browser }) => {
    const work = await assignedTask("B04 Đổi ý");
    await saveCompany(work, "Công ty Đổi Ý");
    const page = await openAs(browser, ASSIGNEE, `/app/drafts/${work.draftId}`);
    await button(page, "Nộp bài").click();
    const dialog = page.getByRole("dialog", { name: "Xác nhận nộp bài" });
    await button(dialog, "Hủy").click();
    await expect(dialog).toHaveCount(0);
    const { items } = await api<{ items: unknown[] }>(
      ASSIGNEE,
      `/assignments/${work.assignmentId}/submissions`,
    );
    expect(items).toEqual([]);
    await page.context().close();
  });

  test("UC-B05 xem trước, tải và duyệt gặp lỗi thì báo rõ, giữ nhận xét và làm lại được", async ({
    browser,
  }) => {
    const work = await submittedTask("B05 Gặp lỗi", "Công ty Gặp Lỗi");
    const page = await openAs(
      browser,
      ASSIGNER,
      `/app/tasks/${work.taskId}/submissions/${work.submissionId}`,
    );
    await failing(page, "**/renders/preview", "POST");
    await button(page, "Xem trước PDF").click();
    await expect(toastText(page, "Không thể mở bản xem trước PDF.")).toBeVisible();
    await expect(page.getByTitle(/^Xem trước PDF SUB-/)).toHaveCount(0);
    await page.route("**/exports", (route) => route.abort());
    await button(page, "Tải DOCX").click();
    await expect(toastText(page, "Không thể tải tệp xuất do lỗi mạng. Vui lòng thử lại.")).toBeVisible();
    await page.unroute("**/exports");
    await failing(page, "**/exports", "POST");
    await button(page, "Tải PDF").click();
    await expect(toastText(page, DOWN).last()).toBeVisible();

    const feedback = page.getByLabel("Nhận xét / Yêu cầu chỉnh sửa");
    await feedback.fill("Đã đối chiếu đủ.");
    await page.route("**/review", (route) => route.abort());
    await button(page, "Phê duyệt").click();
    await expect(toastText(page, "Không thể gửi kết quả duyệt. Vui lòng thử lại.")).toBeVisible();
    await expect(feedback).toHaveValue("Đã đối chiếu đủ.");
    await page.unroute("**/review");
    await button(page, "Phê duyệt").click();
    await expect(page.getByRole("region", { name: "Kết quả duyệt" })).toContainText("Đã đối chiếu đủ.");
    await page.context().close();
  });

  test("UC-B05 địa chỉ bài nộp sai hoặc lịch sử không tải được thì báo lỗi, không lộ nội dung", async ({
    browser,
  }) => {
    const work = await submittedTask("B05 Sai địa chỉ", "Công ty Đúng Chỗ");
    const other = await assignedTask("B05 Việc khác");
    const page = await openAs(browser, ASSIGNER, `/app/tasks/abc/submissions/${work.submissionId}`);
    await expect(page.getByRole("alert")).toHaveText("Đường dẫn bài nộp không hợp lệ.");
    await page.goto(`/app/tasks/${other.taskId}/submissions/${work.submissionId}`);
    await expect(page.getByRole("alert")).toContainText("Không tìm thấy bài nộp thuộc công việc này.");
    await expect(page.getByText("Công ty Đúng Chỗ")).toHaveCount(0);
    await page.goto(`/app/tasks/${work.taskId}/submissions/99999999`);
    await expect(page.getByRole("alert")).toContainText("Không tìm thấy bài nộp.");

    await failing(page, /\/api\/assignments\/\d+\/submissions/);
    await page.goto(`/app/tasks/${work.taskId}?tab=submissions`);
    const history = page.getByRole("region", { name: "Lịch sử bài nộp" });
    await expect(history.getByRole("alert")).toHaveText(DOWN);
    await expect(history.getByText("Chưa có bài nộp nào")).toHaveCount(0);
    await page.context().close();
  });
});

test.describe("UC-B06 Tích hợp nhiều nguồn", () => {
  /** Chi and Khánh have both been approved; the Assigner has an empty personal Draft. */
  async function twoSources(title: string) {
    const { id, memberIds } = await workspaceWith(title, [
      "assignee-a@example.test",
      "assignee-b@example.test",
    ]);
    const template = await publishedTemplate(ASSIGNER, `${title}.docx`);
    const key = template.fields.find((field) => field.label === "Tên doanh nghiệp")!.field_key;
    const taskId = await giveTask(id, template.id, title, memberIds);
    for (const [uid, company] of [
      [CHI, "Công ty Của Chi"],
      [ASSIGNEE, "Công ty Của Khánh"],
    ] as const) {
      const mine = await myAssignment(uid, taskId);
      const { draft } = await api<{ draft: Draft }>(uid, `/drafts/${mine.draft_id}`);
      const saved = await saveDraft(uid, draft, { [key]: company });
      const { submission } = await api<{ submission: { id: number } }>(uid, "/submissions", "POST", {
        assignment_id: mine.id,
        expected_draft_version: saved.version,
      });
      await api(ASSIGNER, `/submissions/${submission.id}/review`, "POST", { decision: "approved" });
    }
    return taskId;
  }

  test("UC-B06 bước 2-4: đổi nguồn, ghép hai nguồn, bỏ bớt nguồn rồi áp dụng", async ({ browser }) => {
    const taskId = await twoSources("B06 Hai nguồn");
    const page = await openAs(browser, ASSIGNER, `/app/tasks/${taskId}?tab=apply`);
    await failing(page, /\/drafts$/, "POST");
    await button(page, "Tạo bản nháp cá nhân mới").click();
    await expect(page.getByRole("alert")).toHaveText(DOWN);
    await page.unroute(/\/drafts$/);
    await button(page, "Tạo bản nháp cá nhân mới").click();
    const card = page.getByRole("article", { name: "Trường Tên doanh nghiệp" });
    const incoming = card.getByTestId("incoming-value");
    await expect(incoming).toContainText("Công ty Của Chi"); // two sources: combined by default
    await card.getByRole("radio", { name: "Lấy nguyên giá trị" }).check();
    for (const company of ["Công ty Của Chi", "Công ty Của Khánh"]) {
      await card.getByRole("radio", { name: new RegExp(company) }).check();
      await expect(incoming).toHaveText(company);
    }
    await card.getByRole("radio", { name: "Kết hợp nhiều nguồn" }).check();
    await expect(incoming).toContainText("Công ty Của Chi");
    await expect(incoming).toContainText("Công ty Của Khánh");
    const chi = card.getByRole("checkbox", { name: /Công ty Của Chi/ });
    await chi.uncheck();
    await expect(incoming).toHaveText("Công ty Của Khánh");
    await chi.check();
    await card.getByLabel("Nội dung cuối cùng").fill("Liên danh Chi và Khánh");
    await button(card, "Áp dụng vào bản nháp").click();
    await expect(toast(page)).toContainText("Đã áp dụng vào bản nháp");
    await expect(card.getByTestId("current-value")).toHaveText("Liên danh Chi và Khánh");
    await page.context().close();
  });

  test("UC-B06 A1: áp dụng bị từ chối thì nói rõ lý do và bản nháp giữ nguyên", async ({ browser }) => {
    const taskId = await twoSources("B06 Bị từ chối");
    const page = await openAs(browser, ASSIGNER, `/app/tasks/${taskId}?tab=apply`);
    await button(page, "Tạo bản nháp cá nhân mới").click();
    const card = page.getByRole("article", { name: "Trường Tên doanh nghiệp" });
    await card.getByRole("radio", { name: "Lấy nguyên giá trị" }).check();
    await card.getByRole("radio", { name: /Công ty Của Chi/ }).check();
    for (const [code, message] of [
      ["INVALID_APPLY_SOURCE", /Có nguồn không hợp lệ/],
      ["FIELD_OUT_OF_SCOPE", "Bạn không được chỉnh sửa trường này trong bản nháp đích."],
      ["ASSIGNMENT_CANCELLED", "Phần việc này đã bị hủy nên không thể tích hợp kết quả."],
      ["APPLY_TARGET_NOT_FOUND", /Không tìm thấy bản nháp đích hoặc/],
      ["OTHER", "Lý do khác."],
    ] as const) {
      await failing(page, "**/api/apply", "POST", 409, { code, message: "Lý do khác." });
      await button(card, "Áp dụng vào bản nháp").click();
      await expect(toastText(page, message).last()).toBeVisible();
      await page.unroute("**/api/apply");
    }
    await expect(card.getByTestId("current-value")).toHaveText("(trống)");

    await failing(page, "**/apply-options*", "GET", 409, {
      code: "ASSIGNMENT_CANCELLED",
      message: "Lý do khác.",
    });
    await page.reload();
    await expect(page.getByRole("region", { name: "Tích hợp kết quả" }).getByRole("alert")).toHaveText(
      "Phần việc này đã bị hủy nên không thể tích hợp kết quả.",
    );
    await expect(card).toHaveCount(0);
    await page.context().close();
  });
});

test.describe("UC-B07 Thảo luận", () => {
  const box = (page: Page) => page.getByRole("textbox", { name: "Bình luận" });
  const history = (page: Page) => page.getByRole("list", { name: "Lịch sử thảo luận" });

  test("UC-B07 A1: sửa chữ quanh thẻ nhắc đến thì thẻ còn nguyên vẫn mở đúng trường", async ({
    browser,
  }) => {
    const work = await assignedTask("B07 Sửa quanh thẻ");
    const page = await openAs(browser, ASSIGNEE, `/app/tasks/${work.taskId}?tab=discussion`);
    await box(page).fill("Xem");
    const optionsUrl = /mention/;
    await failing(page, optionsUrl);
    await button(page, "Nhắc đến").click();
    await expect(page.getByText("Không thể tải gợi ý.")).toBeVisible();
    await page.unroute(optionsUrl);
    await button(page, "Thử lại").click();
    await page.getByRole("searchbox").fill("không có trường này");
    await expect(page.getByText("Không có kết quả.")).toBeVisible();
    await page.getByRole("searchbox").fill("Tên doanh nghiệp");
    await page.getByRole("button", { name: /Tên doanh nghiệp/ }).click();
    await expect(box(page)).toHaveValue("Xem @Tên doanh nghiệp ");
    await box(page).fill("Nhờ xem kỹ @Tên doanh nghiệp "); // before the mention
    await box(page).fill("Nhờ xem kỹ @Tên doanh nghiệp giúp"); // then after it
    await button(page, "Gửi bình luận").click();
    const mention = history(page).getByRole("link", { name: "@Tên doanh nghiệp" });
    await expect(mention).toHaveAttribute("href", new RegExp(`/app/drafts/${work.draftId}\\?field=`));

    await button(page, "Nhắc đến").click();
    await page.getByRole("button", { name: /Tên doanh nghiệp/ }).click();
    await box(page).fill("@Tên công ty"); // the mention itself was edited: plain text again
    await button(page, "Gửi bình luận").click();
    await expect(history(page)).toContainText("@Tên công ty");
    await expect(history(page).getByRole("link")).toHaveCount(1);
    await page.context().close();
  });

  test("UC-B07 A2: mất quyền gửi thì chuyển sang chỉ đọc; mã kênh sai thì về kênh chung", async ({
    browser,
  }) => {
    const work = await assignedTask("B07 Chỉ đọc");
    await api(ASSIGNER, `/tasks/${work.taskId}/comments`, "POST", { body: "Tin chung." });
    const page = await openAs(
      browser,
      ASSIGNEE,
      `/app/tasks/${work.taskId}?tab=discussion&assignmentId=abc`,
    );
    await expect(page.getByRole("alert")).toContainText("Mã phân công không hợp lệ.");
    await page.getByRole("link", { name: "Về kênh chung" }).click();
    await expect(history(page)).toContainText("Tin chung.");
    await page.locator("select.dsc-channel-select").selectOption({ label: "Riêng: Phân công của tôi" });
    await expect(page.getByText("Chưa có bình luận.")).toBeVisible();
    await page.locator("select.dsc-channel-select").selectOption("");
    await expect(history(page)).toContainText("Tin chung.");

    const commentsUrl = /\/comments(\?|$)/;
    await failing(page, commentsUrl, "POST", 403, {
      code: "DISCUSSION_READ_ONLY",
      message: "Read only",
    });
    await box(page).fill("Không gửi được");
    await button(page, "Gửi bình luận").click();
    await expect(page.getByText("Thảo luận chỉ đọc.")).toBeVisible();
    await expect(box(page)).toHaveCount(0);
    await expect(history(page)).toContainText("Tin chung.");
    await page.context().close();
  });

  test("UC-B07 A3: không kiểm tra được lịch sử thì chưa cho gửi lại; tải lỗi thì tải lại được", async ({
    browser,
  }) => {
    const work = await assignedTask("B07 Lịch sử lỗi");
    const commentsUrl = /\/comments(\?|$)/;
    const page = await openAs(browser, ASSIGNEE, `/app/tasks/${work.taskId}`);
    await failing(page, commentsUrl);
    await page.getByRole("tab", { name: "Thảo luận" }).click();
    await expect(page.getByRole("alert")).toContainText(DOWN);
    await page.unroute(commentsUrl);
    await button(page, "Tải lại").click();
    await box(page).fill("Gửi trong lúc lỗi");
    await failing(page, commentsUrl, "POST");
    await failing(page, commentsUrl, "GET");
    await button(page, "Gửi bình luận").click();
    const check = button(page, "Kiểm tra lịch sử trước khi gửi lại");
    await check.click();
    await expect(toastText(page, "Không thể tải lại lịch sử.")).toBeVisible();
    await expect(button(page, "Gửi bình luận")).toHaveCount(0);
    await page.unroute(commentsUrl);
    await check.click();
    await button(page, "Gửi bình luận").click();
    await expect(history(page).getByRole("listitem")).toHaveCount(1);
    await page.context().close();
  });
});

test.describe("UC-B08 Theo dõi và điều phối", () => {
  test("UC-B08 huỷ và giao lại gặp lỗi thì việc giữ nguyên; kênh riêng mở từ dòng tiến độ", async ({
    browser,
  }) => {
    const work = await assignedTask("B08 Huỷ lỗi", { otherMembers: ["assignee-a@example.test"] });
    const page = await openAs(browser, ASSIGNER, "/app/tasks/abc");
    await expect(page.getByText("Mã công việc không hợp lệ.")).toBeVisible();
    const progress = async (): Promise<string> =>
      (
        await api<{ assignments: { status: string }[] }>(ASSIGNER, `/tasks/${work.taskId}/progress`)
      ).assignments[0]!.status;
    await page.goto(`/app/tasks/${work.taskId}`);
    const dialog = page.getByRole("alertdialog");
    await failing(page, /\/(cancel|reassign)$/, "POST");
    await button(page, "Hủy công việc").click();
    await button(dialog, "Hủy công việc").click();
    await expect(toastText(page, "Không thể hủy công việc.")).toBeVisible();
    await page.goto(`/app/tasks/${work.taskId}`);
    await button(page, "Hủy phân công").click();
    await button(dialog, "Hủy phân công").click();
    await expect(toastText(page, "Không thể hủy phân công.")).toBeVisible();
    await page.goto(`/app/tasks/${work.taskId}`);
    await button(page, "Giao lại").click();
    await button(page, "Đóng").click();
    await expect(page.getByLabel("Chọn người nhận mới")).toHaveCount(0);
    await button(page, "Giao lại").click();
    await page.getByLabel("Chọn người nhận mới").selectOption({ label: "Phó ban Chi" });
    await button(page, "Xác nhận giao lại").click();
    await expect(toastText(page, "Không thể giao lại phân công.")).toBeVisible();
    expect(await progress()).toBe("assigned");

    await button(page, "Kênh riêng").click();
    await expect(page).toHaveURL(new RegExp(`tab=discussion.*assignmentId=${work.assignmentId}`));
    await expect(page.locator(".dsc-scope-badge")).toHaveText("Kênh riêng");
    await page.context().close();
  });

  test("UC-B08 bước 1: việc đã giao khi chưa có Workspace, khi lỗi và khi việc do người khác giao", async ({
    browser,
  }) => {
    const uid = "cov-dieu-phoi";
    const email = await newUser(uid);
    const path = "/app/tasks?view=delegated";
    const page = await openAs(browser, uid, path);
    await expect(page.getByText("Chưa có công việc nào trong danh sách điều phối.")).toBeVisible();

    const { id, memberIds } = await workspaceWith("B08 Người khác giao", [email]);
    const template = await publishedTemplate(ASSIGNER, "B08 Người khác giao.docx");
    const taskId = await giveTask(id, template.id, "B08 Do Bình giao", memberIds);
    const listUrl = /\/api\/workspaces(\?|$)/;
    await failing(page, listUrl);
    await page.reload();
    await expect(page.getByRole("alert")).toHaveText(DOWN);
    await page.unroute(listUrl);
    await page.reload();
    await expect(page.getByText("Chưa có công việc nào khớp bộ lọc 'Chỉ việc do tôi giao'.")).toBeVisible();
    await page.getByRole("button", { name: /^Xem tất cả công việc trong không gian của tôi/ }).click();
    await expect(page.locator(`a[href="/app/tasks/${taskId}"]`).first()).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "Chỉ việc do tôi giao" })).not.toBeChecked();
    await page.context().close();
  });

  test("UC-B08 Hộp thư: tải thêm lỗi thì giữ thông báo đã có, làm mới và tải tiếp được", async ({
    browser,
  }) => {
    const uid = "cov-hop-thu";
    const { id, memberIds } = await workspaceWith("B08 Hộp thư", [await newUser(uid)]);
    const template = await publishedTemplate(ASSIGNER, "B08 Hộp thư.docx");
    const work: Pick<LiveWork, "taskId"> = {
      taskId: await giveTask(id, template.id, "B08 Hộp thư", memberIds),
    };
    for (let index = 1; index <= 27; index += 1)
      expect(
        (await send(ASSIGNER, `/tasks/${work.taskId}/comments`, "POST", { body: `Nhắc ${index}` })).ok,
      ).toBe(true);
    const page = await openAs(browser, uid, "/app/inbox");
    const inbox = page.getByRole("region", { name: "Thông báo", exact: true });
    const rows = inbox.getByRole("listitem");
    await expect(rows).toHaveCount(25);
    const feed = /\/api\/me\/notifications/;
    await failing(page, feed);
    await button(inbox, "Tải thêm").click();
    await expect(inbox.getByRole("alert")).toHaveText(DOWN);
    await expect(rows).toHaveCount(25);
    await page.unroute(feed);
    await button(inbox, "Làm mới").click();
    await expect(inbox.getByRole("alert")).toHaveCount(0);
    await button(inbox, "Tải thêm").click();
    await expect(rows).toHaveCount(28); // the Assignment and 27 comments
    await page.context().close();
  });
});
