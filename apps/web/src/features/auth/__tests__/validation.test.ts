import { describe, expect, it } from "vitest";

import { loginSchema, signUpSchema, zodFormResolver, type SignUpFormValues } from "../validation";

const valid: SignUpFormValues = {
  displayName: "Lê Văn C",
  email: "c@example.com",
  password: "secret",
  confirmPassword: "secret",
};
const accepts = (overrides: Partial<SignUpFormValues>) =>
  signUpSchema.safeParse({ ...valid, ...overrides }).success;

describe("sign-up and login rules", () => {
  it.each([
    [5, false],
    [6, true],
  ])("password of %i characters: accepted = %s", (length, accepted) => {
    const password = "a".repeat(length);
    expect(accepts({ password, confirmPassword: password })).toBe(accepted);
    expect(loginSchema.safeParse({ email: valid.email, password }).success).toBe(accepted);
  });

  it.each([
    [1, false],
    [2, true],
    [100, true],
    [101, false],
  ])("display name of %i characters: accepted = %s", (length, accepted) => {
    expect(accepts({ displayName: "a".repeat(length) })).toBe(accepted);
  });

  it("does not count surrounding spaces in the display name", () => {
    expect(accepts({ displayName: " a " })).toBe(false);
  });

  it("trims the email and rejects a malformed one", () => {
    const parsed = loginSchema.parse({ email: "  a@example.com ", password: "secret" });
    expect(parsed.email).toBe("a@example.com");
    expect(loginSchema.safeParse({ email: "a@", password: "secret" }).success).toBe(false);
  });

  it("reports a password mismatch on the confirmation input", () => {
    const parsed = signUpSchema.safeParse({ ...valid, confirmPassword: "khac" });
    expect(parsed.error?.issues).toEqual([
      expect.objectContaining({
        path: ["confirmPassword"],
        message: "Mật khẩu xác nhận không khớp.",
      }),
    ]);
  });
});

describe("zodFormResolver", () => {
  const resolve = (email: string) =>
    zodFormResolver(loginSchema)({ email, password: "secret" }, undefined, {
      fields: {},
      shouldUseNativeValidation: false,
    });

  it("shows only the first problem of each input", async () => {
    // An empty email breaks both "required" and "format".
    expect(await resolve("")).toEqual({
      values: {},
      errors: { email: expect.objectContaining({ message: "Vui lòng nhập email." }) },
    });
  });

  it("returns the cleaned values when everything is valid", async () => {
    expect(await resolve(" a@example.com ")).toEqual({
      values: { email: "a@example.com", password: "secret" },
      errors: {},
    });
  });
});
