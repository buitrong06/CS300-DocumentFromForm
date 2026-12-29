// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTemplateChecklist,
  proposeTemplateChecklist,
  saveTemplateChecklist,
} from "../api";
import { ChecklistEditor } from "../components/ChecklistEditor";
import type { TemplateChecklist } from "../formGeneration";

vi.mock("../api", () => ({
  getTemplateChecklist: vi.fn(),
  proposeTemplateChecklist: vi.fn(),
  saveTemplateChecklist: vi.fn(),
}));

const initialChecklist: TemplateChecklist = {
  template_id: 7,
  status: "draft",
  checklist_approved: false,
  fields: [
    {
      field_key: "ly_do",
      label: "Lý do đề xuất",
      field_type: "long_text",
      is_required: true,
      instructions: "Bắt buộc; Tối thiểu 20 ký tự, tối đa 100 ký tự; Nêu rõ mục tiêu",
      automatic_rules: [],
      semantic_criteria: [],
      skipped_required_clauses: [],
    },
  ],
};

describe("ChecklistEditor (UC-A04)", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getTemplateChecklist).mockResolvedValue(initialChecklist);
  });

  it("proposes rules/criteria, supports rule->semantic switch (A1), rejects conflicts (A2), and approves", async () => {
    vi.mocked(proposeTemplateChecklist).mockResolvedValue({
      ...initialChecklist,
      fields: [
        {
          ...initialChecklist.fields[0],
          automatic_rules: [
            { rule_type: "min_length", value: 20, source_text: "Tối thiểu 20 ký tự" },
            { rule_type: "max_length", value: 100, source_text: "tối đa 100 ký tự" },
          ],
          semantic_criteria: [
            { id: "instr_1", criterion: "Nêu rõ mục tiêu", check_at: "draft", source: "instruction" },
          ],
          skipped_required_clauses: ["Bắt buộc"],
        },
      ],
    });
    vi.mocked(saveTemplateChecklist).mockResolvedValue({
      ...initialChecklist,
      checklist_approved: true,
    });

    const onSaved = vi.fn();
    render(
      <ChecklistEditor
        templateId={7}
        disabled={false}
        onSaved={onSaved}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onError={vi.fn()}
      />,
    );

    await screen.findByText("Lý do đề xuất");
    fireEvent.click(screen.getByRole("button", { name: "Phân tách từ hướng dẫn" }));

    await screen.findByText(/Bỏ qua yêu cầu bắt buộc/);
    const minInput = screen.getByLabelText("Giá trị Số ký tự tối thiểu cho Lý do đề xuất");
    expect((minInput as HTMLInputElement).value).toBe("20");

    // UC-A04 A2: contradictory bounds block approval.
    fireEvent.change(minInput, { target: { value: "150" } });
    expect(screen.getByRole("alert").textContent).toContain("không được lớn hơn tối đa");
    const approveBtn = screen.getByRole("button", { name: "Duyệt & lưu Checklist" });
    expect((approveBtn as HTMLButtonElement).disabled).toBe(true);

    // Fix conflict, switch max_length to semantic criterion (UC-A04 A1), and approve.
    fireEvent.change(minInput, { target: { value: "20" } });
    fireEvent.click(screen.getAllByRole("button", { name: "→ Ngữ nghĩa" })[1]);
    expect(screen.getAllByLabelText(/Tiêu chí ngữ nghĩa/).length).toBe(2);

    fireEvent.click(approveBtn);
    await waitFor(() => expect(saveTemplateChecklist).toHaveBeenCalledTimes(1));
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("renders read-only when published", async () => {
    vi.mocked(getTemplateChecklist).mockResolvedValue({
      ...initialChecklist,
      status: "published",
      checklist_approved: true,
    });

    render(
      <ChecklistEditor
        templateId={7}
        disabled={true}
        onSaved={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onError={vi.fn()}
      />,
    );

    await screen.findByText("Đã duyệt checklist");
    expect(screen.queryByRole("button", { name: "Duyệt & lưu Checklist" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Phân tách từ hướng dẫn" })).toBeNull();
  });

  it("validates numeric/date conflicts, empty criteria, rule deletion, and server 422 errors", async () => {
    vi.mocked(getTemplateChecklist).mockResolvedValue({
      template_id: 7,
      status: "draft",
      checklist_approved: false,
      fields: [
        {
          field_key: "so_tien",
          label: "Kinh phí",
          field_type: "amount_of_money",
          is_required: false,
          instructions: null,
          automatic_rules: [
            { rule_type: "minimum", value: 100 },
            { rule_type: "maximum", value: 50 },
          ],
          semantic_criteria: [{ id: "c1", criterion: "   ", check_at: "draft", source: "manual" }],
          skipped_required_clauses: [],
        },
        {
          field_key: "ngay_nop",
          label: "Ngày nộp",
          field_type: "date",
          is_required: false,
          instructions: null,
          automatic_rules: [
            { rule_type: "min_date", value: "2026-12-31" },
            { rule_type: "max_date", value: "2026-01-01" },
          ],
          semantic_criteria: [],
          skipped_required_clauses: [],
        },
      ],
    });
    const { ApiError } = await import("../../../shared/api/http");
    vi.mocked(saveTemplateChecklist).mockRejectedValue(
      new ApiError("Quy tắc không hợp lệ từ server.", 422),
    );

    const onError = vi.fn();
    render(
      <ChecklistEditor
        templateId={7}
        disabled={false}
        onSaved={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onError={onError}
      />,
    );

    await screen.findByText("Kinh phí");
    const alerts = screen.getAllByRole("alert").map((el) => el.textContent ?? "");
    expect(alerts.join(" ")).toContain("không được lớn hơn giá trị lớn nhất");
    expect(alerts.join(" ")).toContain("Tiêu chí ngữ nghĩa không được để trống");
    expect(alerts.join(" ")).toContain("không được sau ngày kết thúc");

    // Resolve all local errors -> button enables -> server 422 displays alert.
    fireEvent.change(screen.getByLabelText("Giá trị Giá trị lớn nhất cho Kinh phí"), {
      target: { value: "500" },
    });
    fireEvent.click(screen.getByLabelText("Xóa tiêu chí ngữ nghĩa 1"));
    fireEvent.change(screen.getByLabelText("Giá trị Đến ngày cho Ngày nộp"), {
      target: { value: "2026-12-31" },
    });

    const approveBtn = screen.getByRole("button", { name: "Duyệt & lưu Checklist" });
    expect((approveBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(approveBtn);

    await screen.findByText("Quy tắc không hợp lệ từ server.");
    expect(onError).toHaveBeenCalledWith("Quy tắc không hợp lệ từ server.");
  });

  it("asks before leaving with unsaved changes, and leaves directly without them", async () => {
    const onBack = vi.fn();
    render(
      <ChecklistEditor
        templateId={7}
        disabled={false}
        onSaved={vi.fn()}
        onBack={onBack}
        onNotify={vi.fn()}
        onError={vi.fn()}
      />,
    );
    await screen.findByText("Lý do đề xuất");
    const back = screen.getByRole("button", { name: "← Quay lại cấu hình trường" });

    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "+ Thêm tiêu chí" }));
    fireEvent.click(back);
    expect(screen.getByRole("alertdialog").textContent).toContain(
      "Checklist có thay đổi chưa lưu",
    );
    expect(onBack).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Ở lại" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();

    fireEvent.click(back);
    fireEvent.click(screen.getByRole("button", { name: "Rời trang" }));
    expect(onBack).toHaveBeenCalledTimes(2);
  });
});
