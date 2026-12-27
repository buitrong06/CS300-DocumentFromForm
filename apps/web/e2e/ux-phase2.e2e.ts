import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { TemplateDraft } from "../src/features/template-authoring/formGeneration";

const API = `http://127.0.0.1:${process.env.E2E_API_PORT ?? "8000"}`;
const DOCX_SAMPLE = path.resolve(import.meta.dirname, "../../../docs/seed/templates/BM-02 - Phiếu đăng ký nhận thông tin học tập sinh viên.docx");

async function acceptFirstField(page: Page, uid: string) {
  const templateId = new URL(page.url()).pathname.split("/").at(-1);
  const url = `${API}/api/templates/${templateId}`;
  const headers = { Authorization: `Bearer dev:${uid}` };
  const loaded = await page.request.get(url, { headers });
  await expect(loaded).toBeOK();
  const template = (await loaded.json()) as TemplateDraft;
  const review = template.review;
  if (!review?.candidates.length) throw new Error("Expected a DOCX marker in the sample Template");
  const saved = await page.request.put(`${url}/field-review`, {
    headers,
    data: {
      revision: review.revision,
      candidates: review.candidates.map((item, index) => ({
        ...item,
        status: index === 0 ? "accepted" : "rejected",
      })),
    },
  });
  await expect(saved).toBeOK();
  await page.reload();
  return template.id;
}

test("personal DOCX preparation is resumable by its owner and becomes a Draft", async ({ page }) => {
  const uid = "ws-assignee-b";
  await page.addInitScript((value) => localStorage.setItem("docfill.dev_persona_uid", value), uid);
  await page.goto("/app/forms");
  await page.getByLabel("Chọn tệp DOCX cá nhân").setInputFiles(DOCX_SAMPLE);
  await expect(page).toHaveURL(/\/app\/forms\/\d+$/);
  await expect(page.getByRole("list", { name: "Tiến trình tạo Mẫu biểu" })).toContainText("Điền tài liệu");
  const templateId = await acceptFirstField(page, uid);
  await page.getByRole("button", { name: /Lưu và quay lại thư viện/ }).click();
  await expect(page).toHaveURL(/\/app\/forms$/);
  await page.reload();

  const outsider = { Authorization: "Bearer dev:ws-outsider" };
  const outsideList = await page.request.get(`${API}/api/templates/personal-imports`, { headers: outsider });
  await expect(outsideList).toBeOK();
  expect(await outsideList.json()).toEqual([]);
  expect((await page.request.get(`${API}/api/templates/${templateId}`, { headers: outsider })).status()).toBe(404);

  await page.getByRole("link", { name: /Tiếp tục rà soát/ }).click();
  await expect(page).toHaveURL(new RegExp(`/app/forms/${templateId}$`));
  await page.getByRole("textbox", { name: "Tên tài liệu cá nhân" }).fill("Đơn cá nhân đã rà soát");
  await page.getByRole("button", { name: "Tạo bản nháp & Điền ngay" }).click();
  await expect(page).toHaveURL(/\/app\/drafts\/\d+$/);
  await page.getByRole("link", { name: /Thư viện biểu mẫu/ }).click();
  await expect(page.getByRole("link", { name: "Đơn cá nhân đã rà soát", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Tiếp tục rà soát/ })).toHaveCount(0);
});

test("creating the first eligible Template returns to the same Workspace form and preserves its input", async ({ page }) => {
  const uid = "ws-assignee-a";
  await page.addInitScript((value) => localStorage.setItem("docfill.dev_persona_uid", value), uid);
  await page.goto("/app/workspaces/2/tasks/new");
  await expect(page.getByText("Chưa có Mẫu biểu đã xuất bản để giao việc.")).toBeVisible();
  await page.getByLabel("Tiêu đề công việc").fill("Việc giữ nguyên tiêu đề");
  await page.getByLabel("Hướng dẫn (tùy chọn)").fill("Việc giữ nguyên hướng dẫn");
  await page.getByRole("checkbox", { name: /Thành viên Dũng/ }).check();
  await page.getByRole("link", { name: "Tạo & xuất bản Mẫu biểu" }).click();
  await page.getByLabel("Chọn tệp DOCX", { exact: true }).setInputFiles(DOCX_SAMPLE);
  await expect(page).toHaveURL(/\/app\/forms\/\d+$/);
  const templateId = await acceptFirstField(page, uid);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Xuất bản Mẫu biểu" }).click();
  await page.getByRole("link", { name: "Quay lại giao việc với mẫu này" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/workspaces/2/tasks/new\\?templateId=${templateId}$`));
  await expect(page.getByRole("combobox", { name: /Mẫu tài liệu/ })).toHaveValue(String(templateId));
  await expect(page.getByLabel("Tiêu đề công việc")).toHaveValue("Việc giữ nguyên tiêu đề");
  await expect(page.getByLabel("Hướng dẫn (tùy chọn)")).toHaveValue("Việc giữ nguyên hướng dẫn");
  await expect(page.getByRole("checkbox", { name: /Thành viên Dũng/ })).toBeChecked();

  await page.goto(`/app/forms/${templateId}`);
  await page.getByRole("link", { name: "Giao việc từ mẫu này" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/tasks/assign\\?templateId=${templateId}$`));
  await page.getByRole("link", { name: "Đội Kinh phí", exact: true }).click();
  await expect(page.getByRole("combobox", { name: /Mẫu tài liệu/ })).toHaveValue(String(templateId));
  await page.getByRole("link", { name: /Chọn không gian giao việc/ }).click();
  await page.getByRole("link", { name: "← Mẫu biểu" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/forms/${templateId}$`));

  await page.goto(`/app/workspaces/1/tasks/new?templateId=${templateId}`);
  await expect(page.getByRole("alert")).toContainText("Bạn không có quyền giao việc");
  await expect(page.getByRole("button", { name: "Giao việc", exact: true })).toHaveCount(0);

  const archived = await page.request.delete(`${API}/api/templates/${templateId}`, {
    headers: { Authorization: `Bearer dev:${uid}` },
  });
  await expect(archived).toBeOK();
  await page.goto(`/app/workspaces/2/tasks/new?templateId=${templateId}`);
  await expect(page.getByText("Chưa có Mẫu biểu đã xuất bản để giao việc.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Giao việc", exact: true })).toBeDisabled();
});
