import { type Browser, expect, type Page, test } from "@playwright/test";

import {
  api,
  assignedTask,
  ASSIGNEE,
  button,
  type Draft,
  draftFrom,
  myAssignment,
  openAs,
  publishedFromPreset,
  publishedToTrinh,
  saveDraft,
  workspaceWith,
} from "./support";

/**
 * Reviewing minor-fix correction suggestions as tracked changes (UC-A08 / Vision A13).
 * Covers basic flow, A1 (no errors), A2 (reject all), sensitive-entity 2-step confirmation,
 * anti-rephrase guardrail, Tiptap rich-text preservation, and Subtask readonly isolation.
 */
const FILLER = "ws-admin";
const CLEAN_SUMMARY = "Về việc cấp kinh phí mua sắm thiết bị";

async function openToTrinhDraft(
  browser: Browser,
  title: string,
  values: Record<string, string>,
): Promise<{ page: Page; draft: Draft }> {
  const template = await publishedToTrinh(FILLER, title);
  const draft = await draftFrom(FILLER, template, title, {
    trich_yeu: CLEAN_SUMMARY,
    ...values,
  });
  return { page: await openAs(browser, FILLER, `/app/drafts/${draft.id}`), draft };
}

const storedDraft = (uid: string, draftId: number) =>
  api<{ draft: Draft }>(uid, `/drafts/${draftId}`).then((res) => res.draft);

// UC-A08 pre-condition: a content check comes before suggestions.
async function requestSuggestions(page: Page): Promise<void> {
  const suggest = button(page, "Gợi ý sửa lỗi");
  await expect(suggest).toBeVisible();
  if (await suggest.isDisabled()) {
    await button(page, "Kiểm tra ngữ nghĩa (AI)").click();
    await expect(suggest).toBeEnabled();
  }
  await suggest.click();
}

test.describe("UC-A08 Gợi ý sửa lỗi (Tracked Changes)", () => {
  test("UC-A08 luồng chính: hiện tracked changes, nhận gợi ý quy tắc và AI rồi tự động lưu", async ({
    browser,
  }) => {
    const { page, draft } = await openToTrinhDraft(browser, "A08 Luồng chính", {
      trich_yeu: "Kính gữi  đề xuất hội thao sinh viên",
    });

    await requestSuggestions(page);
    const field = page.locator('[data-field-key="trich_yeu"]');
    await expect(field.locator(".doc-diff-del", { hasText: "Kính gữi" })).toBeVisible();
    await expect(field.locator(".doc-diff-ins", { hasText: "Kính gửi" })).toBeVisible();
    // FakeOllama LLM suggestion "hội thao" -> "hội thảo" trimmed to "thao" -> "thảo".
    await expect(field.locator(".doc-diff-ins", { hasText: "thảo" })).toBeVisible();

    await field.locator(".doc-suggestion-card").first().getByRole("button", { name: "✓ Nhận" }).click();
    await page.getByRole("button", { name: /Nhận tất cả gợi ý an toàn/ }).click();

    await expect(page.getByText("Đã tự động lưu")).toBeVisible();
    await expect
      .poll(async () => (await storedDraft(FILLER, draft.id)).field_values.trich_yeu)
      .toBe("Kính gửi đề xuất hội thảo sinh viên");

    await page.reload();
    await expect(page.getByRole("textbox", { name: /^Trích yếu/ })).toHaveValue(
      "Kính gửi đề xuất hội thảo sinh viên",
    );
    await page.context().close();
  });

  test("UC-A08 A1: không có lỗi nhỏ thì thông báo và giữ nguyên bản nháp", async ({ browser }) => {
    const { page, draft } = await openToTrinhDraft(browser, "A08 Không lỗi", {
      noi_dung_de_xuat: "Đề nghị phê duyệt kinh phí tổ chức chương trình sinh viên.",
    });
    const before = await storedDraft(FILLER, draft.id);

    await requestSuggestions(page);
    await expect(page.getByText("Không phát hiện lỗi nhỏ cần đề xuất sửa.").first()).toBeVisible();

    const after = await storedDraft(FILLER, draft.id);
    expect(after.version).toBe(before.version);
    expect(after.field_values).toEqual(before.field_values);
    await page.context().close();
  });

  test("UC-A08 A2: từ chối tất cả gợi ý thì không thay đổi bản nháp", async ({ browser }) => {
    const original = "Kính gữi  đề xuất phê duyêt";
    const { page, draft } = await openToTrinhDraft(browser, "A08 Bỏ tất cả", {
      trich_yeu: original,
    });
    const before = await storedDraft(FILLER, draft.id);

    await requestSuggestions(page);
    await expect(page.locator('[data-field-key="trich_yeu"] .doc-suggestion-card')).toHaveCount(3);
    await button(page, "✗ Bỏ tất cả").click();

    await expect(page.locator('[data-field-key="trich_yeu"] .doc-suggestion-card')).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: /^Trích yếu/ })).toHaveValue(original);
    const after = await storedDraft(FILLER, draft.id);
    expect(after.version).toBe(before.version);
    expect(after.field_values.trich_yeu).toBe(original);
    await page.context().close();
  });

  test("UC-A08 thực thể nhạy cảm và chặn viết lại câu: ngày/tiền cần xác nhận 2 bước", async ({
    browser,
  }) => {
    const { page, draft } = await openToTrinhDraft(browser, "A08 Nhạy cảm", {
      trich_yeu:
        "Kính gữi  ngày 5 tháng 2 năm 2026 kinh phí 5000000đ câu cần viết lại hoàn toàn",
    });

    await requestSuggestions(page);
    const field = page.locator('[data-field-key="trich_yeu"]');
    // Rephrase proposal from FakeOllama is blocked by the deterministic anti-rephrase guardrail.
    await expect(page.getByText("nội dung đã được diễn đạt")).toHaveCount(0);

    const sensitiveCards = field.locator(".doc-suggestion-card.is-sensitive");
    await expect(sensitiveCards).toHaveCount(2); // date + money

    // Bulk safe accept applies ONLY non-sensitive fixes ("Kính gữi", "  ").
    await page.getByRole("button", { name: /Nhận tất cả gợi ý an toàn/ }).click();
    const input = page.getByRole("textbox", { name: /^Trích yếu/ });
    await expect(input).toHaveValue(
      "Kính gửi ngày 5 tháng 2 năm 2026 kinh phí 5000000đ câu cần viết lại hoàn toàn",
    );

    // Clicking Accept on sensitive date requires explicit 2nd-step confirmation.
    const dateCard = sensitiveCards.filter({ hasText: "ngày 5 tháng 2 năm 2026" });
    await button(dateCard, "✓ Nhận").click();
    await expect(input).toHaveValue(
      "Kính gửi ngày 5 tháng 2 năm 2026 kinh phí 5000000đ câu cần viết lại hoàn toàn",
    );
    await button(dateCard, "Xác nhận áp dụng").click();

    await expect(input).toHaveValue(
      "Kính gửi ngày 05 tháng 02 năm 2026 kinh phí 5000000đ câu cần viết lại hoàn toàn",
    );
    await expect
      .poll(async () => (await storedDraft(FILLER, draft.id)).field_values.trich_yeu)
      .toBe("Kính gửi ngày 05 tháng 02 năm 2026 kinh phí 5000000đ câu cần viết lại hoàn toàn");
    await page.context().close();
  });

  test("UC-A08 bảo toàn định dạng Tiptap trên trường dài và cô lập trường chỉ đọc ở việc con", async ({
    browser,
  }) => {
    // Part A: Tiptap bold mark survives character-by-character suggestion apply.
    const richValue = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Kính gữi ", marks: [{ type: "bold" }] },
            { type: "text", text: "Ban Giám hiệu phê duyệt." },
          ],
        },
      ],
    });
    const { page } = await openToTrinhDraft(browser, "A08 RichText", {
      noi_dung_de_xuat: richValue,
    });
    await requestSuggestions(page);
    const richField = page.locator('[data-field-key="noi_dung_de_xuat"]');
    await richField.locator(".doc-suggestion-card").first().getByRole("button", { name: "✓ Nhận" }).click();
    await expect(page.getByText("Đã tự động lưu")).toBeVisible();
    await page.reload();
    await expect(richField.locator("strong")).toHaveText("Kính gửi");
    await expect(richField).toContainText("Ban Giám hiệu phê duyệt.");
    await page.context().close();

    // Part B: Subtask readonly field never receives suggestions or mutations.
    const parent = await assignedTask("A08 Việc cha", { otherMembers: ["subtask@example.test"] });
    const parentDraft = await storedDraft(ASSIGNEE, parent.draftId);
    const parentFields = await api<{ fields: { id: number; field_key: string; label: string }[] }>(
      ASSIGNEE,
      `/drafts/${parent.draftId}`,
    );
    const readonlyField = parentFields.fields.find((f) => f.label === "Tên doanh nghiệp")!;
    const editableField = parentFields.fields.find((f) => f.label === "Địa chỉ trụ sở chính")!;
    await saveDraft(ASSIGNEE, parentDraft, {
      [readonlyField.field_key]: "Kính gữi  nội dung chỉ đọc",
    });

    const internalWs = await workspaceWith("A08 Nội bộ", [
      "assignee-b@example.test",
      "subtask@example.test",
    ]);
    const subtask = await api<{ task: { id: number } }>(
      ASSIGNEE,
      `/assignments/${parent.assignmentId}/subtasks`,
      "POST",
      {
        workspace_id: internalWs.id,
        title: "A08 Việc con",
        assignee_ids: [internalWs.memberIds[1]!],
        editable_template_field_ids: [editableField.id],
        readonly_template_field_ids: [readonlyField.id],
      },
    );
    const childAssignment = await myAssignment("ws-subtask-user", subtask.task.id);
    const childDraft = await storedDraft("ws-subtask-user", childAssignment.draft_id);
    await api("ws-subtask-user", `/drafts/${childDraft.id}`, "PUT", {
      expected_version: childDraft.version,
      field_values: { [editableField.field_key]: "Kính gữi  địa chỉ" },
    });

    const subPage = await openAs(browser, "ws-subtask-user", `/app/drafts/${childDraft.id}`);
    await requestSuggestions(subPage);
    await expect(
      subPage.locator(`[data-field-key="${editableField.field_key}"] .doc-suggestion-card`),
    ).toHaveCount(2);
    await expect(
      subPage.locator(`[data-field-key="${readonlyField.field_key}"] .doc-suggestion-card`),
    ).toHaveCount(0);
    await subPage.context().close();
  });

  test("UC-A08 thể thức Quyết định: gợi ý sửa căn cứ, thẩm quyền và nơi nhận, nhận hết thì đúng quy cách", async ({
    browser,
  }) => {
    const template = await publishedFromPreset(FILLER, "quyet_dinh", "A08 Quyết định");
    const draft = await draftFrom(FILLER, template, "A08 Quyết định", {
      so_ky_hieu: "Số: 5/QĐ-ĐHKHTN",
      trich_yeu: CLEAN_SUMMARY,
      tham_quyen_ban_hanh: "hiệu trưởng trường kiểm thử",
      can_cu: "Căn cứ Luật Giáo dục đại học,\nNghị quyết của Hội đồng trường",
      noi_dung: "Phê duyệt kế hoạch mua sắm thiết bị.",
      noi_nhan: "- Như Điều 3\n- Lưu: VT",
    });
    const page = await openAs(browser, FILLER, `/app/drafts/${draft.id}`);
    await requestSuggestions(page);
    for (const key of ["so_ky_hieu", "tham_quyen_ban_hanh", "can_cu", "noi_nhan"])
      await expect(page.locator(`[data-field-key="${key}"] .doc-suggestion-card`).first()).toBeVisible();

    const safe = page.getByRole("button", { name: /Nhận tất cả gợi ý an toàn/ });
    await safe.click();
    await expect
      .poll(async () => (await storedDraft(FILLER, draft.id)).field_values)
      .toMatchObject({
        tham_quyen_ban_hanh: "HIỆU TRƯỞNG TRƯỜNG KIỂM THỬ",
        can_cu: "Luật Giáo dục đại học;\nNghị quyết của Hội đồng trường.",
        noi_nhan: "- Như Điều 3\n- Lưu: VT.", // the line with a number waits for its own confirmation
      });

    const numbered = page.locator('[data-field-key="noi_nhan"] .doc-suggestion-card.is-sensitive');
    await button(numbered, "✓ Nhận").click();
    await button(numbered, "Xác nhận áp dụng").click();
    await expect
      .poll(async () => (await storedDraft(FILLER, draft.id)).field_values.noi_nhan)
      .toBe("- Như Điều 3;\n- Lưu: VT.");
    await page.context().close();
  });

  test("UC-A08 thể thức Công văn: gợi ý cho Kính gửi, số ký hiệu và gạch đầu dòng nơi nhận", async ({
    browser,
  }) => {
    const template = await publishedFromPreset(FILLER, "cong_van", "A08 Công văn");
    const draft = await draftFrom(FILLER, template, "A08 Công văn", {
      so_ky_hieu: "7/đhkhtn-pđt",
      trich_yeu_cong_van: CLEAN_SUMMARY,
      kinh_gui: "Kính gửi: Phòng Đào tạo;",
      noi_dung: "Đề nghị phối hợp tổ chức hội nghị .",
      noi_nhan: "• Như trên,\n• Lưu: VT",
    });
    const page = await openAs(browser, FILLER, `/app/drafts/${draft.id}`);
    await requestSuggestions(page);
    for (const key of ["so_ky_hieu", "kinh_gui", "noi_dung", "noi_nhan"])
      await expect(page.locator(`[data-field-key="${key}"] .doc-suggestion-card`).first()).toBeVisible();

    await page.getByRole("button", { name: /Nhận tất cả gợi ý an toàn/ }).click();
    await expect
      .poll(async () => (await storedDraft(FILLER, draft.id)).field_values)
      .toMatchObject({
        noi_dung: "Đề nghị phối hợp tổ chức hội nghị.",
        noi_nhan: "- Như trên;\n- Lưu: VT.",
      });
    await page.context().close();
  });
});
