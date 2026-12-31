import { expect, type Page, test } from "@playwright/test";

import {
  api,
  approvedTemplate,
  assignedTask,
  ASSIGNEE,
  ASSIGNER,
  button,
  type Draft,
  draftFrom,
  DOCX_MIME,
  fixture,
  myAssignment,
  openAs,
  PRESET,
  publishedToTrinh,
  saveDraft,
  send,
  submitCompany,
  submittedTask,
  type Template,
  toast,
  workspaceWith,
} from "./support";

/**
 * Longer user journeys through the screens around each use case (menus, filters, lists, panels).
 * Every test creates its own data. Runs last: it must not add to the seeded Inbox before
 * apply-inbox.e2e.ts counts it.
 */
const AUTHOR = "ws-admin";
const PERSONAL = "ws-outsider";

const idInUrl = (page: Page) => Number(new URL(page.url()).pathname.split("/").pop());

test.describe("UC-A02 Hành trình soạn Mẫu biểu", () => {
  test("UC-A02 bước 4-5: dựng cấu trúc Mẫu biểu từ Preset rồi lưu và mở lại", async ({
    browser,
  }) => {
    const presets = await api<{ id: number; name: string }[]>(AUTHOR, "/presets");
    const { id } = await api<Template>(AUTHOR, "/templates/from-preset", "POST", {
      preset_id: presets.find((preset) => preset.name === PRESET)!.id,
      document_type_key: "quyet_dinh",
      name: "A02 Dựng cấu trúc",
      org_constants: { issuing_org: "TRƯỜNG KIỂM THỬ", signer_title: "HIỆU TRƯỞNG" },
    });
    const page = await openAs(browser, AUTHOR, `/app/forms/${id}`);

    await page.getByRole("button", { name: "+ Thêm mục" }).click();
    const sections = page.getByRole("article", { name: /^Mục \d+$/ });
    const count = await sections.count();
    await page.getByLabel(`Tiêu đề mục ${count}`).fill("Tổ chức thực hiện");
    const added = sections.last();
    await added.getByRole("button", { name: "+ Thêm đoạn cố định" }).click();
    await added.getByRole("button", { name: "+ Thêm trường con" }).click();
    await added.getByRole("textbox").last().fill("Ghi rõ đơn vị chủ trì");
    await page.getByLabel(`Đưa mục ${count} lên`).click();
    await expect(page.getByLabel(`Tiêu đề mục ${count - 1}`)).toHaveValue("Tổ chức thực hiện");
    await page.getByLabel(`Đưa mục ${count - 1} xuống`).click();
    await expect(page.getByLabel(`Tiêu đề mục ${count}`)).toHaveValue("Tổ chức thực hiện");

    await page.getByLabel("Kiểu đề mục").selectOption({ index: 1 });
    await page.getByLabel("Nơi nhận cố định").fill("- Như Điều 3;\n- Ban Giám hiệu;");
    await page.getByLabel("Họ tên người ký cố định").fill("Người Ký Thử");
    await page.getByTitle("Thu nhỏ tài liệu").click();
    await page.getByTitle("Phóng to tài liệu").click();
    await page.getByTitle("Tự vừa chiều rộng khung xem trước").click();
    await button(page, "← Lưu và quay lại thư viện").click();
    await expect(page).toHaveURL(/\/app\/forms$/);

    const saved = JSON.stringify(await api<Template>(AUTHOR, `/templates/${id}`));
    for (const kept of ["Tổ chức thực hiện", "Ban Giám hiệu", "Người Ký Thử"])
      expect(saved).toContain(kept);
    await page.goto(`/app/forms/${id}`);
    await expect(page.getByLabel(`Tiêu đề mục ${count}`)).toHaveValue("Tổ chức thực hiện");
    await page.getByLabel(`Xóa mục ${count}`).click();
    await expect(sections).toHaveCount(count - 1);
    await page.context().close();
  });

  test("UC-A02 A1: kéo thả DOCX rồi duyệt trường bằng bộ lọc và bản xem trước", async ({
    browser,
  }) => {
    const page = await openAs(browser, AUTHOR, "/app/forms/new");
    const dropped = await page.evaluateHandle(
      ({ base64, type }) => {
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        const data = new DataTransfer();
        data.items.add(new File([bytes], "A02 Kéo thả.docx", { type }));
        return data;
      },
      { base64: fixture("phieu-cau-lac-bo.docx").toString("base64"), type: DOCX_MIME },
    );
    const zone = page.locator(".doc-dropzone");
    await zone.dispatchEvent("dragover", { dataTransfer: dropped });
    await expect(zone).toHaveClass(/is-dragover/);
    await zone.dispatchEvent("dragleave", { dataTransfer: dropped });
    await expect(zone).not.toHaveClass(/is-dragover/);
    await zone.dispatchEvent("drop", { dataTransfer: dropped });
    await expect(page).toHaveURL(/\/app\/forms\/\d+$/);

    const filters = page.getByRole("group", { name: "Lọc trạng thái Field" });
    await expect(filters.getByRole("button", { name: /^Đã duyệt \(0\)/ })).toBeVisible();
    await filters.getByRole("button", { name: /^Đã duyệt/ }).click();
    await expect(page.getByText("Không có Field phù hợp bộ lọc.")).toBeVisible();
    await filters.getByRole("button", { name: /^Chờ duyệt/ }).click();
    await filters.getByRole("button", { name: /^Tất cả/ }).click();

    const source = page.getByRole("region", { name: "Bản xem trước DOCX nguồn" });
    await source.locator("[data-field-id]").first().click();
    await expect(button(page, "Duyệt Field")).toBeVisible();
    await button(page, "Duyệt Field").click();
    await page.getByTitle("Thu nhỏ tài liệu").first().click();
    await page.getByTitle("Phóng to tài liệu").first().click();
    const id = idInUrl(page);
    await button(page, "← Lưu và quay lại thư viện").click(); // approvals are saved on the way out
    await expect(page).toHaveURL(/\/app\/forms$/);
    await expect
      .poll(async () =>
        (await api<Template>(AUTHOR, `/templates/${id}`)).review.candidates.filter(
          (item) => item.status === "accepted",
        ).length,
      )
      .toBe(1);
    await page.context().close();
  });
});

test.describe("UC-A04 Hành trình Checklist", () => {
  test("UC-A04 A2: đổi loại quy tắc ngày, số chữ số và định dạng, lỗi nào cũng phải sửa mới lưu", async ({
    browser,
  }) => {
    const template = await approvedTemplate(AUTHOR, "phieu-cau-lac-bo.docx", "A04 Đổi loại.docx");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}/checklist`);
    const card = (label: string) =>
      page.locator(".doc-checklist-card").filter({ has: page.getByText(label, { exact: true }) });
    const save = button(page, "Duyệt & lưu Checklist");

    const birthday = card("Ngày sinh");
    await button(birthday, "+ Thêm quy tắc").click();
    await button(birthday, "+ Thêm quy tắc").click();
    await birthday.getByLabel("Giá trị Từ ngày cho Ngày sinh").fill("2027-01-01");
    await birthday.getByLabel("Giá trị Đến ngày cho Ngày sinh").fill("2026-01-01");
    await expect(birthday.getByRole("alert")).toContainText("không được sau ngày kết thúc");
    await expect(save).toBeDisabled();
    await birthday.getByLabel("Giá trị Đến ngày cho Ngày sinh").fill("2027-12-31");

    const money = card("Số tiền đóng quỹ");
    await button(money, "+ Thêm quy tắc").click();
    await money.getByLabel("Loại quy tắc cho Số tiền đóng quỹ").selectOption("decimal_places");
    const places = money.getByLabel("Giá trị Chữ số thập phân tối đa cho Số tiền đóng quỹ");
    await places.fill("9");
    await expect(money.getByRole("alert")).toContainText("từ 0 đến 6");
    await places.fill("");
    await expect(money.getByRole("alert")).toContainText("chưa hợp lệ");
    await places.fill("0");

    const name = card("Họ và tên");
    await button(name, "+ Thêm quy tắc").click();
    await name.getByLabel("Loại quy tắc cho Họ và tên").selectOption("format");
    await name.getByLabel("Giá trị định dạng cho Họ và tên").selectOption("uppercase");
    await button(name, "+ Thêm tiêu chí").click();
    await name.getByLabel("Tiêu chí ngữ nghĩa 1 cho Họ và tên").fill("Ghi đủ họ, đệm và tên");

    await save.click();
    await expect(page.getByText("Đã duyệt checklist")).toBeVisible();
    await page.reload();
    await expect(birthday.getByLabel("Giá trị Từ ngày cho Ngày sinh")).toHaveValue("2027-01-01");
    await expect(name.getByLabel("Giá trị định dạng cho Họ và tên")).toHaveValue("uppercase");
    await page.context().close();
  });
});

test.describe("UC-A05 Thư viện Mẫu biểu", () => {
  test("UC-A05 bước 5: lọc, tìm, đổi tên rồi xoá Mẫu biểu trong thư viện", async ({ browser }) => {
    await approvedTemplate(PERSONAL, "bm-02-phieu-dang-ky.docx", "A05 Thư viện.docx");
    const page = await openAs(browser, PERSONAL, "/app/forms");
    const list = page.getByRole("list", { name: "Mẫu biểu" });
    const entry = (name: string) => list.getByRole("article").filter({ hasText: name });
    const filters = page.getByRole("group", { name: "Lọc trạng thái mẫu biểu" });

    await filters.getByRole("button", { name: /^Đang cấu hình/ }).click();
    await page.getByLabel("Tìm kiếm mẫu biểu hoặc bản nháp").fill("a05 thư viện");
    await expect(list.getByRole("article")).toHaveCount(1);
    await filters.getByRole("button", { name: /^Tất cả/ }).click();

    const menu = async (name: string, action: string) => {
      await button(page, `Tùy chọn ${name}`).click();
      await page.getByRole("menuitem", { name: action }).click();
    };
    await menu("A05 Thư viện.docx", "Đổi tên");
    const form = page.getByRole("form", { name: /^Đổi tên mẫu biểu/ });
    await form.getByLabel("Tên mới").fill("   ");
    await expect(button(form, "Lưu")).toBeDisabled();
    await button(form, "Hủy").click();
    await expect(form).toHaveCount(0);
    await menu("A05 Thư viện.docx", "Đổi tên");
    await form.getByLabel("Tên mới").fill("A05 Thư viện mới");
    await button(form, "Lưu").click();
    await expect(entry("A05 Thư viện mới")).toBeVisible();

    const deleteDialog = page.getByRole("alertdialog");
    await menu("A05 Thư viện mới", "Xóa");
    await expect(deleteDialog).toContainText('Xóa mẫu biểu "A05 Thư viện mới"?');
    await deleteDialog.getByRole("button", { name: "Hủy" }).click();
    await expect(deleteDialog).toHaveCount(0);
    await expect(entry("A05 Thư viện mới")).toBeVisible();
    await menu("A05 Thư viện mới", "Xóa");
    await deleteDialog.getByRole("button", { name: "Xóa" }).click();
    await expect(deleteDialog).toHaveCount(0);
    await expect(entry("A05 Thư viện mới")).toHaveCount(0);
    const names = (await api<Template[]>(PERSONAL, "/templates")).map((item) => item.name);
    expect(names).not.toContain("A05 Thư viện mới");
    await page.context().close();
  });
});

test.describe("UC-A06 Hành trình điền biểu mẫu", () => {
  test("UC-A06 bước 4-5: thu gọn, mở và cập nhật bản xem trước rồi quay lại điền tiếp", async ({
    browser,
  }) => {
    const template = await publishedToTrinh(AUTHOR, "A06 Xem trước");
    const draft = await draftFrom(AUTHOR, template, "A06 Xem trước", { trich_yeu: "Bản đầu" });
    const page = await openAs(browser, AUTHOR, `/drafts/${draft.id}`); // the old address still works
    await expect(page).toHaveURL(new RegExp(`/app/drafts/${draft.id}$`));
    await expect(page.getByTitle(/^PDF preview /)).toBeVisible({ timeout: 30_000 });
    await button(page, "Thu gọn").first().click();
    await expect(page.getByTitle(/^PDF preview /)).toHaveCount(0);
    await button(page, "Mở preview").click();

    await page.getByLabel(/^Trích yếu/).fill("Bản sau khi sửa");
    await expect(page.getByText("Đã tự động lưu")).toBeVisible();
    await button(page, "Cập nhật preview").click();
    await expect(page.getByText("Khớp với phiên bản bản nháp hiện tại.")).toBeVisible({
      timeout: 30_000,
    });
    await button(page, "Mở thanh kiểm tra và xuất").click();
    await expect(button(page, "Xuất văn bản")).toBeVisible();
    await button(page, "Thu gọn thanh kiểm tra và xuất").click();

    await page.getByLabel(/^Trích yếu/).fill("Gõ rồi rời trang ngay");
    await page.getByRole("link", { name: "Thư viện tài liệu" }).click();
    await expect
      .poll(async () => (await api<{ draft: Draft }>(AUTHOR, `/drafts/${draft.id}`)).draft)
      .toMatchObject({ field_values: { trich_yeu: "Gõ rồi rời trang ngay" } });
    await page.context().close();
  });
});

test.describe("UC-A08 Quyết định từng gợi ý", () => {
  test("UC-A08 bước 4: bỏ một gợi ý, sửa tay làm gợi ý cũ, rồi đóng bảng gợi ý", async ({
    browser,
  }) => {
    const template = await publishedToTrinh(AUTHOR, "A08 Từng gợi ý");
    const draft = await draftFrom(AUTHOR, template, "A08 Từng gợi ý", {
      trich_yeu: "Kính gữi  đề xuất hội thao",
    });
    const page = await openAs(browser, AUTHOR, `/app/drafts/${draft.id}`);
    await button(page, "Kiểm tra ngữ nghĩa (AI)").click();
    await button(page, "Gợi ý sửa lỗi").click();
    const cards = page.locator('[data-field-key="trich_yeu"] .doc-suggestion-card');
    await expect(cards.first()).toBeVisible();
    const offered = await cards.count();

    await page.locator(".doc-suggestion-jump").first().click();
    await expect(page.getByLabel(/^Trích yếu/)).toBeFocused();
    await cards.first().getByRole("button", { name: /Bỏ/ }).click();
    await expect(page.getByText("· Đã bỏ: 1")).toBeVisible();
    await page.getByLabel(/^Trích yếu/).fill("Kính gữi  đề xuất khác");
    await expect(page.getByText(`· Đã cũ do chỉnh sửa: ${offered - 1}`)).toBeVisible();
    await button(page, "Đóng").click();
    await expect(page.locator(".doc-suggestion-jump")).toHaveCount(0);
    await expect(page.getByLabel(/^Trích yếu/)).toHaveValue("Kính gữi  đề xuất khác");
    await page.context().close();
  });
});

test.describe("UC-B01 Quyền giao việc trong Workspace", () => {
  test("UC-B01 tiền điều kiện: quản trị mời thành viên, cấp và thu quyền giao việc, gỡ thành viên", async ({
    browser,
  }) => {
    const { id } = await workspaceWith("B01 Thành viên", [
      "assignee-a@example.test",
      "assignee-b@example.test",
    ]);
    const members = async () =>
      (
        await api<{ items: { display_name: string; can_assign: boolean; is_active: boolean }[] }>(
          ASSIGNER,
          `/workspaces/${id}/members?active=true`,
        )
      ).items;
    const page = await openAs(browser, ASSIGNER, `/app/workspaces/${id}?tab=members`);
    const panel = page.getByRole("region", { name: "Thành viên", exact: true });
    const email = page.getByLabel("Email thành viên");
    await email.fill("khong-co@example.test");
    await button(panel, "Mời").click();
    await expect(panel.getByRole("alert")).toHaveText(
      "Không tìm thấy tài khoản đang hoạt động với email này.",
    );
    await email.fill("");

    const permission = page.getByLabel("Quyền giao việc của Phó ban Khánh");
    await permission.click();
    await expect(
      toast(page).filter({ hasText: "Đã cập nhật quyền giao việc." }),
    ).toBeVisible();
    await expect(permission).not.toBeChecked();
    expect((await members()).find((m) => m.display_name === "Phó ban Khánh")?.can_assign).toBe(false);

    await button(page, "Gỡ Phó ban Chi").click();
    const confirm = page.getByRole("group", { name: "Xác nhận gỡ thành viên" });
    await button(confirm, "Hủy").click();
    await expect(confirm).toHaveCount(0);
    await button(page, "Gỡ Phó ban Chi").click();
    await button(confirm, "Xác nhận gỡ").click();
    await expect(button(page, "Gỡ Phó ban Chi")).toHaveCount(0);
    expect((await members()).map((m) => m.display_name)).not.toContain("Phó ban Chi");
    await page.context().close();
  });
});

test.describe("UC-B02 Từ Tổng quan đến việc được giao", () => {
  test("UC-B02 bước 1-4: Tổng quan đưa việc cần sửa lên đầu, mở hồ sơ và danh sách Workspace", async ({
    browser,
  }) => {
    const work = await submittedTask("B02 Cần sửa lại", "Công ty Cần Sửa");
    await api(ASSIGNER, `/submissions/${work.submissionId}/review`, "POST", {
      decision: "revision_requested",
      feedback: "Bổ sung địa chỉ.",
    });
    const page = await openAs(browser, ASSIGNEE, "/app/overview");
    const queue = page.getByRole("region", { name: "Hàng chờ xử lý" });
    await expect(queue.getByRole("listitem").first()).toContainText("B02 Cần sửa lại");

    await button(page, "Thu gọn thanh điều hướng").click();
    await button(page, "Mở rộng thanh điều hướng").click();
    const avatar = page.locator(".app-avatar-link");
    const profile = page.getByRole("dialog", { name: "Hồ sơ cá nhân" });
    await avatar.click();
    await expect(profile).toContainText("assignee-b@example.test");
    await page.keyboard.press("Escape");
    await expect(profile).toHaveCount(0);
    await avatar.click();
    await profile.getByRole("link", { name: "Mở danh sách workspace" }).click();
    await expect(page).toHaveURL(/\/app\/workspaces$/);
    await page.getByLabel("Tìm không gian làm việc").fill("B02 Cần sửa lại");
    const found = page.getByRole("link", { name: "B02 Cần sửa lại" });
    const loadMore = button(page, "Tải thêm để tìm"); // the list is paged; search what is loaded
    await expect(found.or(loadMore)).toBeVisible();
    while (!(await found.isVisible())) {
      await loadMore.click();
      await expect(found.or(loadMore)).toBeVisible();
    }

    await page.goto("/app/tasks");
    const search = page.getByLabel("Tìm kiếm theo tên công việc");
    await search.fill("B02 Cần sửa lại");
    await page.getByRole("checkbox", { name: "Chỉ quá hạn" }).check();
    await expect(page.getByText("Không có công việc nào phù hợp.")).toBeVisible();
    await page.getByRole("checkbox", { name: "Chỉ quá hạn" }).uncheck();
    await page.getByRole("button", { name: /^Sắp xếp theo ngày giao/ }).click();
    await button(page, "Xóa lọc").click();
    await expect(search).toHaveValue("");
    await page.context().close();
  });
});

test.describe("UC-B05 Thông báo và lịch sử bài nộp", () => {
  test("UC-B05 bước 1: chuông thông báo dẫn người giao đến đúng bản đã nộp", async ({
    browser,
  }) => {
    const work = await submittedTask("B05 Chuông", "Công ty Chuông");
    const page = await openAs(browser, ASSIGNER, "/app/workspaces");
    const bell = button(page, "Thông báo");
    const popover = page.getByRole("dialog", { name: "Thông báo" });
    await expect(page.locator(".app-notif-badge")).toBeVisible();
    await bell.click();
    await expect(page.locator(".app-notif-badge")).toHaveCount(0);
    await button(popover, "Làm mới").click();
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    await bell.click();
    await popover.locator(`a[href="/app/tasks/${work.taskId}/submissions/${work.submissionId}"]`).click();
    await expect(page.getByText("Công ty Chuông")).toBeVisible();
    await bell.click();
    await popover.getByRole("link", { name: /Xem tất cả/ }).click();
    await expect(page).toHaveURL(/\/app\/inbox$/);
    await page.context().close();
  });

  test("UC-B05 bước 1: lịch sử nhiều lần nộp được tải thêm từng trang", async ({ browser }) => {
    const work = await submittedTask("B05 Nhiều lần", "Công ty Lần 1");
    for (let round = 2; round <= 27; round += 1)
      await submitCompany(work, `Công ty Lần ${round}`);
    const page = await openAs(browser, ASSIGNER, `/app/tasks/${work.taskId}?tab=submissions`);
    const rows = page.getByRole("region", { name: "Lịch sử bài nộp" }).getByRole("listitem");
    const more = page.getByRole("button", { name: /Tải thêm/ });
    await expect(more).toBeVisible();
    const first = await rows.count();
    await more.click();
    await expect(rows).toHaveCount(27);
    expect(first).toBeLessThan(27);
    await page.context().close();
  });
});

test.describe("UC-B06 Tích hợp nội dung có định dạng", () => {
  test("UC-B06 bước 1-5: người giao gốc tạo bản tổng hợp và áp dụng danh sách có gạch đầu dòng", async ({
    browser,
  }) => {
    const workspace = await workspaceWith("B06 Danh sách", ["assignee-b@example.test"]);
    const template = await publishedToTrinh(ASSIGNER, "B06 Danh sách");
    const { task } = await api<{ task: { id: number } }>(
      ASSIGNER,
      `/workspaces/${workspace.id}/tasks`,
      "POST",
      { template_id: template.id, title: "B06 Danh sách", assignee_ids: workspace.memberIds },
    );
    const mine = await myAssignment(ASSIGNEE, task.id);
    const item = (text: string) => ({
      type: "listItem",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    });
    const list = JSON.stringify({
      type: "doc",
      content: [{ type: "bulletList", content: [item("Mua máy chiếu"), item("Mua loa")] }],
    });
    const { draft } = await api<{ draft: Draft }>(ASSIGNEE, `/drafts/${mine.draft_id}`);
    const saved = await saveDraft(ASSIGNEE, draft, {
      trich_yeu: "Mua sắm thiết bị",
      noi_dung_de_xuat: list,
    });
    const { submission } = await api<{ submission: { id: number } }>(ASSIGNEE, "/submissions", "POST", {
      assignment_id: mine.id,
      expected_draft_version: saved.version,
    });
    await api(ASSIGNER, `/submissions/${submission.id}/review`, "POST", { decision: "approved" });

    const page = await openAs(browser, ASSIGNER, `/app/tasks/${task.id}?tab=apply`);
    await expect(page.getByText("Hãy chọn hoặc tạo một bản nháp cá nhân")).toBeVisible();
    await button(page, "Tạo bản nháp cá nhân mới").click();
    const card = page.getByRole("article", { name: /^Trường Nội dung/ });
    await expect(card.getByTestId("incoming-value")).toContainText("• Mua máy chiếu");
    await card.getByRole("button", { name: "Áp dụng vào bản nháp" }).click();
    await expect(toast(page)).toContainText(/phiên bản/);
    await expect(card.getByTestId("current-value")).toContainText("• Mua loa");
    await page.context().close();
  });
});

test.describe("UC-B07 Thảo luận dài", () => {
  test("UC-B07 bước 2: thảo luận nhiều tin được tải thêm, tin mới nhất vẫn gửi được", async ({
    browser,
  }) => {
    const work = await assignedTask("B07 Thảo luận dài");
    const comments = `/tasks/${work.taskId}/comments`;
    for (let index = 1; index <= 55; index += 1)
      expect((await send(ASSIGNER, comments, "POST", { body: `Trao đổi số ${index}.` })).ok).toBe(true);
    const page = await openAs(browser, ASSIGNEE, `/app/tasks/${work.taskId}?tab=discussion`);
    const history = page.getByRole("list", { name: "Lịch sử thảo luận" });
    const rows = history.getByRole("listitem");
    await expect(rows.first()).toBeVisible();
    const before = await rows.count();
    for (let loaded = before; loaded < 55; loaded = await rows.count()) {
      await button(page, "Tải thêm bình luận").click();
      await expect(rows).not.toHaveCount(loaded);
    }
    await expect(rows).toHaveCount(55);
    expect(before).toBeLessThan(55);
    await page.getByRole("textbox", { name: "Bình luận" }).fill("Đã đọc hết.");
    await button(page, "Gửi bình luận").click();
    await expect(history).toContainText("Đã đọc hết.");
    await page.context().close();
  });
});

test.describe("UC-B08 Việc đã giao của tôi", () => {
  test("UC-B08 bước 1: chuyển sang việc đã giao, lọc việc do tôi giao và mở chi tiết", async ({
    browser,
  }) => {
    await assignedTask("B08 Do tôi giao");
    const page = await openAs(browser, ASSIGNER, "/app/tasks");
    await page.getByRole("tab", { name: "Tôi đã giao / Điều phối" }).click();
    await expect(page).toHaveURL(/view=delegated/);
    // The Workspace of this Task has the same name, so the link is picked by where it leads.
    const task = page.locator('a[href^="/app/tasks/"]', { hasText: "B08 Do tôi giao" });
    const search = page.getByLabel("Tìm kiếm công việc đã giao");
    await search.fill("B08 Do tôi giao");
    const mine = page.getByRole("checkbox", { name: "Chỉ việc do tôi giao" });
    await mine.check();
    await expect(task).toBeVisible();
    await mine.uncheck();
    await search.fill("không có việc nào tên này");
    await expect(task).toHaveCount(0);
    await search.fill("B08 Do tôi giao");
    await task.click();
    await expect(page.getByRole("heading", { name: "Tiến độ thực hiện" })).toBeVisible();
    await page.context().close();
  });
});
