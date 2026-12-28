// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RichTextField } from "../components/RichTextField";

const onChange = vi.fn<(value: string) => void>();
const boldDocument = JSON.stringify({
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Đậm", marks: [{ type: "bold" }] }] },
  ],
});

const field = (value: string, disabled = false) => (
  <RichTextField id="noi-dung" label="Nội dung" value={value} disabled={disabled} onChange={onChange} />
);
const box = () => screen.findByLabelText("Nội dung");

describe("RichTextField", () => {
  beforeEach(() => {
    onChange.mockReset();
    // The toolbar scrolls the cursor into view; jsdom has no layout, so it lacks these methods.
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => new DOMRect();
  });
  afterEach(cleanup);

  it("loads plain text and formatted JSON", async () => {
    const view = render(field("Chữ thường"));
    expect((await box()).textContent).toBe("Chữ thường");
    view.unmount();

    render(field(boldDocument));
    expect((await box()).querySelector("strong")?.textContent).toBe("Đậm");
  });

  it("emits a Tiptap document when the user formats the text", async () => {
    render(field("Một mục"));
    await box();
    onChange.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Danh sách dấu đầu dòng" }));

    // Tiptap may add an empty paragraph after the list.
    const emitted = JSON.parse(onChange.mock.lastCall![0]) as { type: string; content: unknown[] };
    expect(emitted.type).toBe("doc");
    expect(emitted.content[0]).toEqual({
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Một mục" }] }],
        },
      ],
    });
  });

  it("locks the text and the whole toolbar when disabled", async () => {
    render(field(boldDocument, true));

    expect((await box()).getAttribute("contenteditable")).toBe("false");
    const toolbar = screen.getAllByRole<HTMLButtonElement>("button");
    expect(toolbar).toHaveLength(4);
    expect(toolbar.every((item) => item.disabled)).toBe(true);
  });

  it("shows a value replaced from outside", async () => {
    const view = render(field(boldDocument));
    await box();

    view.rerender(field("Bản mới từ máy chủ"));

    expect((await box()).textContent).toBe("Bản mới từ máy chủ");
  });

  it.each([
    ["empty", ""],
    ["plain text", "Chữ thường"],
  ])("reports no change when it opens with %s", async (_name, value) => {
    render(field(value));
    await box();

    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not report a value replaced from outside as an edit", async () => {
    const view = render(field(boldDocument));
    await box();
    onChange.mockClear();

    view.rerender(field("Bản mới từ máy chủ"));
    await box();

    expect(onChange).not.toHaveBeenCalled();
  });

  describe("when the page passes back typed values one step late", () => {
    const pressed = (name: string) =>
      screen.getByRole("button", { name }).getAttribute("aria-pressed");

    it("keeps the newer edit instead of going back to the older value", async () => {
      const view = render(field("Một mục"));
      await box();
      onChange.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Danh sách dấu đầu dòng" }));
      const older = onChange.mock.lastCall![0];
      fireEvent.click(screen.getByRole("button", { name: "Danh sách đánh số" }));
      expect(onChange.mock.lastCall![0]).not.toBe(older);

      view.rerender(field(older));

      expect((await box()).querySelector("ol")?.textContent).toBe("Một mục");
      expect(pressed("Danh sách đánh số")).toBe("true");
    });

    it("still shows an older value that is restored later from outside", async () => {
      const view = render(field("Một mục"));
      await box();
      onChange.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Danh sách dấu đầu dòng" }));
      const older = onChange.mock.lastCall![0];
      view.rerender(field(older));
      fireEvent.click(screen.getByRole("button", { name: "Danh sách đánh số" }));
      view.rerender(field(onChange.mock.lastCall![0]));

      view.rerender(field(older)); // e.g. "Tải phiên bản mới" after a conflict

      expect((await box()).querySelector("ul")?.textContent).toBe("Một mục");
      expect((await box()).querySelector("ol")).toBeNull();
    });
  });
});
