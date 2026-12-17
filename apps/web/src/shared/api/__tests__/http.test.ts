import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  apiJson,
  apiVoid,
  setAuthTokenProvider,
  setDevPersonaUid,
  setUnauthorizedHandler,
} from "../http";

describe("shared http client", () => {
  afterEach(() => {
    setAuthTokenProvider(null);
    setUnauthorizedHandler(null);
    setDevPersonaUid(null);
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
      message: "Không tìm thấy bản nháp.",
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ detail: { code: "WORKSPACE_NOT_FOUND", message: "Workspace not found." } }),
        { status: 404 },
      ),
    );
    await expect(apiJson("/api/workspaces/999")).rejects.toMatchObject({
      status: 404,
      code: "WORKSPACE_NOT_FOUND",
      message: "Không tìm thấy không gian làm việc.",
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

  it("attaches Firebase bearer token from provider and preserves caller Authorization header", async () => {
    setAuthTokenProvider(async () => "fb-jwt-123");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await apiJson("/api/auth/me");
    const firstHeaders = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
    expect(firstHeaders.get("Authorization")).toBe("Bearer fb-jwt-123");

    await apiJson("/api/auth/me", {
      headers: { Authorization: "Bearer custom-override" },
    });
    const secondHeaders = new Headers(fetchSpy.mock.calls[1]?.[1]?.headers);
    expect(secondHeaders.get("Authorization")).toBe("Bearer custom-override");
  });

  it("falls back to dev persona token when no token provider is registered", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, val: string) => storage.set(key, val),
        removeItem: (key: string) => storage.delete(key),
      },
    });
    setDevPersonaUid("dev-user-002");

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await apiJson("/api/workspaces");
    const headers = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer dev:dev-user-002");
    vi.unstubAllGlobals();
  });

  it("invokes unauthorized handler on 401 responses", async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ detail: "Invalid token" }), { status: 401 }),
    );

    await expect(apiJson("/api/auth/me")).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });
});
