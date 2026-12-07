import { afterEach, describe, expect, it, vi } from "vitest";

import { applyField, getApplyOptions, listNotifications } from "../api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("apply-inbox api", () => {
  it("requests the Inbox with an opaque cursor and limit", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse({ items: [], next_cursor: null }));

    await listNotifications();
    await listNotifications({ cursor: "abc_-", limit: 25 });

    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/api\/me\/notifications$/);
    expect(String(fetchMock.mock.calls[1]![0])).toMatch(
      /\/api\/me\/notifications\?cursor=abc_-&limit=25$/,
    );
  });

  it("repeats source_task_ids and passes the chosen target Draft", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse({}));

    await getApplyOptions(9, { targetDraftId: 5, sourceTaskIds: [1, 2] });
    await getApplyOptions(9);

    expect(String(fetchMock.mock.calls[0]![0])).toMatch(
      /\/api\/tasks\/9\/apply-options\?target_draft_id=5&source_task_ids=1&source_task_ids=2$/,
    );
    expect(String(fetchMock.mock.calls[1]![0])).toMatch(/\/api\/tasks\/9\/apply-options$/);
  });

  it("posts the ApplyRequest as JSON", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        draft_id: 5,
        draft_version: 5,
        field_key: "k",
        value_after: "v",
        apply_log_id: 1,
      }),
    );
    const request = {
      parent_draft_id: 5,
      expected_parent_draft_version: 4,
      target_template_field_id: 7,
      value_after: "v",
      apply_mode: "direct" as const,
      source_submission_ids: [2],
    };

    const result = await applyField(request);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/api\/apply$/);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(request);
    expect(result.draft_version).toBe(5);
  });

  it("surfaces DRAFT_VERSION_CONFLICT as a typed ApiError", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ detail: { code: "DRAFT_VERSION_CONFLICT", message: "stale" } }, 409),
    );

    await expect(
      applyField({
        parent_draft_id: 5,
        expected_parent_draft_version: 1,
        target_template_field_id: 7,
        value_after: "v",
        apply_mode: "direct",
        source_submission_ids: [2],
      }),
    ).rejects.toMatchObject({ status: 409, code: "DRAFT_VERSION_CONFLICT" });
  });
});
