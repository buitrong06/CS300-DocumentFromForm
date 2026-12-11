import { describe, expect, it } from "vitest";

import { ApiError } from "../../../shared/api/http";
import { mapAuthError } from "../errors";
import { readFirebaseWebConfig, resolveAuthMode } from "../firebaseClient";

describe("firebaseClient configuration & error mapping", () => {
  it("resolves VITE_AUTH_MODE explicitly and rejects unknown values", () => {
    expect(resolveAuthMode({})).toBe("dev");
    expect(resolveAuthMode({ VITE_AUTH_MODE: "dev" })).toBe("dev");
    expect(resolveAuthMode({ VITE_AUTH_MODE: "FIREBASE" })).toBe("firebase");
    expect(() => resolveAuthMode({ VITE_AUTH_MODE: "magic" })).toThrow(/Invalid VITE_AUTH_MODE/);
  });

  it("fails fast when required VITE_FIREBASE_* keys are missing", () => {
    expect(() =>
      readFirebaseWebConfig({
        VITE_FIREBASE_API_KEY: "key-1",
      }),
    ).toThrow(/VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID/);

    expect(
      readFirebaseWebConfig({
        VITE_FIREBASE_API_KEY: "key-1",
        VITE_FIREBASE_AUTH_DOMAIN: "proj.firebaseapp.com",
        VITE_FIREBASE_PROJECT_ID: "proj",
        VITE_FIREBASE_APP_ID: "1:123:web:abc",
      }),
    ).toEqual({
      apiKey: "key-1",
      authDomain: "proj.firebaseapp.com",
      projectId: "proj",
      appId: "1:123:web:abc",
    });
  });

  it("maps Firebase and backend auth errors to Vietnamese messages", () => {
    expect(mapAuthError({ code: "auth/invalid-credential" })).toBe("Email hoặc mật khẩu không đúng.");
    expect(mapAuthError({ code: "auth/email-already-in-use" })).toBe("Email này đã được đăng ký.");
    expect(mapAuthError({ code: "auth/weak-password" })).toContain("6 ký tự");

    const conflictErr = new ApiError("Conflict", 409, {
      code: "AUTH_EMAIL_CONFLICT",
      message: "Email conflict",
    });
    expect(mapAuthError(conflictErr)).toBe(
      "Email này đã gắn với một tài khoản khác trong hệ thống.",
    );

    const inactiveErr = new ApiError("Forbidden", 403, "An active account is required");
    expect(mapAuthError(inactiveErr)).toContain("bị khóa");

    expect(mapAuthError({ code: "auth/popup-closed-by-user" })).toContain("đóng cửa sổ");
    expect(mapAuthError({ code: "auth/popup-blocked" })).toContain("chặn cửa sổ");
    expect(mapAuthError({ code: "auth/account-exists-with-different-credential" })).toContain(
      "phương thức đăng nhập khác",
    );
  });
});
