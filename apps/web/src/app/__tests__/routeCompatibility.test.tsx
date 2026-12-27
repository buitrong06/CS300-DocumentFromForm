// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthContext, useAuth, type AuthContextValue } from "../../features/auth/useAuth";
import { AppRoutes } from "../routes";

function LocationProbe() {
  const { pathname, search, hash, state } = useLocation();
  return (
    <>
      <output aria-label="Đường dẫn hiện tại">{pathname + search + hash}</output>
      <output aria-label="Đường dẫn sau đăng nhập">{state?.from}</output>
    </>
  );
}

function FirebaseApp({ entry, status }: { entry: string; status: AuthContextValue["status"] }) {
  const auth = useAuth();
  return (
    <AuthContext.Provider value={{ ...auth, mode: "firebase", status }}>
      <MemoryRouter initialEntries={[entry]}>
        <AppRoutes />
        <LocationProbe />
      </MemoryRouter>
    </AuthContext.Provider>
  );
}

describe("Firebase route compatibility", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(/\/api\/(drafts|templates)(?:\/|$)/.test(url) ? [] : { items: [], next_cursor: null }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("waits for Firebase at the root and sends an authenticated user to Overview", async () => {
    const app = render(<FirebaseApp entry="/" status="loading" />);
    expect(screen.getByLabelText("Đường dẫn hiện tại").textContent).toBe("/");
    expect(screen.getByRole("status", { name: "Đang xác thực phiên đăng nhập…" })).toBeTruthy();
    app.rerender(<FirebaseApp entry="/" status="authenticated" />);
    await waitFor(() => expect(screen.getByLabelText("Đường dẫn hiện tại").textContent).toBe("/app/overview"));
  });

  it("sends an anonymous user at the root to login", async () => {
    render(<FirebaseApp entry="/" status="anonymous" />);
    await waitFor(() => expect(screen.getByLabelText("Đường dẫn hiện tại").textContent).toBe("/login"));
  });

  it("keeps the legacy bookmark's query and fragment in the protected return location", async () => {
    render(<FirebaseApp entry="/library?from=bookmark#them-tai-lieu-ca-nhan" status="anonymous" />);
    await waitFor(() => expect(screen.getByLabelText("Đường dẫn hiện tại").textContent).toBe("/login"));
    expect(screen.getByLabelText("Đường dẫn sau đăng nhập").textContent).toBe(
      "/app/forms?from=bookmark#them-tai-lieu-ca-nhan",
    );
  });
});
