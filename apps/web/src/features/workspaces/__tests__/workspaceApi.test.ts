import { afterEach, describe, expect, it, vi } from "vitest";

import { createTaskComment, listMentionOptions, listTaskComments, removeWorkspaceMember } from "../api";

afterEach(() => vi.unstubAllGlobals());

describe("TV1 API client", () => {
  it("uses the membership DELETE endpoint and accepts its empty 204 response", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    await expect(removeWorkspaceMember(5, 9)).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/api\/workspaces\/5\/members\/9$/), {
      method: "DELETE",
    });
  });

  it("keeps shared and private requests distinct and sends the exact mention payload", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () =>
      Response.json({ items: [], next_cursor: null })
    );
    vi.stubGlobal("fetch", fetch);
    await listTaskComments(50, null, null);
    await listMentionOptions(50, 40, "submission", "SUB-2", "next");
    await createTaskComment(50, 40, "😀 Hỏi @Kinh phí", [
      { offset: 6, length: 9, type: "field", id: 60 },
    ]);
    const [shared, options, create] = fetch.mock.calls;
    expect(new URL(String(shared[0])).searchParams.has("assignment_id")).toBe(false);
    expect(Object.fromEntries(new URL(String(options[0])).searchParams)).toEqual({
      assignment_id: "40", type: "submission", q: "SUB-2", cursor: "next",
    });
    expect(create[1]?.method).toBe("POST");
    expect(JSON.parse(String(create[1]?.body))).toEqual({
      assignment_id: 40, body: "😀 Hỏi @Kinh phí",
      mentions: [{ offset: 6, length: 9, type: "field", id: 60 }],
    });
  });
});
