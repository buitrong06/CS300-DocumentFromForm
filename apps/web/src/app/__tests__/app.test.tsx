import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { AppRoutes } from "../App";

describe("application shell", () => {
  it("renders the Figma sidebar before the PA04 authoring page loads", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app/forms/new"]}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(html).toContain("fapp-shell fapp-pa04");
    expect(html).toContain('href="/app/forms"');
    expect(html).not.toContain('href="/prototype"');
  });

  it("links the profile to the live Workspace list outside the PA04 layout", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/app/profile"]}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(html).toMatch(/href="\/app\/workspaces"[^>]*>Mở danh sách workspace<\/a>/);
    expect(html).not.toContain("fapp-pa04");
  });

  it("renders public /login and /signup routes", () => {
    const loginHtml = renderToString(
      <MemoryRouter initialEntries={["/login"]}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(loginHtml).toContain("Đăng nhập");
    expect(loginHtml).toContain('href="/signup"');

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
