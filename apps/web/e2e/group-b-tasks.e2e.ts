import { expect, type Page, test } from "@playwright/test";

import {
  api,
  type AssignedWork,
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
  send,
  submittedTask,
  toast,
  workspaceWith,
} from "./support";

/**
 * Tasks between an Assigner and Assignees (UC-B01..B04, UC-B07, UC-B08): validation, failure and
 * permission flows. The happy paths on the shared seeded data are in group-b-communication.e2e.ts
 * and apply-inbox.e2e.ts. Each test creates its own Workspace and Task.
 */
const CHI = "ws-assignee-a";
const DUNG = "ws-subtask-user";
const OUTSIDER = "ws-outsider"; // must never be given an Assignment
const DAY = 86_400_000;

interface Progress {
  assignments: { id: number; assignee_id: number; status: string; overdue: boolean }[];
  subtasks: { task_id: number; counts_by_status: Record<string, number> }[];
}
const progressOf = (taskId: number) => api<Progress>(ASSIGNER, `/tasks/${taskId}/progress`);
const companyIn = async (work: LiveWork) =>
  (await api<{ draft: Draft }>(ASSIGNEE, `/drafts/${work.draftId}`)).draft.field_values[
    work.companyKey
  ];
const taskTitles = async (workspaceId: number) =>
  (
    await api<{ items: { title: string }[] }>(ASSIGNER, `/workspaces/${workspaceId}/tasks`)
  ).items.map((task) => task.title);
const row = (page: Page, title: string) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name: title, exact: true }) });

/** The due-date control commits only after "Xác nhận". */
async function pickDueDate(page: Page, date: Date): Promise<void> {
  await button(page, "Hạn hoàn thành (tùy chọn)").click();
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString();
  await page.getByLabel("Ngày", { exact: true }).fill(local.slice(0, 10));
  await button(page, "Xác nhận").click();
}

/** ASSIGNEE delegates "Tên doanh nghiệp" to Dũng; returns the Subtask as Dũng sees it. */
async function delegatedCompany(work: LiveWork, title: string): Promise<LiveWork> {
  const options = await api<{ fields: { template_field_id: number; field_key: string }[] }>(
    ASSIGNEE,
    `/assignments/${work.assignmentId}/subtask-options`,
  );
  const members = await api<{ items: { user_id: number; display_name: string }[] }>(
    ASSIGNEE,
    `/workspaces/${work.workspaceId}/members`,
  );
  const { task } = await api<{ task: { id: number } }>(
    ASSIGNEE,
    `/assignments/${work.assignmentId}/subtasks`,
    "POST",
    {
      workspace_id: work.workspaceId,
      title,
      assignee_ids: [members.items.find((item) => item.display_name === "Thành viên Dũng")!.user_id],
      editable_template_field_ids: [
        options.fields.find((field) => field.field_key === work.companyKey)!.template_field_id,
      ],
    },
  );
  const mine = await myAssignment(DUNG, task.id);
  return { ...work, taskId: task.id, assignmentId: mine.id, draftId: mine.draft_id };
}

test.describe("UC-B01 Tạo và giao việc", () => {
  test("UC-B01 A1: chưa chọn mẫu, tiêu đề hoặc người nhận thì chưa giao được", async ({
    browser,
  }) => {
    const { id } = await workspaceWith("B01 Thiếu dữ liệu", ["assignee-b@example.test"]);
    await publishedTemplate(ASSIGNER, "B01 Thiếu dữ liệu.docx");
    const page = await openAs(browser, ASSIGNER, `/app/workspaces/${id}/tasks/new`);
    const submit = button(page, "Giao việc");
    await page.getByLabel("Tiêu đề công việc").fill("B01 Chưa đủ");
    await expect(submit).toBeDisabled(); // no recipient
    await expect(page.getByRole("checkbox", { name: /Người ngoài/ })).toHaveCount(0);

    const recipient = page.getByRole("checkbox", { name: /Phó ban Khánh/ });
    await recipient.check();
    await expect(submit).toBeEnabled();
    await page.getByLabel("Mẫu tài liệu (đã xuất bản)").selectOption("");
    await expect(submit).toBeDisabled();
    await page.getByLabel("Mẫu tài liệu (đã xuất bản)").selectOption({ index: 1 });
    await page.getByLabel("Tiêu đề công việc").fill("   ");
    await expect(submit).toBeDisabled();
    expect(await taskTitles(id)).toEqual([]);
    await page.context().close();
  });

  test("UC-B01 A2: hạn đã qua bị từ chối, sửa hạn rồi giao được", async ({ browser }) => {
    const { id } = await workspaceWith("B01 Sai hạn", ["assignee-b@example.test"]);
    await publishedTemplate(ASSIGNER, "B01 Sai hạn.docx");
    const page = await openAs(browser, ASSIGNER, `/app/workspaces/${id}/tasks/new`);
    await page.getByLabel("Tiêu đề công việc").fill("B01 Sai hạn");
    await page.getByLabel("Hướng dẫn (tùy chọn)").fill("Điền theo giấy đăng ký.");
    await page.getByRole("checkbox", { name: /Phó ban Khánh/ }).check();
    await pickDueDate(page, new Date(Date.now() - 2 * DAY));
    await button(page, "Giao việc").click();
    await expect(page.getByRole("alert").first()).toBeVisible();
    expect(await taskTitles(id)).toEqual([]);

    await pickDueDate(page, new Date(Date.now() + 2 * DAY));
    await button(page, "Giao việc").click();
    await expect(page).toHaveURL(/\/app\/tasks\/\d+$/);
    await expect(page.getByText("Điền theo giấy đăng ký.")).toBeVisible();
    expect(await taskTitles(id)).toEqual(["B01 Sai hạn"]);
    await page.context().close();
  });

  test("UC-B01 luồng chính: nhiều người nhận, mỗi người một bản nháp riêng", async ({
    browser,
  }) => {
    const { id } = await workspaceWith("B01 Nhiều người", [
      "assignee-a@example.test",
      "assignee-b@example.test",
    ]);
    const template = await publishedTemplate(ASSIGNER, "B01 Nhiều người.docx");
    const page = await openAs(browser, ASSIGNER, `/app/workspaces/${id}?tab=tasks`);
    await page.getByRole("link", { name: "Giao việc mới", exact: true }).click();
    await page
      .getByLabel("Mẫu tài liệu (đã xuất bản)")
      .selectOption({ label: "B01 Nhiều người.docx" });
    await page.getByLabel("Tiêu đề công việc").fill("B01 Hai người nhận");
    await page.getByRole("checkbox", { name: /Phó ban Chi/ }).check();
    await page.getByRole("checkbox", { name: /Phó ban Khánh/ }).check();
    await button(page, "Giao việc").click();
    await expect(page).toHaveURL(/\/app\/tasks\/\d+$/);
    const taskId = Number(page.url().split("/").pop());
    await page.context().close();

    const [chi, khanh] = [await myAssignment(CHI, taskId), await myAssignment(ASSIGNEE, taskId)];
    expect(chi.draft_id).not.toBe(khanh.draft_id);
    const companyKey = template.fields.find((field) => field.label === "Tên doanh nghiệp")!.field_key;
    const work = { workspaceId: id, taskId, assignmentId: khanh.id, draftId: khanh.draft_id, companyKey };
    await saveCompany(work, "Chỉ của Khánh");
    const { draft } = await api<{ draft: Draft }>(CHI, `/drafts/${chi.draft_id}`);
    expect(draft.field_values[companyKey] ?? "").toBe("");
    expect((await send(CHI, `/drafts/${khanh.draft_id}`)).status).toBe(404);

    const inbox = await openAs(browser, CHI, "/app/inbox");
    await expect(inbox.locator(`a[href^="/app/tasks/${taskId}"]`).first()).toBeVisible();
    await inbox.context().close();
  });

  test("UC-B01 người không có quyền giao thì không tạo được việc", async ({ browser }) => {
    const { id, memberIds } = await workspaceWith(
      "B01 Không có quyền",
      ["assignee-b@example.test"],
      false,
    );
    const template = await publishedTemplate(ASSIGNEE, "B01 Không có quyền.docx");
    const page = await openAs(browser, ASSIGNEE, `/app/workspaces/${id}?tab=tasks`);
    await expect(page.getByRole("heading", { name: /B01 Không có quyền/ }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Giao việc mới" })).toHaveCount(0);

    await page.goto(`/app/workspaces/${id}/tasks/new`); // the address typed by hand
    await page.getByLabel("Tiêu đề công việc").fill("B01 Vượt quyền");
    await page.getByLabel("Mẫu tài liệu (đã xuất bản)").selectOption(String(template.id));
    await page.getByRole("checkbox", { name: /Phó ban Khánh/ }).check();
    await button(page, "Giao việc").click();
    await expect(page.getByRole("alert").first()).toBeVisible();
    expect(await taskTitles(id)).toEqual([]);
    expect(memberIds).toHaveLength(1);
    await page.context().close();
  });
});

test.describe("UC-B02 Xem việc được giao", () => {
  test("UC-B02 A1: chưa được giao việc thì hiện trạng thái trống", async ({ browser }) => {
    const page = await openAs(browser, OUTSIDER, "/app/tasks");
    await expect(page.getByText("Không có công việc nào phù hợp.")).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await page.context().close();
  });

  test("UC-B02 bước 3: lọc theo trạng thái, tìm và sắp xếp theo hạn", async ({ browser }) => {
    await assignedTask("B02 Lọc hạn xa", { dueAt: new Date(Date.now() + 9 * DAY) });
    await assignedTask("B02 Lọc hạn gần", { dueAt: new Date(Date.now() + DAY) });
    await submittedTask("B02 Lọc đã nộp", "Công ty Lọc");
    const page = await openAs(browser, ASSIGNEE, "/app/tasks");
    await page.getByLabel("Tìm kiếm theo tên công việc").fill("b02 lọc");
    const titles = page.locator("tbody .app-row-title");
    await expect(titles).toHaveCount(3);
    await button(page, "Sắp xếp theo hạn").click(); // latest first
    await page.getByRole("button", { name: /^Sắp xếp theo hạn/ }).click(); // earliest first
    await expect(titles).toHaveText(["B02 Lọc hạn gần", "B02 Lọc hạn xa", "B02 Lọc đã nộp"]);
    await page.getByRole("button", { name: /^Sắp xếp theo tên/ }).click();
    await expect(titles).toHaveText(["B02 Lọc đã nộp", "B02 Lọc hạn gần", "B02 Lọc hạn xa"]);

    await page.getByLabel("Lọc theo trạng thái").selectOption({ label: "Đã nộp" });
    await expect(titles).toHaveText(["B02 Lọc đã nộp"]);
    await page.getByLabel("Lọc theo trạng thái").selectOption({ label: "Đã hủy" });
    await expect(page.getByText("Không có công việc nào phù hợp.")).toBeVisible();
    await page.context().close();
  });

  test("UC-B02 A2: phân công bị huỷ thì không nộp được và danh sách cập nhật", async ({ browser }) => {
    const work = await assignedTask("B02 Bị huỷ");
    const page = await openAs(browser, ASSIGNEE, "/app/tasks");
    await page.getByLabel("Tìm kiếm theo tên công việc").fill("B02 Bị huỷ");
    await expect(row(page, "B02 Bị huỷ").getByRole("link", { name: "Mở bản nháp" })).toBeVisible();

    const assigner = await openAs(browser, ASSIGNER, `/app/tasks/${work.taskId}`);
    await button(assigner, "Hủy phân công").click();
    await button(assigner, "Giữ lại").click(); // nothing happens before the confirmation
    expect((await progressOf(work.taskId)).assignments[0]!.status).toBe("assigned");
    await button(assigner, "Hủy phân công").click();
    await assigner.getByRole("alertdialog").getByRole("button", { name: "Hủy phân công" }).click();
    await expect(toast(assigner)).toHaveText("Đã hủy phân công.");
    await assigner.context().close();

    // The list that is still open is out of date: the Draft it links to can no longer be submitted.
    await row(page, "B02 Bị huỷ").getByRole("link", { name: "Mở bản nháp" }).click();
    await expect(page.getByRole("heading", { name: "B02 Bị huỷ" })).toBeVisible();
    await expect(button(page, "Nộp bài")).toHaveCount(0);
    const direct = await send(ASSIGNEE, "/submissions", "POST", {
      assignment_id: work.assignmentId,
      expected_draft_version: 1,
    });
    expect(direct.ok).toBe(false);
    await page.goto("/app/tasks");
    await page.getByLabel("Tìm kiếm theo tên công việc").fill("B02 Bị huỷ");
    await expect(row(page, "B02 Bị huỷ")).toContainText("Đã hủy");
    await expect(row(page, "B02 Bị huỷ").getByRole("link", { name: "Mở bản nháp" })).toHaveCount(0);
    await page.context().close();
  });
});

test.describe("UC-B03 Tạo và giao việc con", () => {
  const openForm = async (page: Page, title: string) => {
    await button(page, "Tạo việc con").click();
    await page.getByLabel("Không gian làm việc đích").selectOption({ label: title });
    await page.getByLabel("Tiêu đề việc con").fill(`${title} – việc con`);
    await page.getByRole("checkbox", { name: "Thành viên Dũng" }).check();
  };
  const others = { otherMembers: ["subtask@example.test"] };
  const subtaskCount = async (work: LiveWork) =>
    (await progressOf(work.taskId)).subtasks.length;

  test("UC-B03 A1: chưa chọn trường nào thì bị chặn", async ({ browser }) => {
    const work = await assignedTask("B03 Chưa chọn trường", others);
    const page = await openAs(browser, ASSIGNEE, `/app/tasks/${work.taskId}?tab=subtasks`);
    await openForm(page, "B03 Chưa chọn trường");
    await page.getByLabel("Quyền trường Mã số thuế").selectOption("readonly"); // not enough
    await button(page, "Xác nhận tạo việc con").click();
    await expect(page.getByRole("alert")).toHaveText(
      "Vui lòng chọn ít nhất một trường được phép chỉnh sửa.",
    );
    expect(await subtaskCount(work)).toBe(0);
    await page.context().close();
  });

  test("UC-B03 A3: máy chủ lỗi khi tạo thì không báo thành công, thử lại được", async ({
    browser,
  }) => {
    const work = await assignedTask("B03 Tạo lỗi", others);
    const page = await openAs(browser, ASSIGNEE, `/app/tasks/${work.taskId}?tab=subtasks`);
    await openForm(page, "B03 Tạo lỗi");
    await page.getByLabel("Quyền trường Tên doanh nghiệp").selectOption("editable");
    await page.route("**/subtasks", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 503, json: { detail: "Dịch vụ tạm dừng" } })
        : route.continue(),
    );
    await button(page, "Xác nhận tạo việc con").click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByLabel("Tiêu đề việc con")).toHaveValue("B03 Tạo lỗi – việc con");
    expect(await subtaskCount(work)).toBe(0);

    await page.unroute("**/subtasks");
    await button(page, "Xác nhận tạo việc con").click();
    await expect(page.getByRole("heading", { name: "B03 Tạo lỗi – việc con" })).toBeVisible();
    expect(await subtaskCount(work)).toBe(1);
    await page.context().close();
  });

  test("UC-B03 bước 5: hạn muộn hơn việc cha chỉ cảnh báo, người nhận chỉ thấy phần được giao", async ({
    browser,
  }) => {
    const work = await assignedTask("B03 Hạn muộn", {
      ...others,
      dueAt: new Date(Date.now() + 2 * DAY),
    });
    await saveCompany(work, "Công ty Của Việc Cha");
    const page = await openAs(browser, ASSIGNEE, `/app/tasks/${work.taskId}?tab=subtasks`);
    await openForm(page, "B03 Hạn muộn");
    await page.getByLabel("Quyền trường Mã số thuế").selectOption("editable");
    await page.getByLabel("Quyền trường Tên doanh nghiệp").selectOption("readonly");
    await pickDueDate(page, new Date(Date.now() + 5 * DAY));
    await expect(page.getByRole("status")).toContainText("muộn hơn hạn của công việc cha");
    await button(page, "Xác nhận tạo việc con").click();
    await expect(page).toHaveURL(new RegExp(`/app/tasks/(?!${work.taskId}$)\\d+$`));
    const subtaskId = Number(page.url().split("/").pop());
    await page.context().close();

    const child = await openAs(
      browser,
      DUNG,
      `/app/drafts/${(await myAssignment(DUNG, subtaskId)).draft_id}`,
    );
    await expect(child.getByLabel(/^Mã số thuế/)).toBeEnabled();
    await expect(child.getByLabel(/^Tên doanh nghiệp/)).toBeDisabled();
    await expect(child.getByLabel(/^Tên doanh nghiệp/)).toHaveValue("Công ty Của Việc Cha");
    await expect(child.locator(".doc-draft-field")).toHaveCount(2);
    expect((await send(DUNG, `/drafts/${work.draftId}`)).status).toBe(404); // the parent Draft
    expect(await companyIn(work)).toBe("Công ty Của Việc Cha");
    await child.context().close();
  });

  test("UC-B03 luồng chính: giao mọi trường cho hai người, mỗi người một bản nháp, việc cha giữ nguyên", async ({
    browser,
  }) => {
    const work = await assignedTask("B03 Hai người", {
      otherMembers: ["subtask@example.test", "assignee-a@example.test"],
    });
    await saveCompany(work, "Công ty Của Việc Cha");
    const page = await openAs(browser, ASSIGNEE, `/app/tasks/${work.taskId}?tab=subtasks`);
    await openForm(page, "B03 Hai người");
    await page.getByRole("checkbox", { name: "Phó ban Chi" }).check();
    const scopes = page.getByRole("combobox", { name: /^Quyền trường / });
    await expect(scopes.first()).toBeVisible();
    const fieldCount = await scopes.count();
    for (const scope of await scopes.all()) await scope.selectOption("editable");
    await button(page, "Xác nhận tạo việc con").click();
    await expect(page.getByRole("heading", { name: "B03 Hai người – việc con" })).toBeVisible();
    const subtaskId = Number(page.url().split("/").pop());
    expect(await subtaskCount(work)).toBe(1);

    await page.goto(`/app/tasks/${work.taskId}?tab=subtasks`);
    await expect(page.getByRole("region", { name: "Việc con" })).toContainText(
      "B03 Hai người – việc con",
    );
    await page.context().close();

    const dung = await myAssignment(DUNG, subtaskId);
    const chi = await myAssignment(CHI, subtaskId);
    expect(dung.draft_id).not.toBe(chi.draft_id);
    const child = await openAs(browser, DUNG, `/app/drafts/${dung.draft_id}`);
    await expect(child.locator(".doc-draft-field")).toHaveCount(fieldCount);
    await child.getByLabel(/^Tên doanh nghiệp/).fill("Công ty Của Dũng");
    await expect(child.getByText("Đã tự động lưu")).toBeVisible();
    await child.context().close();
    const { draft } = await api<{ draft: Draft }>(CHI, `/drafts/${chi.draft_id}`);
    expect(draft.field_values[work.companyKey]).not.toBe("Công ty Của Dũng");
    expect(await companyIn(work)).toBe("Công ty Của Việc Cha");
  });

  test("UC-B03 tiền điều kiện: phải giữ phân công cha và có quyền giao ở Workspace đích", async ({
    browser,
  }) => {
    const work = await assignedTask("B03 Quyền giao", others);
    const locked = await workspaceWith(
      "B03 Không được giao",
      ["assignee-b@example.test", "subtask@example.test"],
      false,
    );

    const assigner = await openAs(browser, ASSIGNER, `/app/tasks/${work.taskId}?tab=subtasks`);
    await expect(assigner.getByRole("tab", { name: "Thảo luận" })).toBeVisible();
    await expect(assigner.getByRole("tab", { name: "Việc con" })).toHaveCount(0);
    await expect(button(assigner, "Tạo việc con")).toHaveCount(0);
    await assigner.context().close();

    const page = await openAs(browser, ASSIGNEE, `/app/tasks/${work.taskId}?tab=subtasks`);
    await button(page, "Tạo việc con").click();
    const target = page.getByLabel("Không gian làm việc đích");
    await expect(target.getByRole("option", { name: "B03 Quyền giao" })).toHaveCount(1);
    await expect(target.getByRole("option", { name: "B03 Không được giao" })).toHaveCount(0);
    await page.context().close();

    const { fields } = await api<{ fields: { template_field_id: number }[] }>(
      ASSIGNEE,
      `/assignments/${work.assignmentId}/subtask-options`,
    );
    const request = (workspaceId: number) => ({
      workspace_id: workspaceId,
      title: "B03 Vượt quyền",
      assignee_ids: [locked.memberIds[1]],
      editable_template_field_ids: [fields[0]!.template_field_id],
    });
    const path = `/assignments/${work.assignmentId}/subtasks`;
    expect((await send(ASSIGNEE, path, "POST", request(locked.id))).status).toBe(403);
    expect((await send(DUNG, path, "POST", request(work.workspaceId))).status).toBe(404);
    expect(await subtaskCount(work)).toBe(0);
  });
});

test.describe("UC-B04 Nộp bài", () => {
  const submissions = async (work: LiveWork) =>
    (
      await api<{ items: { id: number }[] }>(
        ASSIGNEE,
        `/assignments/${work.assignmentId}/submissions`,
      )
    ).items.length;

  test("UC-B04 A1: thiếu trường bắt buộc thì bị chặn và chỉ rõ chỗ thiếu", async ({ browser }) => {
    const work = await assignedTask("B04 Thiếu trường", {
      rules: { "Tên doanh nghiệp": { required: true } },
    });
    const page = await openAs(browser, ASSIGNEE, `/app/drafts/${work.draftId}`);
    await expect(button(page, "Nộp bài")).toBeDisabled();
    await page.getByRole("button", { name: /^Chưa thể nộp:/ }).click();
    const company = page.getByLabel(/^Tên doanh nghiệp/);
    await expect(company).toBeFocused();
    const { version } = (await api<{ draft: Draft }>(ASSIGNEE, `/drafts/${work.draftId}`)).draft;
    const direct = await send(ASSIGNEE, "/submissions", "POST", {
      assignment_id: work.assignmentId,
      expected_draft_version: version,
    });
    expect(direct.status).toBe(422); // the server enforces the same rule
    expect(await submissions(work)).toBe(0);

    await company.fill("Công ty Đã Điền");
    await expect(button(page, "Nộp bài")).toBeEnabled();
    await page.context().close();
  });

  test("UC-B04 A2: lưu bài nộp lỗi thì không báo thành công, thử lại được", async ({ browser }) => {
    const work = await assignedTask("B04 Nộp lỗi");
    const page = await openAs(browser, ASSIGNEE, `/app/drafts/${work.draftId}`);
    await page.route("**/api/submissions", (route) =>
      route.fulfill({ status: 503, json: { detail: "Dịch vụ tạm dừng" } }),
    );
    await button(page, "Nộp bài").click();
    await button(page, "Xác nhận nộp").click();
    await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
    await expect(toast(page)).toHaveCount(0);
    expect(await submissions(work)).toBe(0);

    await page.unroute("**/api/submissions");
    await button(page, "Thử lại").click();
    await expect(toast(page)).toHaveText("Đã nộp bài thành công.");
    expect(await submissions(work)).toBe(1);
    await page.context().close();
  });

  const snapshotCompany = async (work: AssignedWork, id: number) =>
    (
      await api<{ submission: { field_values_snapshot: Record<string, string> } }>(
        ASSIGNER,
        `/submissions/${id}`,
      )
    ).submission.field_values_snapshot[work.companyKey];

  test("UC-B04 nộp lại tạo bài nộp mới, bài cũ giữ nguyên", async ({ browser }) => {
    const work = await submittedTask("B04 Nộp lại", "Công ty Lần Một");
    let page = await openAs(browser, ASSIGNEE, `/app/drafts/${work.draftId}`);
    await page.getByLabel(/^Tên doanh nghiệp/).fill("Công ty Lần Hai");
    await button(page, "Nộp bài").click();
    await button(page, "Xác nhận nộp").click();
    await expect(toast(page)).toHaveText("Đã nộp bài thành công.");
    expect(await submissions(work)).toBe(2);

    await page.context().close();

    page = await openAs(browser, ASSIGNEE, `/app/tasks/${work.taskId}?tab=submissions`);
    const history = page.getByRole("region", { name: "Lịch sử bài nộp" }).getByRole("listitem");
    await expect(history).toHaveCount(2);
    await page.goto(`/app/tasks/${work.taskId}/submissions/${work.submissionId}`);
    await expect(page.getByText("Công ty Lần Một")).toBeVisible();
    await expect(page.getByText("Công ty Lần Hai")).toHaveCount(0);
    await page.context().close();
  });

  test("UC-B04 bước 5: nộp xong vẫn sửa được bản nháp, bài đã nộp không đổi theo", async ({
    browser,
  }) => {
    const work = await submittedTask("B04 Sửa sau nộp", "Công ty Đã Nộp");
    const page = await openAs(browser, ASSIGNEE, `/app/drafts/${work.draftId}`);
    await page.getByLabel(/^Tên doanh nghiệp/).fill("Công ty Sửa Sau");
    await expect(page.getByText("Đã tự động lưu")).toBeVisible();
    await expect.poll(() => companyIn(work)).toBe("Công ty Sửa Sau");
    expect(await snapshotCompany(work, work.submissionId)).toBe("Công ty Đã Nộp");
    expect(await submissions(work)).toBe(1);
    await page.context().close();
  });
});

test.describe("UC-B07 Trao đổi trong công việc", () => {
  const box = (page: Page) => page.getByRole("textbox", { name: "Bình luận" });
  const history = (page: Page) => page.getByRole("list", { name: "Lịch sử thảo luận" });

  test("UC-B07 A1: tin nhắn trống không gửi được", async ({ browser }) => {
    const work = await assignedTask("B07 Tin trống");
    const page = await openAs(browser, ASSIGNER, `/app/tasks/${work.taskId}?tab=discussion`);
    await expect(page.getByText("Chưa có bình luận.")).toBeVisible();
    await box(page).fill("   ");
    await expect(button(page, "Gửi bình luận")).toBeDisabled();
    const comments = `/tasks/${work.taskId}/comments`;
    expect((await send(ASSIGNER, comments, "POST", { body: "   " })).status).toBe(422);
    expect((await api<{ items: unknown[] }>(ASSIGNER, comments)).items).toEqual([]);
    await page.context().close();
  });

  test("UC-B07 A3: gửi lỗi thì giữ nội dung, kiểm tra lịch sử rồi gửi lại", async ({ browser }) => {
    const work = await assignedTask("B07 Gửi lỗi");
    const page = await openAs(browser, ASSIGNER, `/app/tasks/${work.taskId}?tab=discussion`);
    await page.route("**/comments", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 503, json: { detail: "Dịch vụ tạm dừng" } })
        : route.continue(),
    );
    await box(page).fill("Nhớ đính kèm giấy đăng ký.");
    await button(page, "Gửi bình luận").click();
    await expect(toast(page)).toHaveText("Không thể gửi bình luận.");
    await expect(box(page)).toHaveValue("Nhớ đính kèm giấy đăng ký.");

    await page.unroute("**/comments");
    await button(page, "Kiểm tra lịch sử trước khi gửi lại").click();
    await button(page, "Gửi bình luận").click();
    await expect(history(page).getByRole("listitem")).toHaveCount(1);
    await expect(box(page)).toHaveValue("");
    await page.context().close();
  });

  test("UC-B07 nhắc đến trường và bài nộp thì người nhận bấm mở được", async ({ browser }) => {
    const work = await submittedTask("B07 Nhắc đến", "Công ty Nhắc Đến");
    const path = `/app/tasks/${work.taskId}?tab=discussion&assignmentId=${work.assignmentId}`;
    const page = await openAs(browser, ASSIGNER, path);
    await box(page).fill("Xem lại ");
    await button(page, "Nhắc đến").click();
    await page.getByRole("searchbox").fill("doanh nghiệp");
    await page.getByRole("button", { name: /Tên doanh nghiệp/ }).click();
    await button(page, "Nhắc đến").click();
    await page.getByRole("combobox", { name: /Loại/ }).selectOption("submission");
    await page.getByRole("button", { name: /SUB-/ }).click();
    await button(page, "Gửi bình luận").click();
    await expect(history(page)).toContainText("Tên doanh nghiệp");
    await page.context().close();

    const assignee = await openAs(browser, ASSIGNEE, path);
    await expect(history(assignee).getByRole("link", { name: /SUB-/ })).toHaveAttribute(
      "href",
      `/app/tasks/${work.taskId}/submissions/${work.submissionId}`,
    );
    const field = history(assignee).getByRole("link", { name: /Tên doanh nghiệp/ });
    await expect(field).toHaveAttribute("href", `/app/drafts/${work.draftId}?field=${work.companyKey}`);
    await field.click();
    const companyInput = assignee.getByLabel(/^Tên doanh nghiệp/);
    await expect(companyInput).toHaveValue("Công ty Nhắc Đến");
    await expect(companyInput).toBeFocused();
    await assignee.context().close();
  });

  test("UC-B07 A2: người không tham gia không xem được thảo luận", async ({ browser }) => {
    const work = await assignedTask("B07 Người ngoài", { otherMembers: ["subtask@example.test"] });
    const comments = `/tasks/${work.taskId}/comments`;
    await api(ASSIGNER, comments, "POST", { body: "Chỉ người tham gia đọc được." });
    for (const uid of [OUTSIDER, DUNG]) {
      const page = await openAs(browser, uid, `/app/tasks/${work.taskId}?tab=discussion`);
      await expect(page.getByRole("alert")).toBeVisible();
      await expect(page.getByText("Chỉ người tham gia đọc được.")).toHaveCount(0);
      expect((await send(uid, comments)).ok).toBe(false);
      await page.context().close();
    }
  });
});

test.describe("UC-B08 Theo dõi tiến độ", () => {
  test("UC-B08 A1: Workspace chưa có việc thì hiện trạng thái trống", async ({ browser }) => {
    const { id } = await workspaceWith("B08 Chưa có việc", []);
    const page = await openAs(browser, ASSIGNER, `/app/workspaces/${id}?tab=tasks`);
    await expect(page.getByText("Chưa có công việc nào trong Workspace này.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Giao việc mới", exact: true })).toBeVisible();
    await page.context().close();
  });

  test("UC-B08 A2: việc con đã duyệt, việc cha vẫn giữ trạng thái riêng", async ({ browser }) => {
    const work = await assignedTask("B08 Việc cha", { otherMembers: ["subtask@example.test"] });
    const child = await delegatedCompany(work, "B08 Việc con");
    const { draft } = await api<{ draft: Draft }>(DUNG, `/drafts/${child.draftId}`);
    const saved = await api<{ draft: Draft }>(DUNG, `/drafts/${child.draftId}`, "PUT", {
      expected_version: draft.version,
      field_values: { [work.companyKey]: "Công ty Từ Việc Con" },
    });
    const { submission } = await api<{ submission: { id: number } }>(DUNG, "/submissions", "POST", {
      assignment_id: child.assignmentId,
      expected_draft_version: saved.draft.version,
    });
    await api(ASSIGNEE, `/submissions/${submission.id}/review`, "POST", { decision: "approved" });

    const page = await openAs(browser, ASSIGNER, `/app/tasks/${work.taskId}`);
    const section = page.getByRole("region", { name: "Chi tiết công việc" });
    await expect(section.getByText(/Đã duyệt: 1/)).toBeVisible();
    const parent = section.getByRole("listitem").filter({ hasText: "Phó ban Khánh" });
    await expect(parent).toContainText("Mới giao");
    await expect(parent).not.toContainText("Đã duyệt");
    expect((await companyIn(work)) ?? "").toBe(""); // nothing is applied by itself
    await page.context().close();
  });

  test("UC-B08 giao lại việc: phân công cũ bị huỷ, người mới có bản nháp mới", async ({
    browser,
  }) => {
    const work = await assignedTask("B08 Giao lại", { otherMembers: ["assignee-a@example.test"] });
    await saveCompany(work, "Công ty Của Khánh");
    const page = await openAs(browser, ASSIGNER, `/app/tasks/${work.taskId}`);
    await button(page, "Giao lại").click();
    await expect(button(page, "Xác nhận giao lại")).toBeDisabled();
    await page.getByLabel("Chọn người nhận mới").selectOption({ label: "Phó ban Chi" });
    await button(page, "Xác nhận giao lại").click();
    await expect(toast(page)).toHaveText("Đã giao lại phân công.");
    const rows = page.getByRole("region", { name: "Chi tiết công việc" }).getByRole("listitem");
    await expect(rows.filter({ hasText: "Phó ban Khánh" })).toContainText("Đã hủy");
    await expect(rows.filter({ hasText: "Phó ban Chi" })).toContainText("Mới giao");

    const chi = await myAssignment(CHI, work.taskId);
    expect(chi.draft_id).not.toBe(work.draftId);
    const { draft } = await api<{ draft: Draft }>(CHI, `/drafts/${chi.draft_id}`);
    expect(draft.field_values[work.companyKey] ?? "").toBe("");
    await page.context().close();
  });

  test("UC-B08 bước 5: lọc việc quá hạn, huỷ việc thì việc con bị huỷ theo", async ({ browser }) => {
    const due = new Date(Date.now() + 6_000); // the server refuses a due date in the past
    const work = await assignedTask("B08 Quá hạn", {
      dueAt: due,
      otherMembers: ["subtask@example.test"],
    });
    const child = await delegatedCompany(work, "B08 Con của việc quá hạn");
    await expect
      .poll(async () => (await progressOf(work.taskId)).assignments[0]!.overdue, { timeout: 15_000 })
      .toBe(true);
    const page = await openAs(browser, ASSIGNER, `/app/workspaces/${work.workspaceId}?tab=tasks`);
    await page.getByRole("checkbox", { name: "Quá hạn" }).check();
    await expect(row(page, "B08 Con của việc quá hạn")).toHaveCount(0); // it has no due date
    await row(page, "B08 Quá hạn").getByRole("link", { name: "Chi tiết" }).click();
    await expect(page.getByText("1 Quá hạn")).toBeVisible();

    await button(page, "Hủy công việc").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Hủy công việc" }).click();
    await expect(toast(page)).toHaveText("Đã hủy công việc.");
    expect((await myAssignment(DUNG, child.taskId)).status).toBe("cancelled");
    expect((await progressOf(work.taskId)).assignments[0]!.status).toBe("cancelled");
    await page.goto("/app/tasks?view=delegated");
    await page.getByLabel("Tìm kiếm công việc đã giao").fill("B08 Quá hạn");
    await expect(row(page, "B08 Quá hạn")).toHaveCount(0); // active Tasks only
    await page.getByLabel("Lọc trạng thái công việc đã giao").selectOption("cancelled");
    await expect(row(page, "B08 Quá hạn")).toContainText("Đã hủy");
    await page.context().close();
  });
});
