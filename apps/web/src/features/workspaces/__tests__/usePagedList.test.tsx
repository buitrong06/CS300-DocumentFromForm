// @vitest-environment jsdom

import { act } from "react";
import { describe, expect, it, vi } from "vitest";

import { ApiError } from "../../../shared/api/http";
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
      <button type="button" onClick={() => void list.loadMore()}>
        more
      </button>
      {list.error instanceof Error && <p role="alert">{list.error.message}</p>}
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

  const shown = () => view.element("output").textContent;
  const firstPage = { items: ["Ban A"], next_cursor: "trang-2" };

  it("appends the next page once even when asked twice", async () => {
    let finish: ((page: { items: string[]; next_cursor: string | null }) => void) | undefined;
    const load = vi
      .fn()
      .mockResolvedValueOnce(firstPage)
      .mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    await view.render(<Probe load={load} />);

    await act(async () => {
      view.button("more").click();
      view.button("more").click();
    });
    await act(async () => finish?.({ items: ["Ban B"], next_cursor: null }));

    expect(load.mock.calls.map(([cursor]) => cursor)).toEqual([null, "trang-2"]);
    expect(shown()).toBe("Ban A,Ban B");
  });

  it.each([
    [403, ""],
    [404, ""],
    [500, "Ban A"],
  ])("after status %i on the next page it shows '%s'", async (status, remaining) => {
    const load = vi
      .fn()
      .mockResolvedValueOnce(firstPage)
      .mockRejectedValueOnce(new ApiError("Không tải được", status));
    await view.render(<Probe load={load} />);
    expect(shown()).toBe("Ban A");

    await act(async () => view.button("more").click());

    expect(shown()).toBe(remaining);
    expect(view.element('[role="alert"]').textContent).toBe("Không tải được");
  });
});
