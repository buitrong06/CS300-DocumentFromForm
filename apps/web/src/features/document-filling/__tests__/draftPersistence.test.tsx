// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../../shared/api/http";
import { getTaskDetail } from "../../tasks/api";
import { getDraft, requestPreview, saveDraft } from "../api";
import { DraftEditorPage } from "../DraftEditorPage";
import type { DraftEditor, DraftField } from "../types";

vi.mock("../api", () => ({
  getDraft: vi.fn(),
  saveDraft: vi.fn(),
  requestPreview: vi.fn(),
  exportDraft: vi.fn(),
  runSemanticCheck: vi.fn(),
}));

vi.mock("../../tasks/api", () => ({
  getTaskDetail: vi.fn(),
}));

function fixture(version: number, values: Record<string, string>, scoped = false): DraftEditor {
  const fields: DraftField[] = ["Mục đích", "Kinh phí", "Bối cảnh"].map((label, index) => ({
    id: index + 1,
    field_key: ["purpose", "budget", "context"][index],
    label,
    field_type: "short_text",
    is_required: false,
    instructions: null,
    display_order: index,
    bindings: [],
    choice_options: [],
    automatic_rules: [],
    semantic_criteria: [],
  }));
  return {
    draft: {
      id: 42, title: "Tờ trình thử nghiệm", template_id: 2,
      version, is_personal: !scoped, field_values: values, updated_at: "2026-12-16T00:00:00Z",
    },
    template_name: "Tờ trình",
    fields,
    required_complete: 0,
    required_total: 0,
    validation: {
      draft_id: 42, draft_version: version, checked_field_keys: [], findings: [],
      gate: { final_export_allowed: true, submit_allowed: true, blocking_codes: [], warning_codes: [] },
    },
    assignment_context: scoped ? {
      task_id: 1, assignment_id: 3, workspace_id: 2, can_submit: true,
      field_access: fields.map((field) => ({
        template_field_id: field.id,
        field_key: field.field_key,
        access_mode: field.field_key === "context" ? "readonly" : "editable",
      })),
    } : null,
  };
}

const initialValues = { purpose: "Nội dung cũ", budget: "100", context: "Thông tin tham khảo" };

function openDraft() {
  const router = createMemoryRouter([
    { path: "/app/forms", element: <h1>Thư viện</h1> },
    { path: "/app/overview", element: <h1>Tổng quan</h1> },
    { path: "/app/drafts/:draftId", element: <><Link to="/app/overview">Đi tới Tổng quan</Link><DraftEditorPage /></> },
  ], { initialEntries: ["/app/forms", "/app/drafts/42", "/app/overview?from=history#today"], initialIndex: 1 });
  render(<RouterProvider router={router} />);
  return router;
}

// jsdom has HTMLDialogElement and the open attribute, but no modal methods.
beforeAll(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
});

afterAll(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getDraft).mockResolvedValue(fixture(2, initialValues));
  vi.mocked(requestPreview).mockRejectedValue(new Error("Không có PDF trong fixture"));
  vi.mocked(getTaskDetail).mockRejectedValue(new Error("Không tải được chi tiết công việc"));
});

afterEach(cleanup);

describe("Draft persistence and navigation", () => {
  it("keeps local edits on blocked links and POP and resumes the exact destination after saving", async () => {
    const router = openDraft();
    const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "Mục đích" });
    fireEvent.change(input, { target: { value: "Nội dung mới" } });
    fireEvent.click(screen.getByRole("link", { name: "Đi tới Tổng quan" }));
    let dialog = await screen.findByRole("dialog", { name: "Rời bản nháp?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Ở lại" }));
    expect(input.value).toBe("Nội dung mới");

    // Updating location state for the same editor keeps the local edits and does not block.
    await act(() => router.navigate("?from=library", { replace: true, state: { navSection: "forms" } }));
    expect(router.state.location.search).toBe("?from=library");
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(() => router.navigate(-1));
    dialog = await screen.findByRole("dialog", { name: "Rời bản nháp?" });
    expect(router.state.location.pathname).toBe("/app/drafts/42");
    fireEvent.click(within(dialog).getByRole("button", { name: "Ở lại" }));

    await act(() => router.navigate(1));
    dialog = await screen.findByRole("dialog", { name: "Rời bản nháp?" });
    vi.mocked(saveDraft).mockResolvedValueOnce(fixture(3, { ...initialValues, purpose: "Nội dung mới" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Lưu và rời đi" }));
    expect(await screen.findByRole("heading", { name: "Tổng quan" })).toBeTruthy();
    expect(router.state.location.search).toBe("?from=history");
    expect(router.state.location.hash).toBe("#today");
    expect(saveDraft).toHaveBeenCalledWith(42, {
      expected_version: 2,
      field_values: { ...initialValues, purpose: "Nội dung mới" },
    });
  });

  it.each([
    { savedPurpose: "Lần đầu", savedBudget: "100" },
    { savedPurpose: "LẦN ĐẦU", savedBudget: "100.00" },
  ])("retains newer edits after an in-flight save returns $savedPurpose", async ({ savedPurpose, savedBudget }) => {
    openDraft();
    let finishSave!: (draft: DraftEditor) => void;
    vi.mocked(saveDraft).mockImplementationOnce(() => new Promise((resolve) => { finishSave = resolve; }));
    const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "Mục đích" });
    fireEvent.change(input, { target: { value: "Lần đầu" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu ngay" }));
    fireEvent.change(input, { target: { value: "Lần sau" } });
    fireEvent.click(screen.getByRole("link", { name: "Đi tới Tổng quan" }));
    const dialog = await screen.findByRole("dialog", { name: "Rời bản nháp?" });
    const saveAndLeave = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Lưu và rời đi" });
    expect(saveAndLeave.disabled).toBe(true);

    await act(async () => finishSave(fixture(3, { ...initialValues, purpose: savedPurpose, budget: savedBudget })));
    expect(input.value).toBe("Lần sau");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Kinh phí" }).value).toBe(savedBudget);
    expect(saveAndLeave.disabled).toBe(false);
    vi.mocked(saveDraft).mockResolvedValueOnce(fixture(4, { ...initialValues, purpose: "Lần sau", budget: savedBudget }));
    fireEvent.click(saveAndLeave);

    expect(await screen.findByRole("heading", { name: "Tổng quan" })).toBeTruthy();
    expect(saveDraft).toHaveBeenLastCalledWith(42, {
      expected_version: 3,
      field_values: { ...initialValues, purpose: "Lần sau", budget: savedBudget },
    });
  });

  it.each(["loading", "failed"])("uses ordinary Root Task confirmation when Task details are %s", async (status) => {
    const root = fixture(2, initialValues, true);
    for (const field of root.assignment_context!.field_access) field.access_mode = "editable";
    vi.mocked(getDraft).mockResolvedValue(root);
    if (status === "loading") vi.mocked(getTaskDetail).mockReturnValue(new Promise(() => {}));
    openDraft();

    fireEvent.click(await screen.findByRole("button", { name: "Nộp bài" }));
    const dialog = screen.getByRole("dialog", { name: "Xác nhận nộp bài" });
    expect(dialog.textContent).toContain("chụp bản nháp hiện tại");
    expect(dialog.textContent).not.toContain("Phạm vi nộp");
  });

  it("uses editable labels when read-only access identifies a Subtask without Task details", async () => {
    vi.mocked(getDraft).mockResolvedValue(fixture(2, initialValues, true));
    openDraft();

    fireEvent.click(await screen.findByRole("button", { name: "Nộp bài" }));
    const dialog = screen.getByRole("dialog", { name: "Xác nhận nộp bài" });
    expect(dialog.textContent).toContain("Phạm vi nộp: Mục đích, Kinh phí.");
    expect(dialog.textContent).not.toContain("Bối cảnh");
  });

  it("requires a choice for overlapping edits and keeps the server's untouched and read-only fields", async () => {
    const serverValues = { purpose: "Nội dung từ server", budget: "200", context: "Bối cảnh mới" };
    vi.mocked(getDraft).mockResolvedValueOnce(fixture(2, initialValues, true))
      .mockResolvedValueOnce(fixture(3, serverValues, true));
    vi.mocked(saveDraft).mockRejectedValueOnce(new ApiError("Conflict", 409))
      .mockResolvedValueOnce(fixture(4, { ...serverValues, purpose: "Nội dung của tôi" }, true));
    openDraft();

    fireEvent.change(await screen.findByRole("textbox", { name: "Mục đích" }), { target: { value: "Nội dung của tôi" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu ngay" }));
    fireEvent.click(await screen.findByRole("button", { name: "Tải phiên bản mới" }));
    const conflict = await screen.findByRole("group", { name: "Chọn giá trị cho Mục đích" });
    expect(within(conflict).getByText("Nội dung từ server")).toBeTruthy();
    expect(within(conflict).getByText("Nội dung của tôi")).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Kinh phí" }).value).toBe("200");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: /Bối cảnh/ }).value).toBe("Bối cảnh mới");
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Lưu thay đổi của tôi" });
    expect(save.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Nộp bài" }).disabled).toBe(true);

    fireEvent.click(within(conflict).getByRole("button", { name: "Giữ chỉnh sửa của tôi" }));
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByText("Đã tự động lưu")).toBeTruthy());
    expect(saveDraft).toHaveBeenLastCalledWith(42, {
      expected_version: 3,
      field_values: { purpose: "Nội dung của tôi", budget: "200" },
    });
  });
});
