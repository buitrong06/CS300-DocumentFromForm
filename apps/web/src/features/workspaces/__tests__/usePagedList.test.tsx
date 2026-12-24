// @vitest-environment jsdom

import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import { usePagedList } from "../usePagedList";
import { createTestView } from "./dom";

function Probe({
  load,
}: {
  load: (cursor: string | null, signal: AbortSignal) => Promise<{ items: string[]; next_cursor: string | null }>;
}) {
  const list = usePagedList(load);
  return (
    <div>
      <output data-loading={String(list.loading)}>{list.page?.items.join(",") ?? ""}</output>
      <button type="button" onClick={list.reload}>
        reload
      </button>
    </div>
  );
}

describe("usePagedList", () => {
  const view = createTestView();

  it("keeps the previous page visible while the same feed reloads", async () => {
    let resolveSecond: ((value: { items: string[]; next_cursor: string | null }) => void) | undefined;
    const load = vi
      .fn()
      .mockResolvedValueOnce({ items: ["Ban A"], next_cursor: null })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );

    await view.render(<Probe load={load} />);
    await vi.waitFor(() => expect(view.container.textContent).toContain("Ban A"));

    await act(async () => {
      view.button("reload").click();
    });

    expect(view.container.textContent).toContain("Ban A");
    expect(view.element("output").getAttribute("data-loading")).toBe("false");

    await act(async () => {
      resolveSecond?.({ items: ["Ban B"], next_cursor: null });
    });
    await vi.waitFor(() => expect(view.container.textContent).toContain("Ban B"));
  });
});
