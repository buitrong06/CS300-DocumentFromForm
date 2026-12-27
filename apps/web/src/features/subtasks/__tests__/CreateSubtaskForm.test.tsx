// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceMemberView } from "../../../shared/api/contracts";
import { ApiError } from "../../../shared/api/http";
import { listActiveWorkspaceMembers } from "../../workspaces/api";
import { createSubtask, getSubtaskOptions } from "../api";
import { CreateSubtaskForm } from "../CreateSubtaskForm";
import type { CreateSubtaskResponse, SubtaskOptionsResponse } from "../types";

vi.mock("../api", () => ({ createSubtask: vi.fn(), getSubtaskOptions: vi.fn() }));
vi.mock("../../workspaces/api", () => ({ listActiveWorkspaceMembers: vi.fn() }));

const options: SubtaskOptionsResponse = {
  workspaces: [
    { id: 1, name: "Ban Hậu cần" },
    { id: 2, name: "Ban Truyền thông" },
  ],
  fields: [
    { template_field_id: 11, field_key: "kinh_phi", label: "Kinh phí", allowed_access_modes: ["readonly", "editable"] },
    { template_field_id: 12, field_key: "boi_canh", label: "Bối cảnh", allowed_access_modes: ["readonly"] },
    { template_field_id: 13, field_key: "ghi_chu", label: "Ghi chú", allowed_access_modes: ["readonly", "editable"] },
  ],
  sibling_subtasks: [
    { task_id: 99, workspace_id: 1, title: "Việc song song", editable_template_field_ids: [11] },
  ],
  parent_due_at: "2026-12-10T10:00:00Z",
};
const member = (user_id: number, display_name: string): WorkspaceMemberView => ({
  user_id,
  display_name,
  role: "member",
  can_assign: false,
  is_active: true,
});

const onCancel = vi.fn();
const onCreated = vi.fn();
const settle = () => act(async () => {});

function OpenedTask() {
  return <p>Đã mở việc #{useParams().taskId}</p>;
}

async function openForm() {
  render(
    <MemoryRouter initialEntries={["/form"]}>
      <Routes>
        <Route
          path="/form"
          element={<CreateSubtaskForm parentAssignmentId={4} onCancel={onCancel} onCreated={onCreated} />}
        />
        <Route path="/app/tasks/:taskId" element={<OpenedTask />} />
      </Routes>
    </MemoryRouter>,
  );
  await settle();
}

const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const access = (field: string) => screen.getByLabelText<HTMLSelectElement>(`Quyền trường ${field}`);
const recipient = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
/** Submits past the browser's own `required` check, which would hide the form's messages. */
const submit = async () => {
  fireEvent.submit(screen.getByRole("form"));
  await settle();
};

function fillForm() {
  change("Tiêu đề việc con", "  Tính kinh phí ");
  fireEvent.click(recipient("Lan"));
  change("Quyền trường Kinh phí", "editable");
}

beforeEach(() => {
  vi.mocked(getSubtaskOptions).mockResolvedValue(options);
  vi.mocked(listActiveWorkspaceMembers).mockImplementation(async (id) =>
    id === 1 ? [member(7, "Lan"), member(8, "Minh")] : [member(7, "Lan"), member(9, "Hoa")],
  );
  vi.mocked(createSubtask).mockResolvedValue({ task: { id: 77 } } as CreateSubtaskResponse);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("CreateSubtaskForm Field permissions", () => {
  it("hides every Field by default and offers editing only where the server allows it", async () => {
    await openForm();

    for (const label of ["Kinh phí", "Bối cảnh", "Ghi chú"]) expect(access(label).value).toBe("hidden");
    const choices = (label: string) => [...access(label).options].map((option) => option.value);
    expect(choices("Kinh phí")).toEqual(["hidden", "readonly", "editable"]);
    expect(choices("Bối cảnh")).toEqual(["hidden", "readonly"]);
  });

  it("sends editable and readonly Fields in their own lists and leaves hidden ones out", async () => {
    await openForm();
    fillForm();
    change("Quyền trường Bối cảnh", "readonly");
    change("Hướng dẫn (tùy chọn)", " Làm tròn đến nghìn ");
    fireEvent.click(screen.getByRole("button", { name: "Hạn hoàn thành (tùy chọn)" }));
    change("Ngày", "2026-12-09");
    change("Giờ", "17:00");
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận" }));

    await submit();

    expect(vi.mocked(createSubtask).mock.calls).toEqual([
      [
        4,
        {
          workspace_id: 1,
          title: "Tính kinh phí",
          assignee_ids: [7],
          editable_template_field_ids: [11],
          readonly_template_field_ids: [12],
          instructions: "Làm tròn đến nghìn",
          due_at: new Date("2026-12-09T17:00").toISOString(),
        },
      ],
    ]);
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Đã mở việc #77")).toBeTruthy();
  });
});

describe("CreateSubtaskForm validation", () => {
  it.each([
    [
      "workspace",
      () => change("Không gian làm việc đích", ""),
      "Vui lòng chọn không gian làm việc đích.",
    ],
    ["title", () => change("Tiêu đề việc con", "   "), "Tiêu đề việc con không được để trống."],
    [
      "recipient",
      () => fireEvent.click(recipient("Lan")),
      "Vui lòng chọn ít nhất một người nhận việc.",
    ],
    [
      "editable Field",
      () => change("Quyền trường Kinh phí", "readonly"),
      "Vui lòng chọn ít nhất một trường được phép chỉnh sửa.",
    ],
  ])("blocks a Subtask without a %s", async (_name, remove, message) => {
    await openForm();
    fillForm();
    remove();

    await submit();

    expect(screen.getByRole("alert").textContent).toBe(message);
    expect(createSubtask).not.toHaveBeenCalled();
  });

  it("warns about overlapping Fields and a late due date without blocking", async () => {
    await openForm();
    fillForm();
    fireEvent.click(screen.getByRole("button", { name: "Hạn hoàn thành (tùy chọn)" }));
    change("Ngày", "2026-12-20");
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận" }));

    const warning = screen.getByRole("status").textContent;
    expect(warning).toContain("Việc song song");
    expect(warning).toContain("muộn hơn hạn của công việc cha");

    await submit();
    expect(createSubtask).toHaveBeenCalledTimes(1);
  });
});

describe("CreateSubtaskForm target Workspace", () => {
  it("drops the chosen recipients when the Workspace changes", async () => {
    await openForm();
    fillForm();
    expect(recipient("Lan").checked).toBe(true);

    change("Không gian làm việc đích", "2");
    await settle();

    // Lan belongs to both Workspaces but was only chosen in the first one.
    expect(recipient("Lan").checked).toBe(false);
    expect(recipient("Hoa").checked).toBe(false);
    expect(screen.queryByLabelText("Minh")).toBeNull();
  });

  it("ignores a slow member list of the previous Workspace", async () => {
    let finishFirst: (members: WorkspaceMemberView[]) => void = () => {};
    vi.mocked(listActiveWorkspaceMembers).mockImplementation((id) =>
      id === 1
        ? new Promise((resolve) => (finishFirst = resolve))
        : Promise.resolve([member(9, "Hoa")]),
    );
    await openForm();
    change("Không gian làm việc đích", "2");
    await settle();

    await act(async () => finishFirst([member(8, "Minh")]));

    expect(recipient("Hoa")).toBeTruthy();
    expect(screen.queryByLabelText("Minh")).toBeNull();
  });

  it("cannot be submitted when the user may not assign work anywhere", async () => {
    vi.mocked(getSubtaskOptions).mockResolvedValue({ ...options, workspaces: [] });
    await openForm();

    expect(screen.getByRole("alert").textContent).toContain("chưa có quyền giao việc");
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Xác nhận tạo việc con" }).disabled,
    ).toBe(true);
  });
});

describe("CreateSubtaskForm server responses", () => {
  it.each([
    [
      new ApiError("Dữ liệu chưa hợp lệ", 422, {
        field_errors: [
          { field: "title", code: "x", message: "Tiêu đề quá dài." },
          { field: "due_at", code: "x", message: "Hạn đã qua." },
        ],
      }),
      "Tiêu đề quá dài. Hạn đã qua.",
    ],
    [new ApiError("Phân công này đã bị hủy.", 409), "Phân công này đã bị hủy."],
  ])("explains a refusal and keeps what was entered (%#)", async (failure, message) => {
    vi.mocked(createSubtask).mockRejectedValue(failure);
    await openForm();
    fillForm();

    await submit();

    expect(screen.getByRole("alert").textContent).toBe(message);
    expect(screen.getByLabelText<HTMLInputElement>("Tiêu đề việc con").value).toBe("  Tính kinh phí ");
    expect(recipient("Lan").checked).toBe(true);
    expect(access("Kinh phí").value).toBe("editable");
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("locks both actions while the Subtask is being created", async () => {
    vi.mocked(createSubtask).mockReturnValue(new Promise(() => {}));
    await openForm();
    fillForm();

    await submit();

    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Đang tạo việc con…" }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Hủy" }).disabled).toBe(true);
    expect(createSubtask).toHaveBeenCalledTimes(1);
  });

  it("can be closed when its options cannot be loaded", async () => {
    vi.mocked(getSubtaskOptions).mockRejectedValue(new Error("Không tìm thấy phân công."));
    await openForm();
    expect(screen.getByRole("alert").textContent).toContain("Không tìm thấy phân công.");

    fireEvent.click(screen.getByRole("button", { name: "Đóng" }));

    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
