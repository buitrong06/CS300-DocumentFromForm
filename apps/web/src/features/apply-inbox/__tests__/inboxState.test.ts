import { describe, expect, it } from "vitest";

import { countUnread, markAllRead, markRead, type InboxItem } from "../inboxState";

const items: InboxItem[] = [
  { id: 901, read: false },
  { id: 902, read: false },
  { id: 903, read: true },
];

describe("inboxState", () => {
  it("counts unread notifications", () => {
    expect(countUnread(items)).toBe(2);
  });

  it("marks one notification read without touching the rest", () => {
    const next = markRead(items, 901);
    expect(next.map((item) => item.read)).toEqual([true, false, true]);
    expect(items[0].read).toBe(false);
  });

  it("leaves the list untouched for an unknown id", () => {
    expect(markRead(items, 404)).toBe(items);
  });

  it("marks everything read", () => {
    const next = markAllRead(items);
    expect(countUnread(next)).toBe(0);
  });
});
