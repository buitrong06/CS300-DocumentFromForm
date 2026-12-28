// @vitest-environment jsdom

import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { click, createTestView } from "../../workspaces/__tests__/dom";
import { LibraryEntryItem, type LibraryEntryItemProps } from "../LibraryEntryItem";

const fetchPreviewBlob = vi.fn();

vi.mock("../api", () => ({
  fetchPreviewBlob: (...args: unknown[]) => fetchPreviewBlob(...args),
}));

describe("LibraryEntryItem", () => {
  const view = createTestView();

  beforeEach(() => {
    fetchPreviewBlob.mockReset();
    Object.assign(URL, {
      createObjectURL: () => "blob:page-1",
      revokeObjectURL: () => undefined,
    });
  });

  function renderItem(overrides: Partial<LibraryEntryItemProps> = {}) {
    return view.render(
      <MemoryRouter>
        <LibraryEntryItem
          to="/app/forms/7"
          title="Tờ trình cơ quan"
          statusLabel="Đã xuất bản"
          statusTone="green"
          updatedAt="2026-12-05T10:00:00Z"
          previewPath="/api/templates/7/preview"
          previewKindLabel="Mẫu biểu"
          {...overrides}
        />
      </MemoryRouter>,
    );
  }

  it("shows the first-page preview, then title, status and modification date", async () => {
    fetchPreviewBlob.mockResolvedValue(new Blob(["png"], { type: "image/png" }));

    await renderItem();
    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchPreviewBlob).toHaveBeenCalledWith("/api/templates/7/preview");
    const image = view.element<HTMLImageElement>(".lib-entry-preview-image");
    expect(image.getAttribute("src")).toBe("blob:page-1");
    expect(image.getAttribute("alt")).toBe("Bản xem trước trang đầu của Tờ trình cơ quan");
    expect(view.container.textContent).toContain("Đã xuất bản");
    expect(view.container.textContent).toContain("Cập nhật");
    expect(view.container.textContent).toContain("05/12/2026");
    expect(view.element(".lib-entry-title").getAttribute("href")).toBe("/app/forms/7");
  });

  it("retries once with refresh=1 when the preview cannot be loaded", async () => {
    fetchPreviewBlob
      .mockRejectedValueOnce(new Error("stale preview"))
      .mockResolvedValueOnce(new Blob(["png"], { type: "image/png" }));

    await renderItem();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchPreviewBlob.mock.calls).toEqual([
      ["/api/templates/7/preview"],
      ["/api/templates/7/preview?refresh=1"],
    ]);
    expect(view.element(".lib-entry-preview-image")).toBeTruthy();
  });

  it("shows a placeholder page when the preview keeps failing", async () => {
    fetchPreviewBlob.mockRejectedValue(new Error("render failed"));

    await renderItem();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchPreviewBlob).toHaveBeenCalledTimes(2);
    expect(view.container.querySelector(".lib-entry-preview-placeholder")).not.toBeNull();
    expect(view.container.textContent).toContain("Chưa xem trước được");
    expect(view.container.textContent).toContain("Tờ trình cơ quan");
  });

  it("waits until the card is near the viewport before requesting a preview", async () => {
    const callbacks: Array<(entries: Partial<IntersectionObserverEntry>[]) => void> = [];
    const observe = vi.fn();
    const disconnect = vi.fn();
    class FakeIntersectionObserver {
      constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
        callbacks.push(callback);
      }
      observe = observe;
      disconnect = disconnect;
      unobserve = vi.fn();
    }
    const original = globalThis.IntersectionObserver;
    // @ts-expect-error test double for the browser API
    globalThis.IntersectionObserver = FakeIntersectionObserver;
    fetchPreviewBlob.mockResolvedValue(new Blob(["png"], { type: "image/png" }));
    try {
      await renderItem();
      expect(observe).toHaveBeenCalledTimes(1);
      expect(fetchPreviewBlob).not.toHaveBeenCalled();
      expect(view.container.querySelector(".lib-entry-preview-skeleton")).not.toBeNull();

      await act(async () => {
        callbacks[0]?.([{ isIntersecting: true }]);
        await Promise.resolve();
      });

      expect(fetchPreviewBlob).toHaveBeenCalledWith("/api/templates/7/preview");
      expect(view.element(".lib-entry-preview-image")).toBeTruthy();
      expect(disconnect).toHaveBeenCalled();
    } finally {
      globalThis.IntersectionObserver = original;
    }
  });

  it("hides the settings menu when there are no actions", async () => {
    fetchPreviewBlob.mockResolvedValue(new Blob(["png"], { type: "image/png" }));

    await renderItem();
    expect(view.container.querySelector(".lib-entry-menu-trigger")).toBeNull();
  });

  it("opens a three-dot menu with the given actions and closes after choosing one", async () => {
    fetchPreviewBlob.mockResolvedValue(new Blob(["png"], { type: "image/png" }));
    const rename = vi.fn();
    const remove = vi.fn();

    await renderItem({
      menuActions: [
        { label: "Đổi tên", onSelect: rename },
        { label: "Xóa", onSelect: remove, danger: true },
      ],
    });

    const trigger = view.element<HTMLButtonElement>(".lib-entry-menu-trigger");
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(view.container.querySelector('[role="menu"]')).toBeNull();

    await click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(view.container.querySelector('[role="menu"]')?.textContent).toContain("Xóa");

    await click(view.button("Đổi tên"));
    expect(rename).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    expect(view.container.querySelector('[role="menu"]')).toBeNull();
  });

  it("closes the menu with Escape", async () => {
    fetchPreviewBlob.mockResolvedValue(new Blob(["png"], { type: "image/png" }));

    await renderItem({ menuActions: [{ label: "Xóa", onSelect: vi.fn() }] });
    await click(view.element<HTMLButtonElement>(".lib-entry-menu-trigger"));
    expect(view.container.querySelector('[role="menu"]')).not.toBeNull();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(view.container.querySelector('[role="menu"]')).toBeNull();
  });
});
