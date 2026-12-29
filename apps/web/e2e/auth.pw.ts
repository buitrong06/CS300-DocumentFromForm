import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(__dirname, "../../api");
const pythonExe =
  process.platform === "win32"
    ? path.join(apiDir, ".venv", "Scripts", "python.exe")
    : path.join(apiDir, ".venv", "bin", "python");

const EMULATOR_HOST = "http://127.0.0.1:9099";
const PROJECT_ID = "demo-docfill-e2e";

function dbCtl(args: string[]): string {
  return execFileSync(pythonExe, ["tests/e2e_db_ctl.py", ...args], {
    cwd: apiDir,
    encoding: "utf-8",
  }).trim();
}

test.describe("Firebase Auth End-to-End (Playwright + Auth Emulator + PostgreSQL)", () => {
  test.beforeAll(async ({ request }) => {
    dbCtl(["init"]);
    await request.delete(`${EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`);
  });

  test.afterAll(() => {
    dbCtl(["drop"]);
  });

  test("1-3. Sign-up preserves Vietnamese display_name, survives F5 reload, and honors deep-link redirect after sign-out", async ({
    page,
  }) => {
    test.slow(); // many full page loads, slower still while recording coverage
    // 1. Unauthenticated root redirects to /login, then Sign-up creates Firebase + PostgreSQL user
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);

    await page.getByRole("link", { name: "Đăng ký ngay" }).click();
    await expect(page).toHaveURL(/\/signup$/);

    await page.getByLabel("Tên hiển thị").fill("Nguyễn Văn Kiểm Thử");
    await page.getByLabel("Email").fill("e2e.user1@example.com");
    await page.getByLabel("Mật khẩu", { exact: true }).fill("Password123!");
    await page.getByLabel("Xác nhận mật khẩu").fill("Password123!");
    await page.getByRole("button", { name: "Đăng ký" }).click();

    await expect(page).toHaveURL(/\/app\/overview$/);

    await page.goto("/app/profile");
    await expect(page.locator("main .app-card").getByText("Nguyễn Văn Kiểm Thử")).toBeVisible();
    await expect(page.locator("main .app-card").getByText("e2e.user1@example.com")).toBeVisible();

    const dbUser = JSON.parse(dbCtl(["get-user", "e2e.user1@example.com"])) as {
      id: number;
      firebase_uid: string;
      email: string;
      display_name: string;
      is_active: boolean;
    };
    expect(dbUser).not.toBeNull();
    expect(dbUser.display_name).toBe("Nguyễn Văn Kiểm Thử");
    expect(dbUser.is_active).toBe(true);

    // 2. F5 persistence on /app/forms/new stays on /app/forms/new without bouncing to /login
    await page.goto("/app/forms/new");
    await expect(page.locator(".app-shell")).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/\/app\/forms\/new$/);
    await expect(page.locator(".app-shell")).toBeVisible();

    // 3. Sign-out -> Deep-link to /app/workspaces -> Login returns straight to /app/workspaces
    await page.goto("/app/profile");
    await page.getByRole("button", { name: "Đăng xuất" }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.goto("/app/workspaces");
    await expect(page).toHaveURL(/\/login$/);

    await page.getByLabel("Email").fill("e2e.user1@example.com");
    await page.getByLabel("Mật khẩu").fill("Password123!");
    await page.getByRole("button", { name: "Đăng nhập" }).click();

    await expect(page).toHaveURL(/\/app\/workspaces$/);
  });

  test("4. Google OAuth Popup handles user close gracefully and signs in via Emulator IdP widget", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto("/login");

      // 4a. User opens popup, waits for Emulator handler, then closes popup -> error shown, button stays usable
      const [closedPopup] = await Promise.all([
        page.waitForEvent("popup"),
        page.getByRole("button", { name: /Tiếp tục với Google/ }).click(),
      ]);
      await closedPopup.waitForURL(/emulator\/auth\/handler/);
      await closedPopup.close();

      await expect(page.getByRole("alert")).toContainText("đóng cửa sổ đăng nhập Google", {
        timeout: 15_000,
      });
      await expect(page.getByRole("button", { name: "Tiếp tục với Google" })).toBeEnabled();

      // 4b. User opens Google popup and creates/selects a Google account in Auth Emulator
      const [popup] = await Promise.all([
        page.waitForEvent("popup"),
        page.getByRole("button", { name: "Tiếp tục với Google" }).click(),
      ]);
      await popup.waitForURL(/emulator\/auth\/handler/);

      await popup.getByRole("button", { name: /Add new account/i }).click();
      await popup.getByRole("button", { name: /Auto-generate user information/i }).click();
      await popup.getByRole("button", { name: /Sign in with Google\.com/i }).click();

      await expect(page).toHaveURL(/\/app\/overview$/);
      await page.goto("/app/profile");
      await expect(page.getByText("Tài khoản Firebase đã xác thực")).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("5. Email conflict (409 AUTH_EMAIL_CONFLICT) shows error and rolls back Firebase session", async ({
    browser,
  }) => {
    dbCtl(["seed-conflict", "conflict.e2e@example.com"]);

    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto("/signup");
      await page.getByLabel("Tên hiển thị").fill("Người Trùng Email");
      await page.getByLabel("Email").fill("conflict.e2e@example.com");
      await page.getByLabel("Mật khẩu", { exact: true }).fill("Password123!");
      await page.getByLabel("Xác nhận mật khẩu").fill("Password123!");
      await page.getByRole("button", { name: "Đăng ký" }).click();

      await expect(page.getByRole("alert")).toContainText(
        "Email này đã gắn với một tài khoản khác trong hệ thống.",
      );

      // Verify Firebase session was rolled back so navigating to /app/overview still requires login
      await page.goto("/app/overview");
      await expect(page).toHaveURL(/\/login$/);
    } finally {
      await context.close();
    }
  });

  test("6. Deactivated account kill-switch (is_active = false -> 403) blocks active session on reload", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto("/signup");
      await page.getByLabel("Tên hiển thị").fill("Tài Khoản Sắp Khóa");
      await page.getByLabel("Email").fill("killswitch.e2e@example.com");
      await page.getByLabel("Mật khẩu", { exact: true }).fill("Password123!");
      await page.getByLabel("Xác nhận mật khẩu").fill("Password123!");
      await page.getByRole("button", { name: "Đăng ký" }).click();
      await expect(page).toHaveURL(/\/app\/overview$/);

      // Admin deactivates account in PostgreSQL
      dbCtl(["deactivate", "killswitch.e2e@example.com"]);

      // Next reload / sync hits 403 and signs user out back to /login
      await page.reload();
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole("alert")).toContainText("bị khóa");
    } finally {
      await context.close();
    }
  });

  test("7. Forgot password generates Emulator OOB reset code and allows login with new password", async ({
    browser,
    request,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      // Create account first
      await page.goto("/signup");
      await page.getByLabel("Tên hiển thị").fill("Người Quên Mật Khẩu");
      await page.getByLabel("Email").fill("reset.e2e@example.com");
      await page.getByLabel("Mật khẩu", { exact: true }).fill("OldPass123!");
      await page.getByLabel("Xác nhận mật khẩu").fill("OldPass123!");
      await page.getByRole("button", { name: "Đăng ký" }).click();
      await expect(page).toHaveURL(/\/app\/overview$/);

      await page.goto("/app/profile");
      await page.getByRole("button", { name: "Đăng xuất" }).click();
      await expect(page).toHaveURL(/\/login$/);

      // Request password reset from /login -> /forgot-password
      await page.getByRole("link", { name: "Quên mật khẩu?" }).click();
      await expect(page).toHaveURL(/\/forgot-password$/);

      await page.getByLabel("Email").fill("reset.e2e@example.com");
      await page.getByRole("button", { name: "Gửi liên kết đặt lại mật khẩu" }).click();
      await expect(page.getByRole("status")).toContainText("reset.e2e@example.com");

      // Fetch OOB reset code from Firebase Auth Emulator REST API and apply new password
      const oobRes = await request.get(
        `${EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/oobCodes`,
      );
      expect(oobRes.ok()).toBe(true);
      const oobJson = (await oobRes.json()) as {
        oobCodes?: Array<{ email: string; requestType: string; oobCode: string }>;
      };
      const resetEntry = oobJson.oobCodes?.find(
        (item) => item.email === "reset.e2e@example.com" && item.requestType === "PASSWORD_RESET",
      );
      expect(resetEntry).toBeDefined();

      const applyRes = await request.post(
        `${EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:resetPassword?key=demo-api-key`,
        {
          data: {
            oobCode: resetEntry!.oobCode,
            newPassword: "NewPass456!",
          },
        },
      );
      expect(applyRes.ok()).toBe(true);

      // Verify old password fails and new password succeeds
      await page.getByRole("link", { name: "Quay lại đăng nhập" }).click();
      await expect(page).toHaveURL(/\/login$/);

      await page.getByLabel("Email").fill("reset.e2e@example.com");
      await page.getByLabel("Mật khẩu").fill("OldPass123!");
      await page.getByRole("button", { name: "Đăng nhập" }).click();
      await expect(page.getByRole("alert")).toContainText("Email hoặc mật khẩu không đúng.");

      await page.getByLabel("Mật khẩu").fill("NewPass456!");
      await page.getByRole("button", { name: "Đăng nhập" }).click();
      await expect(page).toHaveURL(/\/app\/overview$/);
    } finally {
      await context.close();
    }
  });
});
