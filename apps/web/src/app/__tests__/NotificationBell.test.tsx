// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listNotifications } from "../../features/apply-inbox/api";
import { NotificationBell } from "../NotificationBell";

vi.mock("../../features/apply-inbox/api", () => ({
  listNotifications: vi.fn(),
}));

vi.mock("../../features/auth/useAuth", () => ({
  useAuth: () => ({
    user: { id: 7, display_name: "Người dùng", email: "user@example.test" },
  }),
}));

const sampleItems = [
  {
    id: 12,
    event_type: "AssignmentCreated",
    task_id: 50,
    submission_id: null,
    title: "Bạn được giao việc mới",
    occurred_at: "2026-12-18T08:00:00Z",
    href: "/app/tasks/50",
  },
  {
    id: 11,
    event_type: "SubmissionCreated",
    task_id: 49,
    submission_id: 3,
    title: "Có bài nộp mới",
    occurred_at: "2026-12-17T08:00:00Z",
    href: "/app/tasks/49",
  },
];

describe("NotificationBell", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.mocked(listNotifications).mockResolvedValue({
      items: sampleItems,
      next_cursor: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows a new-count badge without unread wording and clears it after opening", async () => {
    render(
      <MemoryRouter initialEntries={["/app/overview"]}>
        <NotificationBell currentTitle="Tổng quan" />
      </MemoryRouter>,
    );

    const bell = await screen.findByRole("button", { name: "Thông báo" });
    await waitFor(() => {
      expect(bell.textContent).toContain("2");
    });
    expect(document.body.textContent).not.toMatch(/chưa đọc|unread/i);

    fireEvent.click(bell);
    expect(await screen.findByRole("dialog", { name: "Thông báo" })).toBeTruthy();
    expect(screen.getByText("Bạn được giao việc mới")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Xem tất cả lịch sử thông báo/ }).getAttribute("href"),
    ).toBe("/app/inbox");

    await waitFor(() => {
      expect(bell.textContent).not.toContain("2");
    });
    expect(window.localStorage.getItem("docfill:last-seen-notif:7")).toBe("12");
  });

  it("shows the empty state when there are no notifications", async () => {
    vi.mocked(listNotifications).mockResolvedValue({ items: [], next_cursor: null });
    render(
      <MemoryRouter>
        <NotificationBell currentTitle="Tổng quan" />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Thông báo" }));
    expect(await screen.findByText("Chưa có thông báo mới.")).toBeTruthy();
  });
});
