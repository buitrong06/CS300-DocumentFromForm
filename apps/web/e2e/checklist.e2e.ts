import { type Browser, expect, test } from "@playwright/test";

import {
  api,
  approvedTemplate,
  button,
  draftFrom,
  fixture,
  keyOf,
  openAs,
  type Template,
  toast,
  uploadByApi,
} from "./support";

/** Verification checklist authoring (UC-A04), covering basic flow, A1, A2, CRUD and enforcement. */
const AUTHOR = "ws-admin";

interface ChecklistResponse {
  template_id: number;
  status: string;
  checklist_approved: boolean;
  fields: {
    field_key: string;
    label: string;
    automatic_rules: { rule_type: string; value: number | string }[];
    semantic_criteria: { id: string; criterion: string }[];
  }[];
}

async function reviewedTemplateWithInstructions(name: string, instruction: string): Promise<Template> {
  const created = await uploadByApi(AUTHOR, fixture("vb-02-cong-van-thue.docx"), `${name}.docx`);
  const candidates = created.review.candidates.map((candidate) =>
    candidate.label === "Tên doanh nghiệp"
      ? {
          ...candidate,
          status: "accepted",
          rules: { ...candidate.rules, required: true },
          instructions: [{ text: instruction }],
        }
      : { ...candidate, status: "accepted" },
  );
  return api<Template>(AUTHOR, `/templates/${created.id}/field-review`, "PUT", {
    revision: created.review.revision,
    candidates,
  });
}

const cardFor = (page: import("@playwright/test").Page, fieldKey: string) =>
  page.locator(`[data-checklist-field="${fieldKey}"]`);

test.describe("UC-A04 Danh mục kiểm tra (Checklist)", () => {
  test("UC-A04 luồng chính: phân tách hướng dẫn, bỏ qua cờ bắt buộc và duyệt Checklist", async ({
    browser,
  }: {
    browser: Browser;
  }) => {
    const template = await reviewedTemplateWithInstructions(
      "A04 Luồng chính",
      "Bắt buộc; Tối thiểu 10 ký tự, tối đa 80 ký tự; Nêu rõ tên đơn vị đăng ký kinh doanh",
    );
    const companyKey = keyOf(template, "Tên doanh nghiệp");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}`);

    await button(page, "Checklist kiểm tra").click();
    await expect(page.getByText("Chưa duyệt checklist")).toBeVisible();
    await button(page, "Phân tách từ hướng dẫn").click();

    const card = cardFor(page, companyKey);
    await expect(card.getByText(/Bỏ qua yêu cầu bắt buộc.*Bắt buộc/)).toBeVisible();
    await expect(card.getByLabel("Giá trị Số ký tự tối thiểu cho Tên doanh nghiệp")).toHaveValue("10");
    await expect(card.getByLabel("Giá trị Số ký tự tối đa cho Tên doanh nghiệp")).toHaveValue("80");
    await expect(card.getByLabel("Tiêu chí ngữ nghĩa 1 cho Tên doanh nghiệp")).toHaveValue(
      "Nêu rõ tên đơn vị đăng ký kinh doanh",
    );

    await button(page, "Duyệt & lưu Checklist").click();
    await expect(
      toast(page).filter({ hasText: "Đã duyệt và lưu danh mục kiểm tra (Checklist)." }),
    ).toBeVisible();
    await expect(page.getByText("Đã duyệt checklist")).toBeVisible();

    const saved = await api<ChecklistResponse>(AUTHOR, `/templates/${template.id}/checklist`);
    expect(saved.checklist_approved).toBe(true);
    const company = saved.fields.find((item) => item.field_key === companyKey)!;
    expect(company.automatic_rules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rule_type: "min_length", value: 10 }),
        expect.objectContaining({ rule_type: "max_length", value: 80 }),
      ]),
    );
    expect(company.semantic_criteria.map((c) => c.criterion)).toEqual([
      "Nêu rõ tên đơn vị đăng ký kinh doanh",
    ]);
    await page.context().close();
  });

  test("UC-A04 A1: chuyển quy tắc thành tiêu chí ngữ nghĩa và giữ yêu cầu định tính", async ({
    browser,
  }) => {
    const template = await approvedTemplate(
      AUTHOR,
      "vb-02-cong-van-thue.docx",
      "A04 Nhánh A1.docx",
    );
    const companyKey = keyOf(template, "Tên doanh nghiệp");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}/checklist`);

    const card = cardFor(page, companyKey);
    await button(card, "+ Thêm quy tắc").click();
    await button(card, "→ Ngữ nghĩa").click();
    await button(card, "+ Thêm tiêu chí").click();
    await card
      .getByLabel("Tiêu chí ngữ nghĩa 2 cho Tên doanh nghiệp")
      .fill("Ghi rõ tên đầy đủ bằng tiếng Việt");

    await button(page, "Duyệt & lưu Checklist").click();
    await expect(page.getByText("Đã duyệt checklist")).toBeVisible();

    const saved = await api<ChecklistResponse>(AUTHOR, `/templates/${template.id}/checklist`);
    const company = saved.fields.find((item) => item.field_key === companyKey)!;
    expect(company.automatic_rules).toHaveLength(0);
    expect(company.semantic_criteria).toHaveLength(2);
    expect(company.semantic_criteria[1]!.criterion).toBe("Ghi rõ tên đầy đủ bằng tiếng Việt");
    await page.context().close();
  });

  test("UC-A04 A2: chặn quy tắc mâu thuẫn (min_length > max_length) rồi duyệt sau khi sửa", async ({
    browser,
  }) => {
    const template = await approvedTemplate(
      AUTHOR,
      "vb-02-cong-van-thue.docx",
      "A04 Mâu thuẫn.docx",
    );
    const companyKey = keyOf(template, "Tên doanh nghiệp");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}/checklist`);

    const card = cardFor(page, companyKey);
    await button(card, "+ Thêm quy tắc").click();
    await button(card, "+ Thêm quy tắc").click();
    await card.getByLabel("Giá trị Số ký tự tối thiểu cho Tên doanh nghiệp").fill("50");
    await card.getByLabel("Giá trị Số ký tự tối đa cho Tên doanh nghiệp").fill("20");

    await expect(card.getByRole("alert")).toContainText("không được lớn hơn tối đa");
    await expect(button(page, "Duyệt & lưu Checklist")).toBeDisabled();

    await card.getByLabel("Giá trị Số ký tự tối đa cho Tên doanh nghiệp").fill("120");
    await expect(card.getByRole("alert")).toHaveCount(0);
    await expect(button(page, "Duyệt & lưu Checklist")).toBeEnabled();
    await button(page, "Duyệt & lưu Checklist").click();
    await expect(page.getByText("Đã duyệt checklist")).toBeVisible();
    await page.context().close();
  });

  test("UC-A04 bước 3: thêm, sửa và xóa yêu cầu trên Checklist trước khi duyệt", async ({
    browser,
  }) => {
    const template = await approvedTemplate(
      AUTHOR,
      "vb-02-cong-van-thue.docx",
      "A04 Sửa xóa.docx",
    );
    const companyKey = keyOf(template, "Tên doanh nghiệp");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}/checklist`);

    const card = cardFor(page, companyKey);
    await button(card, "+ Thêm quy tắc").click();
    await button(card, "+ Thêm quy tắc").click();
    await card.getByLabel("Giá trị Số ký tự tối thiểu cho Tên doanh nghiệp").fill("8");
    await card.getByLabel("Xóa quy tắc Số ký tự tối đa").click();

    await button(card, "+ Thêm tiêu chí").click();
    await button(card, "+ Thêm tiêu chí").click();
    await card.getByLabel("Tiêu chí ngữ nghĩa 1 cho Tên doanh nghiệp").fill("Tiêu chí giữ lại");
    await card.getByLabel("Tiêu chí ngữ nghĩa 2 cho Tên doanh nghiệp").fill("Tiêu chí sẽ xóa");
    await card.getByLabel("Xóa tiêu chí ngữ nghĩa 2").click();

    await button(page, "Duyệt & lưu Checklist").click();
    await expect(page.getByText("Đã duyệt checklist")).toBeVisible();

    const saved = await api<ChecklistResponse>(AUTHOR, `/templates/${template.id}/checklist`);
    const company = saved.fields.find((item) => item.field_key === companyKey)!;
    expect(company.automatic_rules).toEqual([expect.objectContaining({ rule_type: "min_length", value: 8 })]);
    expect(company.semantic_criteria.map((c) => c.criterion)).toEqual(["Tiêu chí giữ lại"]);
    await page.context().close();
  });

  test("UC-A04 sau xuất bản: Checklist chỉ đọc, áp dụng luật lên bản nháp và báo nếu bỏ qua Checklist", async ({
    browser,
  }) => {
    // Template 1: approved checklist enforces min_length + enables AI semantic check on uploaded DOCX.
    const t1 = await approvedTemplate(AUTHOR, "vb-02-cong-van-thue.docx", "A04 Có checklist.docx");
    const companyKey = keyOf(t1, "Tên doanh nghiệp");
    await api(AUTHOR, `/templates/${t1.id}/checklist`, "PUT", {
      approve: true,
      fields: [
        {
          field_key: companyKey,
          automatic_rules: [{ rule_type: "min_length", value: 15 }],
          semantic_criteria: [
            { id: "c1", criterion: "Ghi rõ tên pháp nhân đầy đủ", check_at: "draft", source: "manual" },
          ],
        },
      ],
    });
    const pub1 = await api<Template>(AUTHOR, `/templates/${t1.id}/publish`, "POST");

    const page = await openAs(browser, AUTHOR, `/app/forms/${pub1.id}/checklist`);
    await expect(page.getByText("Đã duyệt checklist")).toBeVisible();
    await expect(button(page, "Duyệt & lưu Checklist")).toHaveCount(0);
    await expect(
      cardFor(page, companyKey).getByLabel("Giá trị Số ký tự tối thiểu cho Tên doanh nghiệp"),
    ).toBeDisabled();

    const draft1 = await draftFrom(AUTHOR, pub1, "Bản nháp có checklist", { [companyKey]: "Quá ngắn" });
    await page.goto(`/app/drafts/${draft1.id}`);
    await expect(page.getByText("Cần xử lý 1 lỗi")).toBeVisible();
    await expect(button(page, "Kiểm tra ngữ nghĩa (AI)")).toBeEnabled();
    await expect(page.getByText(/Chưa duyệt Checklist/)).toHaveCount(0);

    // Template 2: published without approving checklist surfaces UC-A07 A2 notice on Draft.
    const t2 = await approvedTemplate(AUTHOR, "vb-02-cong-van-thue.docx", "A04 Bỏ qua.docx");
    const pub2 = await api<Template>(AUTHOR, `/templates/${t2.id}/publish`, "POST");
    const draft2 = await draftFrom(AUTHOR, pub2, "Bản nháp không checklist");
    await page.goto(`/app/drafts/${draft2.id}`);
    await expect(page.getByText(/Chưa duyệt Checklist/)).toBeVisible();
    await page.context().close();
  });

  test("UC-A04 bước 2-4: quy tắc số tiền tách từ hướng dẫn được duyệt và áp dụng khi điền", async ({
    browser,
  }) => {
    const created = await uploadByApi(AUTHOR, fixture("phieu-cau-lac-bo.docx"), "A04 Số tiền.docx");
    const template = await api<Template>(AUTHOR, `/templates/${created.id}/field-review`, "PUT", {
      revision: created.review.revision,
      candidates: created.review.candidates.map((candidate) => ({
        ...candidate,
        status: "accepted",
        ...(candidate.label === "Số tiền đóng quỹ"
          ? { instructions: [{ text: "Tối thiểu 50.000 đồng; tối đa 2 triệu đồng; Nêu đúng mức quỹ" }] }
          : {}),
      })),
    });
    const moneyKey = keyOf(template, "Số tiền đóng quỹ");
    const page = await openAs(browser, AUTHOR, `/app/forms/${template.id}/checklist`);
    await button(page, "Phân tách từ hướng dẫn").click();
    const card = cardFor(page, moneyKey);
    await expect(card.getByLabel("Giá trị Giá trị nhỏ nhất cho Số tiền đóng quỹ")).toHaveValue("50000");
    await expect(card.getByLabel("Giá trị Giá trị lớn nhất cho Số tiền đóng quỹ")).toHaveValue("2000000");
    await button(page, "Duyệt & lưu Checklist").click();
    await expect(page.getByText("Đã duyệt checklist")).toBeVisible();

    const published = await api<Template>(AUTHOR, `/templates/${template.id}/publish`, "POST");
    const draft = await draftFrom(AUTHOR, published, "A04 Số tiền", { [moneyKey]: "10000" });
    await page.goto(`/app/drafts/${draft.id}`);
    await expect(page.getByText("Số tiền đóng quỹ phải lớn hơn hoặc bằng 50000").first()).toBeVisible();
    await page.getByLabel(/^Số tiền đóng quỹ/).fill("3000000");
    await expect(page.getByText("Số tiền đóng quỹ phải nhỏ hơn hoặc bằng 2000000").first()).toBeVisible();
    await page.context().close();
  });
});
