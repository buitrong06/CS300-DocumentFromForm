import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { AppRoutes } from "../routes";

describe("application shell", () => {
  it("renders the shared sidebar for the form pages too", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app/forms/new"]}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(html).toContain("app-shell");
    expect(html).not.toContain("is-editor-route");
    expect(html).not.toContain("app-pa04");
    expect(html).toContain('href="/app/forms"');
    expect(html).not.toContain('href="/prototype"');

    const editHtml = renderToString(
      <MemoryRouter initialEntries={["/app/forms/42"]}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(editHtml).toContain("is-editor-route");
  });

  it("does not flash LP initials before the signed-in user resolves", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app/overview"]}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(html).toContain("app-avatar");
    expect(html).not.toContain(">LP<");
  });

  it("links the profile to the live Workspace list", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app/profile"]}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(html).toMatch(/href="\/app\/workspaces"[^>]*>Mở danh sách workspace<\/a>/);
  });

  it("renders public /login and /signup routes", () => {
    const loginHtml = renderToString(
      <MemoryRouter initialEntries={["/login"]}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(loginHtml).toContain("Đăng nhập");
    expect(loginHtml).toContain('href="/signup"');
    expect(loginHtml).toContain("auth-brand-bar");
    expect(loginHtml).toContain("auth-card");
    expect(loginHtml).toContain("auth-enter");
    expect(loginHtml).toContain("auth-form-crossfade");
    expect(loginHtml).toContain("DocFill");
    expect(loginHtml).toContain("Document: Fill and Deliver");
    expect(loginHtml).not.toContain("#4f38c7");
    expect(loginHtml).not.toContain("EXTRACT FIELD");

    const signUpHtml = renderToString(
      <MemoryRouter initialEntries={["/signup"]}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(signUpHtml).toContain("Tạo tài khoản");
    expect(signUpHtml).toContain('href="/login"');

    const forgotHtml = renderToString(
      <MemoryRouter initialEntries={["/forgot-password"]}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(forgotHtml).toContain("Quên mật khẩu");
  });
});
