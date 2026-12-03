import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiJson, apiVoid } from "../http";

describe("shared http client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("extracts structured Group B error detail (code, message, field_errors, validation)", async () => {
    const payload = {
      detail: {
        code: "SUBMISSION_BLOCKED",
        message: "Còn trường bắt buộc chưa điền.",
        field_errors: [{ field: "kinh_phi", code: "required", message: "Bắt buộc" }],
        validation: {
          draft_id: 1,
          draft_version: 2,
          checked_field_keys: ["kinh_phi"],
          findings: [
            {
              field_key: "kinh_phi",
              kind: "required",
              status: "failed",
              code: "required.kinh_phi",
              message: "Kinh phí là bắt buộc.",
              criterion: null,
              evidence_quote: null,
            },
          ],
          gate: {
            final_export_allowed: false,
            submit_allowed: false,
            blocking_codes: ["required.kinh_phi"],
            warning_codes: [],
          },
        },
      },
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      }),
    );

    let caught: unknown;
    try {
      await apiJson("/api/submissions", { method: "POST" });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiErr = caught as ApiError;
    expect(apiErr.status).toBe(422);
    expect(apiErr.code).toBe("SUBMISSION_BLOCKED");
    expect(apiErr.message).toBe("Còn trường bắt buộc chưa điền.");
    expect(apiErr.fieldErrors).toEqual([{ field: "kinh_phi", code: "required", message: "Bắt buộc" }]);
    expect(apiErr.validation?.gate.submit_allowed).toBe(false);
  });

  it("handles 204 No Content in apiVoid without JSON parsing errors", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));

    await expect(apiVoid("/api/workspaces/1/members/2", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("preserves legacy string and PA04 validation findings error handling", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Draft not found" }), { status: 404 }),
    );
    await expect(apiJson("/api/drafts/999")).rejects.toMatchObject({
      status: 404,
      message: "Draft not found",
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          detail: {
            findings: [{ status: "failed", message: "Thiếu trường tiêu đề." }],
          },
        }),
        { status: 422 },
      ),
    );
    await expect(apiJson("/api/drafts/1/exports", { method: "POST" })).rejects.toMatchObject({
      status: 422,
      message: "Thiếu trường tiêu đề.",
    });
  });
});
