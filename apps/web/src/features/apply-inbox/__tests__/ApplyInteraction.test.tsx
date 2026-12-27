// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../../shared/api/http";
import { AppToastContext } from "../../../shared/ui/toastContext";
import { createDraft } from "../../document-filling/api";
import type { DraftEditor } from "../../document-filling/types";
import { applyField, getApplyOptions } from "../api";
import { ApplyTab } from "../ApplyTab";
import type { ApplyOptions } from "../types";

vi.mock("../api", () => ({ applyField: vi.fn(), getApplyOptions: vi.fn() }));
vi.mock("../../document-filling/api", () => ({ createDraft: vi.fn() }));

const TARGETS = [
  { id: 1, title: "Nháp một", version: 1 },
  { id: 2, title: "Nháp hai", version: 1 },
];

function options(
  targetId: number | null | undefined,
  { current = `Giá trị của nháp ${targetId}`, fields = ["Kinh phí"] } = {},
): ApplyOptions {
  return {
    mode: "root_assigner",
    template_id: 1,
    target_draft: targetId ? { id: targetId, template_id: 1, version: 1 } : null,
    targets: TARGETS,
    fields: targetId
      ? fields.map((label, index) => ({
          template_field_id: 7 + index,
          field_key: `field_${index}`,
          label,
          current_value: current,
          contributions: [
            { submission_id: 20, source_task_id: 5, public_code: "SUB-A", value: "Nguồn A" },
            { submission_id: 21, source_task_id: 5, public_code: "SUB-B", value: "Nguồn B" },
          ],
        }))
      : [],
  };
}

const picker = () => screen.getByRole<HTMLSelectElement>("combobox");
const card = (label = "Kinh phí") =>
  within(screen.getByRole("article", { name: `Trường ${label}` }));
const confirmBox = (label?: string) =>
  card(label).getByRole<HTMLInputElement>("checkbox", { name: /xác nhận ghi đè/ });
const applyButton = (label?: string) =>
  card(label).getByRole<HTMLButtonElement>("button", { name: "Áp dụng vào bản nháp" });

const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

/**
 * Apply failures are reported through the app toast (title + reason as body).
 * Render a toast node like AppToastProvider does — title + body text, error role —
 * so the UC-B06 error feedback is visible in the DOM.
 */
const showToast = vi.fn((title: string, message?: string) => {
  const toast = document.createElement("div");
  toast.setAttribute("role", "alert");
  toast.dataset.testid = "toast";
  toast.textContent = [title, message].filter(Boolean).join(" ");
  document.body.append(toast);
});

async function openTab() {
  render(
    <AppToastContext.Provider value={{ showToast }}>
      <MemoryRouter>
        <ApplyTab taskId={3} />
      </MemoryRouter>
    </AppToastContext.Provider>,
  );
  await wait();
}

async function pick(targetId: number) {
  fireEvent.change(picker(), { target: { value: String(targetId) } });
  await wait();
}

/** Two sources default to `combine`; most cases here copy one source verbatim. */
function chooseDirect(label?: string) {
  fireEvent.click(card(label).getByRole("radio", { name: "Lấy nguyên giá trị" }));
}

describe("UC-B06 Apply writes only what the user confirmed", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(getApplyOptions).mockImplementation(async (_taskId, params) =>
      options(params?.targetDraftId),
    );
  });

  afterEach(() => {
    cleanup();
    document.querySelectorAll('[data-testid="toast"]').forEach((node) => node.remove());
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it("ignores a slow response for a target that is no longer selected", async () => {
    const delays: Record<number, number> = { 1: 500, 2: 100 };
    vi.mocked(getApplyOptions).mockImplementation(async (_taskId, params) => {
      const id = params?.targetDraftId;
      if (id) await new Promise((resolve) => setTimeout(resolve, delays[id]));
      return options(id);
    });
    vi.mocked(applyField).mockReturnValue(new Promise(() => {}));
    await openTab();

    await pick(1);
    await pick(2);
    await wait(1_000);

    expect(picker().value).toBe("2");
    expect(card().getByTestId("current-value").textContent).toBe("Giá trị của nháp 2");
    fireEvent.click(confirmBox());
    fireEvent.click(applyButton());
    expect(vi.mocked(applyField).mock.calls[0]?.[0].parent_draft_id).toBe(2);
  });

  it("hides the previous target's fields while the new target is loading", async () => {
    await openTab();
    await pick(1);
    vi.mocked(getApplyOptions).mockReturnValue(new Promise(() => {}));

    await pick(2);

    expect(picker().value).toBe("2");
    expect(screen.queryByRole("button", { name: "Áp dụng vào bản nháp" })).toBeNull();
  });

  it("shows the selected target when an Apply on the previous one finishes late", async () => {
    vi.mocked(applyField).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return {
        draft_id: 1,
        draft_version: 2,
        field_key: "field_0",
        value_after: "x",
        apply_log_id: 1,
      };
    });
    await openTab();
    await pick(1);
    fireEvent.click(confirmBox());
    fireEvent.click(applyButton());

    await pick(2);
    await wait(1_000);

    expect(picker().value).toBe("2");
    expect(card().getByTestId("current-value").textContent).toBe("Giá trị của nháp 2");
  });

  it("asks for a new confirmation after switching to another target", async () => {
    await openTab();
    await pick(1);
    fireEvent.click(confirmBox());
    expect(applyButton().disabled).toBe(false);

    await pick(2);

    expect(confirmBox().checked).toBe(false);
    expect(applyButton().disabled).toBe(true);
  });

  it("asks for a new confirmation after choosing another source in direct mode", async () => {
    await openTab();
    await pick(1);
    chooseDirect();
    fireEvent.click(confirmBox());
    expect(applyButton().disabled).toBe(false);

    fireEvent.click(card().getByRole("radio", { name: /SUB-B/ }));

    expect(card().getByTestId("incoming-value").textContent).toBe("Nguồn B");
    expect(confirmBox().checked).toBe(false);
    expect(applyButton().disabled).toBe(true);
  });

  it("asks again on every field whose current value changed after a version conflict", async () => {
    const fields = ["Kinh phí", "Địa điểm"];
    vi.mocked(getApplyOptions).mockImplementation(async (_taskId, params) =>
      options(params?.targetDraftId, { fields }),
    );
    vi.mocked(applyField).mockRejectedValue(
      new ApiError("Draft changed", 409, { code: "DRAFT_VERSION_CONFLICT" }),
    );
    await openTab();
    await pick(1);
    fireEvent.click(confirmBox("Kinh phí"));
    fireEvent.click(confirmBox("Địa điểm"));
    vi.mocked(getApplyOptions).mockImplementation(async (_taskId, params) =>
      options(params?.targetDraftId, { fields, current: "Người khác vừa sửa" }),
    );

    fireEvent.click(applyButton("Kinh phí"));
    await wait();

    expect(card("Địa điểm").getByTestId("current-value").textContent).toBe("Người khác vừa sửa");
    expect(confirmBox("Kinh phí").checked).toBe(false);
    expect(confirmBox("Địa điểm").checked).toBe(false);
    expect(applyButton("Địa điểm").disabled).toBe(true);
  });

  const finalText = () =>
    card().getByRole<HTMLTextAreaElement>("textbox", { name: "Nội dung cuối cùng" });
  const write = (value: string) => fireEvent.change(finalText(), { target: { value } });

  it.each([
    ["combine", "Kết hợp nhiều nguồn"],
    ["rewrite", "Viết lại"],
  ])("%s sends the edited text with every source still selected", async (mode, label) => {
    vi.mocked(applyField).mockReturnValue(new Promise(() => {}));
    await openTab();
    await pick(1);
    fireEvent.click(card().getByRole("radio", { name: label }));
    expect(finalText().value).toBe("Nguồn A\nNguồn B");

    write("Bản đã biên tập");
    fireEvent.click(card().getByRole("checkbox", { name: /SUB-A/ }));
    expect(finalText().value).toBe("Bản đã biên tập");
    fireEvent.click(confirmBox());
    fireEvent.click(applyButton());

    expect(vi.mocked(applyField).mock.calls).toEqual([
      [
        {
          parent_draft_id: 1,
          expected_parent_draft_version: 1,
          target_template_field_id: 7,
          value_after: "Bản đã biên tập",
          apply_mode: mode,
          source_submission_ids: [21],
        },
      ],
    ]);
  });

  it("needs no overwrite confirmation when the target Field is empty", async () => {
    vi.mocked(getApplyOptions).mockImplementation(async (_taskId, params) =>
      options(params?.targetDraftId, { current: "" }),
    );
    await openTab();
    await pick(1);

    expect(card().queryByRole("checkbox", { name: /xác nhận ghi đè/ })).toBeNull();
    expect(applyButton().disabled).toBe(false);
  });

  it("keeps the written text when the server refuses a source", async () => {
    vi.mocked(applyField).mockRejectedValue(
      new ApiError("Invalid", 422, { code: "INVALID_APPLY_SOURCE" }),
    );
    await openTab();
    await pick(1);
    write("Bản đã biên tập");
    fireEvent.click(confirmBox());

    fireEvent.click(applyButton());
    await wait();

    // The refusal arrives as an error toast: title + the server's reason as body.
    expect(showToast).toHaveBeenLastCalledWith(
      "Không thể áp dụng.",
      expect.stringContaining("Có nguồn không hợp lệ"),
      "error",
    );
    expect(document.body.textContent).toContain("Có nguồn không hợp lệ");
    expect(finalText().value).toBe("Bản đã biên tập");
    expect(applyButton().disabled).toBe(false);
  });

  it.each([
    [
      new ApiError("Task not found", 404, { code: "TASK_NOT_FOUND" }),
      "Bạn không có quyền tích hợp kết quả cho công việc này.",
    ],
    [
      new ApiError("Cancelled", 409, { code: "ASSIGNMENT_CANCELLED" }),
      "Phần việc này đã bị hủy nên không thể tích hợp kết quả.",
    ],
    [new Error("Mất kết nối."), "Mất kết nối."],
  ])("explains why the options cannot be loaded (%#)", async (failure, message) => {
    vi.mocked(getApplyOptions).mockRejectedValue(failure);
    await openTab();

    expect(screen.getByRole("alert").textContent).toBe(message);
    expect(screen.queryByRole("button", { name: "Áp dụng vào bản nháp" })).toBeNull();
  });

  it("selects the personal Draft it has just created", async () => {
    vi.mocked(createDraft).mockResolvedValue({ draft: { id: 2 } } as DraftEditor);
    await openTab();

    fireEvent.click(screen.getByRole("button", { name: "Tạo bản nháp cá nhân mới" }));
    await wait();

    expect(vi.mocked(createDraft).mock.calls).toEqual([[1, "Bản tổng hợp kết quả"]]);
    expect(picker().value).toBe("2");
    expect(card().getByTestId("current-value").textContent).toBe("Giá trị của nháp 2");
  });
});
