// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../../shared/api/http";
import { PAGE_ITEMS, usePrefetchList, type LoadPage } from "../prefetchList";

afterEach(cleanup);

const firstPage = Array.from({ length: PAGE_ITEMS }, (_, index) => index + 1);

async function openList(load: LoadPage<number>) {
  const { result } = renderHook(() => usePrefetchList(load));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return result;
}

describe("usePrefetchList failures", () => {
  it.each([
    [500, firstPage],
    [403, []],
  ])("after status %i while prefetching it keeps the right rows", async (status, remaining) => {
    const load = vi
      .fn<LoadPage<number>>()
      .mockResolvedValueOnce({ items: firstPage, next_cursor: "trang-2" })
      .mockRejectedValue(new ApiError("Không tải được", status));

    const list = await openList(load);

    expect(list.current.items).toEqual(remaining);
    expect(list.current.error?.message).toBe("Không tải được");
    expect(list.current.loading).toBe(false);
    // A failed feed waits for the user instead of hammering the server.
    act(() => list.current.goTo(1));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("stops when the server keeps returning the same cursor", async () => {
    const load = vi.fn<LoadPage<number>>().mockResolvedValue({ items: [1], next_cursor: "mãi-một-trang" });

    const list = await openList(load);

    expect(load.mock.calls.map(([cursor]) => cursor)).toEqual([null, "mãi-một-trang"]);
    expect(list.current.items).toEqual([1, 1]);
    expect(list.current.pageCount).toBe(1);
  });
});
