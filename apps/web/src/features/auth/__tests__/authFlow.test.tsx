// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Auth, User as FirebaseUser } from "firebase/auth";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const firebaseMocks = vi.hoisted(() => ({
  onAuthStateChanged: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  signInWithPopup: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  setCustomParameters: vi.fn(),
  updateProfile: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("firebase/auth", () => {
  class MockGoogleAuthProvider {
    setCustomParameters = firebaseMocks.setCustomParameters;
  }
  return {
    GoogleAuthProvider: MockGoogleAuthProvider,
    getAuth: vi.fn(),
    onAuthStateChanged: firebaseMocks.onAuthStateChanged,
    signInWithEmailAndPassword: firebaseMocks.signInWithEmailAndPassword,
    createUserWithEmailAndPassword: firebaseMocks.createUserWithEmailAndPassword,
    signInWithPopup: firebaseMocks.signInWithPopup,
    sendPasswordResetEmail: firebaseMocks.sendPasswordResetEmail,
    updateProfile: firebaseMocks.updateProfile,
    signOut: firebaseMocks.signOut,
  };
});

import { AuthProvider } from "../AuthProvider";
import { ForgotPasswordPage } from "../ForgotPasswordPage";
import { LoginPage } from "../LoginPage";
import { RequireAuth } from "../RequireAuth";
import { SignUpPage } from "../SignUpPage";
import { useAuth } from "../useAuth";

function createFakeAuth(currentUser: Partial<FirebaseUser> | null = null): Auth {
  return {
    currentUser: currentUser as FirebaseUser | null,
  } as Auth;
}

function ProtectedProbe() {
  const { user, signOut } = useAuth();
  return (
    <div>
      <span>Protected content: {user?.display_name ?? "none"}</span>
      <button type="button" onClick={() => void signOut()}>
        Sign out now
      </button>
    </div>
  );
}

describe("AuthProvider, RequireAuth, LoginPage & SignUpPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    firebaseMocks.signOut.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("redirects anonymous users to /login in firebase mode and shows loading before auth resolves", async () => {
    let authListener: ((user: FirebaseUser | null) => void) | null = null;
    firebaseMocks.onAuthStateChanged.mockImplementation((_auth, cb: (u: FirebaseUser | null) => void) => {
      authListener = cb;
      return () => {};
    });

    const fakeAuth = createFakeAuth(null);

    render(
      <AuthProvider modeOverride="firebase" firebaseAuthOverride={fakeAuth}>
        <MemoryRouter initialEntries={["/app/workspaces"]}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              path="/app/*"
              element={
                <RequireAuth>
                  <ProtectedProbe />
                </RequireAuth>
              }
            />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    expect(screen.getByRole("status").getAttribute("aria-label")).toContain("Đang xác thực");

    authListener!(null);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Đăng nhập" })).toBeDefined();
    });
    expect(screen.getAllByText("DocFill").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Document: Fill and Deliver").length).toBeGreaterThan(0);
    expect(document.querySelector(".auth-brand-bar")).not.toBeNull();
    expect(document.querySelector(".auth-card")).not.toBeNull();
  });

  it("syncs Firebase user once via POST /api/auth/sync and signs out cleanly", async () => {
    const fakeFbUser = {
      uid: "fb-1",
      displayName: "Tran Thi B",
      getIdToken: vi.fn().mockResolvedValue("id-token-xyz"),
    } as unknown as FirebaseUser;
    const fakeAuth = createFakeAuth(fakeFbUser);

    firebaseMocks.onAuthStateChanged.mockImplementation((_auth, cb: (u: FirebaseUser | null) => void) => {
      cb(fakeFbUser);
      return () => {};
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 42,
          firebase_uid: "fb-1",
          email: "b@example.com",
          display_name: "Tran Thi B",
          auth_mode: "firebase",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(
      <AuthProvider modeOverride="firebase" firebaseAuthOverride={fakeAuth}>
        <MemoryRouter initialEntries={["/app/overview"]}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              path="/app/*"
              element={
                <RequireAuth>
                  <ProtectedProbe />
                </RequireAuth>
              }
            />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Protected content: Tran Thi B")).toBeDefined();
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("/api/auth/sync");
    const sentHeaders = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
    expect(sentHeaders.get("Authorization")).toBe("Bearer id-token-xyz");

    fireEvent.click(screen.getByRole("button", { name: "Sign out now" }));
    await waitFor(() => {
      expect(firebaseMocks.signOut).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("heading", { name: "Đăng nhập" })).toBeDefined();
    });
  });

  it("validates LoginPage inputs, submits credentials, and renders mapped error on failure", async () => {
    firebaseMocks.onAuthStateChanged.mockImplementation((_auth, cb: (u: FirebaseUser | null) => void) => {
      cb(null);
      return () => {};
    });
    firebaseMocks.signInWithEmailAndPassword.mockRejectedValueOnce({
      code: "auth/invalid-credential",
    });

    const fakeAuth = createFakeAuth(null);

    render(
      <AuthProvider modeOverride="firebase" firebaseAuthOverride={fakeAuth}>
        <MemoryRouter initialEntries={["/login"]}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/app/overview" element={<ProtectedProbe />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
    await waitFor(() => {
      expect(screen.getByText("Vui lòng nhập email.")).toBeDefined();
    });
    expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText("Mật khẩu").getAttribute("aria-invalid")).toBe("true");
    expect(firebaseMocks.signInWithEmailAndPassword).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alice@example.com" } });
    fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "wrongpass" } });
    fireEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toBe("Email hoặc mật khẩu không đúng.");
    });
  });

  it("ends the Firebase session when the server refuses the account", async () => {
    firebaseMocks.onAuthStateChanged.mockImplementation((_auth, cb: (u: FirebaseUser | null) => void) => {
      cb(null);
      return () => {};
    });
    firebaseMocks.signInWithEmailAndPassword.mockResolvedValue({ user: {} });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ detail: "An active account is required" }), { status: 403 }),
    );
    const fakeAuth = createFakeAuth(null);
    render(
      <AuthProvider modeOverride="firebase" firebaseAuthOverride={fakeAuth}>
        <MemoryRouter initialEntries={["/login"]}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/app/overview" element={<ProtectedProbe />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "alice@example.com" } });
    fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "secret123" } });

    fireEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("bị khóa");
    });
    expect(firebaseMocks.signOut).toHaveBeenCalledExactlyOnceWith(fakeAuth);
    expect(screen.queryByText(/Protected content/)).toBeNull();
  });

  it("validates SignUpPage password confirmation and provisions account on valid submit", async () => {
    firebaseMocks.onAuthStateChanged.mockImplementation((_auth, cb: (u: FirebaseUser | null) => void) => {
      cb(null);
      return () => {};
    });

    const createdUser = {
      uid: "fb-signup-1",
      getIdToken: vi.fn().mockResolvedValue("fresh-signup-token"),
    } as unknown as FirebaseUser;
    const fakeAuth = createFakeAuth(null);

    firebaseMocks.createUserWithEmailAndPassword.mockImplementation(async () => {
      (fakeAuth as { currentUser: FirebaseUser | null }).currentUser = createdUser;
      return { user: createdUser };
    });
    firebaseMocks.updateProfile.mockResolvedValue(undefined);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 99,
          firebase_uid: "fb-signup-1",
          email: "newbie@example.com",
          display_name: "Le Van C",
          auth_mode: "firebase",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(
      <AuthProvider modeOverride="firebase" firebaseAuthOverride={fakeAuth}>
        <MemoryRouter initialEntries={["/signup"]}>
          <Routes>
            <Route path="/signup" element={<SignUpPage />} />
            <Route path="/app/overview" element={<ProtectedProbe />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    fireEvent.change(screen.getByLabelText("Tên hiển thị"), { target: { value: "Le Van C" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "newbie@example.com" } });
    fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "secret123" } });
    fireEvent.change(screen.getByLabelText("Xác nhận mật khẩu"), { target: { value: "mismatch" } });
    fireEvent.click(screen.getByRole("button", { name: "Đăng ký" }));

    await waitFor(() => {
      expect(screen.getByText("Mật khẩu xác nhận không khớp.")).toBeDefined();
    });

    fireEvent.change(screen.getByLabelText("Xác nhận mật khẩu"), { target: { value: "secret123" } });
    fireEvent.click(screen.getByRole("button", { name: "Đăng ký" }));

    await waitFor(() => {
      expect(screen.getByText("Protected content: Le Van C")).toBeDefined();
    });
    expect(firebaseMocks.updateProfile).toHaveBeenCalledWith(createdUser, {
      displayName: "Le Van C",
    });
  });

  it("handles Google popup close and completes Google Sign-In with backend sync", async () => {
    firebaseMocks.onAuthStateChanged.mockImplementation((_auth, cb: (u: FirebaseUser | null) => void) => {
      cb(null);
      return () => {};
    });

    const googleUser = {
      uid: "fb-google-1",
      displayName: "Pham Minh D",
      getIdToken: vi.fn().mockResolvedValue("google-id-token"),
    } as unknown as FirebaseUser;
    const fakeAuth = createFakeAuth(null);

    firebaseMocks.signInWithPopup
      .mockRejectedValueOnce({ code: "auth/popup-closed-by-user" })
      .mockImplementationOnce(async () => {
        (fakeAuth as { currentUser: FirebaseUser | null }).currentUser = googleUser;
        return { user: googleUser };
      });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 108,
          firebase_uid: "fb-google-1",
          email: "d@gmail.com",
          display_name: "Pham Minh D",
          auth_mode: "firebase",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(
      <AuthProvider modeOverride="firebase" firebaseAuthOverride={fakeAuth}>
        <MemoryRouter initialEntries={["/login"]}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/app/overview" element={<ProtectedProbe />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Tiếp tục với Google" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("đóng cửa sổ đăng nhập Google");
    });

    fireEvent.click(screen.getByRole("button", { name: "Tiếp tục với Google" }));
    await waitFor(() => {
      expect(screen.getByText("Protected content: Pham Minh D")).toBeDefined();
    });
    expect(firebaseMocks.setCustomParameters).toHaveBeenCalledWith({ prompt: "select_account" });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("/api/auth/sync");
  });

  it("validates ForgotPasswordPage email and dispatches sendPasswordResetEmail", async () => {
    firebaseMocks.onAuthStateChanged.mockImplementation((_auth, cb: (u: FirebaseUser | null) => void) => {
      cb(null);
      return () => {};
    });
    firebaseMocks.sendPasswordResetEmail.mockResolvedValue(undefined);
    const fakeAuth = createFakeAuth(null);

    render(
      <AuthProvider modeOverride="firebase" firebaseAuthOverride={fakeAuth}>
        <MemoryRouter initialEntries={["/forgot-password"]}>
          <Routes>
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Gửi liên kết đặt lại mật khẩu" }));
    await waitFor(() => {
      expect(screen.getByText("Vui lòng nhập email.")).toBeDefined();
    });
    expect(firebaseMocks.sendPasswordResetEmail).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "  recover@example.com  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Gửi liên kết đặt lại mật khẩu" }));

    await waitFor(() => {
      expect(firebaseMocks.sendPasswordResetEmail).toHaveBeenCalledWith(
        fakeAuth,
        "recover@example.com",
      );
      expect(screen.getByRole("status").textContent).toContain("recover@example.com");
    });
  });
});
