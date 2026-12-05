import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SubmitAssignmentAction } from "../SubmitAssignmentAction";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("UC-B04 SubmitAssignmentAction", () => {
  it("renders nothing when the Assignment cannot be submitted", () => {
    const html = renderToString(
      <SubmitAssignmentAction
        assignmentId={4}
        draftVersion={2}
        canSubmit={false}
        submitAllowed
      />,
    );

    expect(html).toBe("");
  });

  it("renders a disabled submit button while deterministic rules block Submit", () => {
    const html = renderToString(
      <SubmitAssignmentAction assignmentId={4} draftVersion={2} canSubmit submitAllowed={false} />,
    );

    expect(html).toContain("<button");
    expect(html).toContain("disabled");
  });

  it("renders an enabled submit button when Submit is allowed", () => {
    const html = renderToString(
      <SubmitAssignmentAction assignmentId={4} draftVersion={2} canSubmit submitAllowed />,
    );

    expect(html).toContain("<button");
    expect(html).toContain("Nộp bài");
    expect(html).not.toContain("disabled");
  });

  it("UC-B04 TC04 keeps a dropped network retryable and posts the flushed version once", async () => {
    const { confirmSubmit } = await import("../submitAssignment");
    const onBeforeSubmit = vi.fn(async () => 5);
    const onSubmitted = vi.fn();
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ submission: { id: 9 }, assignment: { status: "submitted" } }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetch);

    const failed = await confirmSubmit({
      assignmentId: 4,
      draftVersion: 2,
      onBeforeSubmit,
      onSubmitted,
    });

    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.message.length).toBeGreaterThan(0);
      expect(failed.retryable).toBe(true);
    }
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(onBeforeSubmit).toHaveBeenCalledOnce();

    const retried = await confirmSubmit({
      assignmentId: 4,
      draftVersion: 2,
      onBeforeSubmit,
      onSubmitted,
    });

    expect(retried.ok).toBe(true);
    expect(onSubmitted).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
    const flushedCalls = fetch.mock.calls.filter(([, init]) => {
      const body = typeof init?.body === "string" ? init.body : "";
      return body.includes('"expected_draft_version":5');
    });
    expect(flushedCalls).toHaveLength(2);
    expect(String(flushedCalls[1]?.[0])).toContain("/api/submissions");
    expect(flushedCalls[1]?.[1]).toEqual(expect.objectContaining({ method: "POST" }));
  });
});
