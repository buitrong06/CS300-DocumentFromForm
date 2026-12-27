import { describe, expect, it } from "vitest";

import { ApiError } from "../../../shared/api/http";
import { mapAuthError } from "../errors";

describe("mapAuthError", () => {
  it.each([
    [new ApiError("Conflict", 409), "Email này đã gắn với một tài khoản khác trong hệ thống."],
    [
      new ApiError("Conflict", 400, { code: "AUTH_EMAIL_CONFLICT" }),
      "Email này đã gắn với một tài khoản khác trong hệ thống.",
    ],
    [new ApiError("Forbidden", 403), "Tài khoản của bạn hiện không hoạt động hoặc đã bị khóa."],
    [new ApiError("Unavailable", 503), "Máy chủ chưa cấu hình xác thực Firebase sẵn sàng."],
    [new ApiError("Phiên đã hết hạn.", 401), "Phiên đã hết hạn."],
    [new ApiError("", 500), "Không thể đồng bộ tài khoản với máy chủ."],
  ])("maps a server error (%#)", (error, expected) => {
    expect(mapAuthError(error)).toBe(expected);
  });

  it("falls back to the error's own message, then to a generic sentence", () => {
    expect(mapAuthError(Object.assign(new Error("Lỗi lạ"), { code: "auth/brand-new" }))).toBe("Lỗi lạ");
    const generic = "Đăng nhập không thành công. Vui lòng thử lại.";
    expect(mapAuthError({ code: "auth/brand-new" })).toBe(generic);
    expect(mapAuthError(new Error("  "))).toBe(generic);
    expect(mapAuthError(null)).toBe(generic);
    expect(mapAuthError("boom")).toBe(generic);
  });
});
