// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceMemberView, WorkspaceView } from "../../../shared/api/contracts";
import { ApiError } from "../../../shared/api/http";
import { getWorkspace } from "../../workspaces/api";
import { createTask, listTemplatesForTask, listWorkspaceMembersForTask } from "../api";
import { CreateTaskPage } from "../CreateTaskPage";
import type { CreateTaskResponse } from "../types";

vi.mock("../api", () => ({
  createTask: vi.fn(),
  listTemplatesForTask: vi.fn(),
  listWorkspaceMembersForTask: vi.fn(),
}));
vi.mock("../../workspaces/api", () => ({ getWorkspace: vi.fn() }));

const member = (user_id: number, display_name: string, is_active = true): WorkspaceMemberView => ({
  user_id,
  display_name,
  role: "member",
  can_assign: false,
  is_active,
});

function OpenedTask() {
  return <p>Đã mở công việc #{useParams().taskId}</p>;
}

async function openPage() {
  render(
    <MemoryRouter initialEntries={["/app/workspaces/8/tasks/new"]}>
      <Routes>
        <Route path="/app/workspaces/:workspaceId/tasks/new" element={<CreateTaskPage />} />
        <Route path="/app/tasks/:taskId" element={<OpenedTask />} />
      </Routes>
    </MemoryRouter>,
  );
  await act(async () => {});
}

const template = () => screen.getByLabelText<HTMLSelectElement>("Mẫu tài liệu (đã xuất bản)");
const title = () => screen.getByLabelText<HTMLInputElement>("Tiêu đề công việc");
const lan = () => screen.getByRole<HTMLInputElement>("checkbox", { name: /Lan/ });
const assign = () => screen.getByRole<HTMLButtonElement>("button", { name: "Giao việc" });
const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });

function fillForm() {
  change(title(), "  Lập tờ trình ");
  fireEvent.click(lan());
}

beforeEach(() => {
  vi.mocked(getWorkspace).mockResolvedValue({
    id: 8,
    slug: "ban-to-chuc",
    name: "Ban Tổ chức",
    created_at: "2026-12-01T00:00:00Z",
    membership: { role: "admin", can_assign: true },
    capabilities: { can_assign: true, can_manage_members: true },
  } satisfies WorkspaceView);
  vi.mocked(listTemplatesForTask).mockResolvedValue([
    { id: 1, name: "Bản nháp", status: "draft" },
    { id: 2, name: "Tờ trình", status: "published" },
    { id: 3, name: "Đã lưu trữ", status: "archived" },
  ]);
  vi.mocked(listWorkspaceMembersForTask).mockResolvedValue({
    items: [member(7, "Lan"), member(8, "Đã nghỉ", false)],
    next_cursor: null,
  });
  vi.mocked(createTask).mockResolvedValue({ task: { id: 77 } } as CreateTaskResponse);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("CreateTaskPage", () => {
  it("offers only published Templates and active members", async () => {
    await openPage();

    expect([...template().options].map((option) => option.text)).toEqual([
      "Chọn mẫu tài liệu",
      "Tờ trình",
    ]);
    expect(template().value).toBe("2");
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(lan()).toBeTruthy();
  });

  it.each([
    ["Template", () => change(template(), "")],
    ["title", () => change(title(), "   ")],
    ["recipient", () => fireEvent.click(lan())],
  ])("cannot assign work without a %s", async (_name, remove) => {
    await openPage();
    expect(assign().disabled).toBe(true);
    fillForm();
    expect(assign().disabled).toBe(false);

    remove();

    expect(assign().disabled).toBe(true);
  });

  it("sends the cleaned form and opens the new Task", async () => {
    await openPage();
    fillForm();
    change(screen.getByLabelText("Hướng dẫn (tùy chọn)"), "   ");
    fireEvent.click(screen.getByRole("button", { name: "Hạn hoàn thành (tùy chọn)" }));
    change(screen.getByLabelText("Ngày"), "2026-12-30");
    change(screen.getByLabelText("Giờ"), "17:00");
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận" }));

    fireEvent.click(assign());
    await act(async () => {});

    expect(vi.mocked(createTask).mock.calls).toEqual([
      [
        8,
        {
          template_id: 2,
          title: "Lập tờ trình",
          assignee_ids: [7],
          instructions: null,
          due_at: new Date("2026-12-30T17:00").toISOString(),
        },
      ],
    ]);
    expect(screen.getByText("Đã mở công việc #77")).toBeTruthy();
  });

  it("shows each server error next to its input and keeps the form", async () => {
    vi.mocked(createTask).mockRejectedValue(
      new ApiError("Dữ liệu chưa hợp lệ.", 422, {
        field_errors: [
          { field: "title", code: "x", message: "Tiêu đề quá dài." },
          { field: "assignee_ids", code: "x", message: "Lan đã rời nhóm." },
        ],
      }),
    );
    await openPage();
    fillForm();

    fireEvent.click(assign());
    await act(async () => {});

    expect(screen.getByText("Dữ liệu chưa hợp lệ.")).toBeTruthy();
    expect(title().parentElement?.textContent).toContain("Tiêu đề quá dài.");
    expect(lan().closest("fieldset")?.textContent).toContain("Lan đã rời nhóm.");
    expect(title().value).toBe("  Lập tờ trình ");
    expect(assign().disabled).toBe(false);
  });

  it("shows no form when Templates or members cannot be loaded", async () => {
    vi.mocked(listWorkspaceMembersForTask).mockRejectedValue(new Error("Bạn không có quyền."));
    await openPage();

    expect(screen.getByRole("alert").textContent).toBe("Bạn không có quyền.");
    expect(screen.queryByRole("button", { name: "Giao việc" })).toBeNull();
  });
});
