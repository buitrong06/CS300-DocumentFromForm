// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { NotificationView } from "../../../shared/api/contracts";
import { listNotifications } from "../api";
import { InboxPage } from "../InboxPage";

vi.mock("../api", () => ({ listNotifications: vi.fn() }));

const notification = (id: number): NotificationView => ({
  id,
  event_type: "TASK_ASSIGNED",
  task_id: id,
  submission_id: null,
  title: `Thông báo ${id}`,
  occurred_at: "2026-12-06T08:00:00Z",
  href: `/app/tasks/${id}`,
});
const titles = () => screen.getAllByText(/^Thông báo \d+$/).map((item) => item.textContent);
const loadMore = () => fireEvent.click(screen.getByRole("button", { name: "Tải thêm" }));

async function openInbox() {
  render(
    <MemoryRouter>
      <InboxPage />
    </MemoryRouter>,
  );
  await screen.findByText("Thông báo 1");
}

describe("InboxPage", () => {
  beforeEach(() => {
    vi.mocked(listNotifications).mockResolvedValueOnce({
      items: [notification(1)],
      next_cursor: "trang-2",
    });
  });

  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it("appends the next page using the server's cursor", async () => {
    vi.mocked(listNotifications).mockResolvedValueOnce({ items: [notification(2)], next_cursor: null });
    await openInbox();

    loadMore();

    await screen.findByText("Thông báo 2");
    expect(titles()).toEqual(["Thông báo 1", "Thông báo 2"]);
    expect(vi.mocked(listNotifications).mock.lastCall?.[0]).toMatchObject({ cursor: "trang-2" });
    expect(screen.queryByRole("button", { name: "Tải thêm" })).toBeNull();
  });

  it("keeps the loaded notifications when the next page fails", async () => {
    vi.mocked(listNotifications).mockRejectedValueOnce(new Error("Máy chủ bận."));
    await openInbox();

    loadMore();

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Máy chủ bận."));
    expect(titles()).toEqual(["Thông báo 1"]);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Tải thêm" }).disabled).toBe(false);
  });
});
