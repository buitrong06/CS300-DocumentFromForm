import { expect, type Page, test } from "@playwright/test";

import {
  api,
  ASSIGNEE,
  ASSIGNER,
  button,
  openAs,
  submitCompany,
  submittedTask,
  toast,
} from "./support";

/**
 * Reviewing a Submission (UC-B05): the decisions themselves. Opening a snapshot and outsider access
 * are in group-b-communication.e2e.ts. Each test creates its own Workspace, Task and Submission.
 */
interface Detail {
  is_latest: boolean;
  review: { decision: string; feedback: string | null } | null;
}
interface Progress {
  assignments: { status: string }[];
}

const detail = (id: number) => api<Detail>(ASSIGNER, `/submissions/${id}`);
const assignmentStatus = async (taskId: number) =>
  (await api<Progress>(ASSIGNER, `/tasks/${taskId}/progress`)).assignments[0]!.status;
const feedbackBox = (page: Page) => page.getByLabel("Nhận xét / Yêu cầu chỉnh sửa");
const result = (page: Page) => page.getByRole("region", { name: "Kết quả duyệt" });

test("UC-B05 luồng chính: người giao xem bản đã nộp, góp ý và phê duyệt", async ({ browser }) => {
  const work = await submittedTask("B05 Phê duyệt", "Công ty Đạt Yêu Cầu");
  const page = await openAs(browser, ASSIGNER, `/app/tasks/${work.taskId}?tab=submissions`);
  const row = page.getByRole("region", { name: "Lịch sử bài nộp" }).getByRole("listitem");
  await expect(row).toContainText("Chờ duyệt");
  await row.getByRole("link", { name: "Xem chi tiết" }).click();
  await expect(page.getByText("Bản nộp mới nhất")).toBeVisible();
  await expect(page.getByText("Công ty Đạt Yêu Cầu")).toBeVisible();
  await feedbackBox(page).fill("Số liệu đã đủ.");
  await button(page, "Phê duyệt").click();

  await expect(toast(page)).toHaveText("Đã duyệt bài nộp.");
  await expect(result(page)).toContainText("Đã duyệt");
  await expect(result(page)).toContainText("Số liệu đã đủ.");
  await expect(button(page, "Phê duyệt")).toHaveCount(0); // one review per Submission
  expect(await assignmentStatus(work.taskId)).toBe("approved");
  await page.context().close();
});

test("UC-B05 A1: yêu cầu sửa phải có góp ý, người nhận được báo và nộp lại được", async ({
  browser,
}) => {
  const work = await submittedTask("B05 Yêu cầu sửa", "Công ty Còn Thiếu");
  const path = `/app/tasks/${work.taskId}/submissions/${work.submissionId}`;
  const page = await openAs(browser, ASSIGNER, path);
  await button(page, "Yêu cầu chỉnh sửa").click();
  await expect(toast(page)).toHaveText("Không thể gửi kết quả duyệt.");
  expect((await detail(work.submissionId)).review).toBeNull();

  await feedbackBox(page).fill("Bổ sung mã số thuế.");
  await button(page, "Yêu cầu chỉnh sửa").click();
  await expect(result(page)).toContainText("Cần chỉnh sửa");
  expect(await assignmentStatus(work.taskId)).toBe("revision_needed");
  await page.context().close();

  const assignee = await openAs(browser, ASSIGNEE, "/app/inbox");
  await assignee.locator(`a[href="${path}"]`).first().click();
  await expect(result(assignee)).toContainText("Bổ sung mã số thuế.");
  await assignee.goto(`/app/drafts/${work.draftId}`);
  await button(assignee, "Nộp bài").click();
  await button(assignee, "Xác nhận nộp").click();
  await expect(toast(assignee)).toHaveText("Đã nộp bài thành công.");
  expect(await assignmentStatus(work.taskId)).toBe("submitted");
  await assignee.context().close();
});

test("UC-B05 bản cũ: có bài nộp mới hơn thì không duyệt được bản đang mở", async ({ browser }) => {
  const work = await submittedTask("B05 Bản cũ", "Công ty Lần Một");
  const page = await openAs(
    browser,
    ASSIGNER,
    `/app/tasks/${work.taskId}/submissions/${work.submissionId}`,
  );
  await feedbackBox(page).fill("Duyệt lần một.");
  const newer = await submitCompany(work, "Công ty Lần Hai");

  const refused = page.waitForResponse(/\/review$/);
  await button(page, "Phê duyệt").click();
  expect((await refused).status()).toBe(409);
  await expect(toast(page)).toHaveText("Không thể gửi kết quả duyệt.");
  await expect(page.getByText("Bản nộp lịch sử")).toBeVisible(); // the page reloaded itself
  await expect(button(page, "Phê duyệt")).toHaveCount(0);
  await expect(page.getByText("Công ty Lần Một")).toBeVisible(); // the old snapshot is unchanged
  for (const id of [work.submissionId, newer]) expect((await detail(id)).review).toBeNull();
  expect(await assignmentStatus(work.taskId)).toBe("submitted");
  await page.context().close();
});
