import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(__dirname, "../../api");
const pythonExe =
  process.platform === "win32"
    ? path.join(apiDir, ".venv", "Scripts", "python.exe")
    : path.join(apiDir, ".venv", "bin", "python");

const EMULATOR = "http://127.0.0.1:9099";
const PROJECT_ID = "demo-docfill-e2e";
const PASSWORD = "Password123!";

function dbCtl(args: string[]): string {
  return execFileSync(pythonExe, ["tests/e2e_db_ctl.py", ...args], {
    cwd: apiDir,
    encoding: "utf-8",
  }).trim();
}

/** Creates a Firebase account directly in the emulator and returns its local id. */
async function account(request: APIRequestContext, email: string): Promise<string> {
  const response = await request.post(
    `${EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key`,
    { data: { email, password: PASSWORD, displayName: "Người Thử Đăng Nhập" } },
  );
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { localId: string }).localId;
}

async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Mật khẩu").fill(password);
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
}

async function register(page: Page, name: string, email: string, password: string, confirm: string) {
  await page.getByLabel("Tên hiển thị").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(password);
  await page.getByLabel("Xác nhận mật khẩu").fill(confirm);
  await page.getByRole("button", { name: "Đăng ký" }).click();
}

test.describe("Sign-in, sign-up, password reset and session handling", () => {
  test.beforeAll(async ({ request }) => {
    dbCtl(["init"]);
    await request.delete(`${EMULATOR}/emulator/v1/projects/${PROJECT_ID}/accounts`);
  });

  test.afterAll(() => {
    dbCtl(["drop"]);
  });

  test("login form rejects empty, malformed and too short input before calling Firebase", async ({
    page,
  }) => {
    const calls: string[] = [];
    page.on("request", (r) => r.url().includes("accounts:") && calls.push(r.url()));
    await page.goto("/login");
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await expect(page.getByText("Vui lòng nhập email.")).toBeVisible();
    await expect(page.getByText("Mật khẩu cần tối thiểu 6 ký tự.")).toBeVisible();

    await logIn(page, "khong-phai-email", "12345");
    await expect(page.getByText("Địa chỉ email không hợp lệ.")).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
    await expect(page).toHaveURL(/\/login$/);
    expect(calls).toEqual([]);
  });

  test("sign-up form rejects a short name, a bad email, a short password and a mismatch", async ({
    page,
  }) => {
    await page.goto("/signup");
    await page.getByRole("button", { name: "Đăng ký" }).click();
    await expect(page.getByText("Tên hiển thị cần tối thiểu 2 ký tự.")).toBeVisible();
    await expect(page.getByText("Vui lòng xác nhận mật khẩu.")).toBeVisible();

    await register(page, "A", "sai", "123", "123");
    await expect(page.getByText("Địa chỉ email không hợp lệ.")).toBeVisible();
    await expect(page.getByText("Mật khẩu cần tối thiểu 6 ký tự.")).toBeVisible();

    await register(page, "An Bình", "mismatch@example.com", PASSWORD, "Password999!");
    await expect(page.getByText("Mật khẩu xác nhận không khớp.")).toBeVisible();

    await register(page, "x".repeat(101), "long@example.com", PASSWORD, PASSWORD);
    await expect(page.getByText("Tên hiển thị tối đa 100 ký tự.")).toBeVisible();
    await expect(page).toHaveURL(/\/signup$/);
  });

  test("a wrong password and an unknown email are refused with a message", async ({
    page,
    request,
  }) => {
    await account(request, "wrong.pw@example.com");
    await page.goto("/login");
    await logIn(page, "wrong.pw@example.com", "Sai-mat-khau-1");
    await expect(page.getByRole("alert")).toHaveText(/Email hoặc mật khẩu không đúng\./);
    await logIn(page, "khong.co@example.com");
    await expect(page.getByRole("alert")).toHaveText(
      /Không tìm thấy tài khoản với email này\.|Email hoặc mật khẩu không đúng\./,
    );
    await expect(page).toHaveURL(/\/login$/);
  });

  test("registering an email that already exists is refused", async ({ page, request }) => {
    await account(request, "taken@example.com");
    await page.goto("/signup");
    await register(page, "Người Đến Sau", "taken@example.com", PASSWORD, PASSWORD);
    await expect(page.getByRole("alert")).toContainText("Email này đã được đăng ký.");
    await expect(page).toHaveURL(/\/signup$/);
  });

  test("an account disabled in Firebase cannot sign in", async ({ page, request }) => {
    const localId = await account(request, "disabled@example.com");
    const disabled = await request.post(
      `${EMULATOR}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`,
      { headers: { Authorization: "Bearer owner" }, data: { localId, disableUser: true } },
    );
    expect(disabled.ok()).toBe(true);
    await page.goto("/login");
    await logIn(page, "disabled@example.com");
    await expect(page.getByRole("alert")).toContainText("Tài khoản này đã bị vô hiệu hóa.");
  });

  test("an unreachable authentication server is reported on login and password reset", async ({
    page,
  }) => {
    await page.route("**/identitytoolkit.googleapis.com/**", (route) => route.abort());
    await page.goto("/login");
    await logIn(page, "offline@example.com");
    await expect(page.getByRole("alert")).toContainText("Không thể kết nối mạng");

    await page.getByRole("link", { name: "Quên mật khẩu?" }).click();
    await page.getByLabel("Email").fill("offline@example.com");
    await page.getByRole("button", { name: "Gửi liên kết đặt lại mật khẩu" }).click();
    await expect(page.getByRole("alert")).toContainText("Không thể kết nối mạng");
    await expect(page.getByRole("status")).toHaveCount(0);
  });

  test("password reset validates the email field", async ({ page }) => {
    await page.goto("/forgot-password");
    await page.getByRole("button", { name: "Gửi liên kết đặt lại mật khẩu" }).click();
    await expect(page.getByText("Vui lòng nhập email.")).toBeVisible();
    await page.getByLabel("Email").fill("abc");
    await page.getByRole("button", { name: "Gửi liên kết đặt lại mật khẩu" }).click();
    await expect(page.getByText("Địa chỉ email không hợp lệ.")).toBeVisible();
    await page.getByRole("link", { name: "Quay lại đăng nhập" }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test("a deep link keeps its query after login, and signed-in users skip the auth pages", async ({
    page,
    request,
  }) => {
    await account(request, "deeplink@example.com");
    await page.goto("/app/tasks?tab=assigned");
    await expect(page).toHaveURL(/\/login$/);
    await logIn(page, "deeplink@example.com");
    await expect(page).toHaveURL(/\/app\/tasks\?tab=assigned$/);

    await page.goto("/login");
    await expect(page).toHaveURL(/\/app\/overview$/);
    await page.goto("/signup");
    await expect(page).toHaveURL(/\/app\/overview$/);
    await page.goto("/");
    await expect(page).toHaveURL(/\/app\/overview$/);
  });

  test("logging out from the header popover ends the session for good", async ({
    page,
    request,
  }) => {
    await account(request, "logout@example.com");
    await page.goto("/login");
    await logIn(page, "logout@example.com");
    await expect(page).toHaveURL(/\/app\/overview$/);

    await page.getByRole("button", { name: /Người Thử Đăng Nhập/ }).click();
    await expect(page.getByText("logout@example.com")).toBeVisible();
    await page.getByRole("button", { name: "Đăng xuất" }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.reload();
    await page.goto("/app/overview");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("an expired session (API answers 401) signs the user out", async ({ page, request }) => {
    await account(request, "expired@example.com");
    await page.goto("/login");
    await logIn(page, "expired@example.com");
    await expect(page).toHaveURL(/\/app\/overview$/);
    const workspaces = page.locator('nav a[href="/app/workspaces"]');
    await workspaces.waitFor();

    // The token cannot be aged in the emulator, so the API's answer to a stale token is simulated.
    await page.route("http://localhost:8010/api/**", (route) =>
      route.fulfill({
        status: 401,
        headers: { "Access-Control-Allow-Origin": "http://localhost:5183" },
        json: { detail: { code: "AUTH_TOKEN_EXPIRED", message: "Phiên đã hết hạn." } },
      }),
    );
    await workspaces.click();
    await expect(page).toHaveURL(/\/login$/);
  });

  for (const [status, message] of [
    [503, "Máy chủ chưa cấu hình xác thực Firebase sẵn sàng."],
    [500, "Máy chủ đang gặp sự cố"],
  ] as const) {
    test(`a ${status} from account sync keeps the user signed out with a message`, async ({
      page,
      request,
    }) => {
      const email = `sync${status}@example.com`;
      await account(request, email);
      await page.route("**/api/auth/sync", (route) =>
        route.request().method() === "OPTIONS"
          ? route.fallback()
          : route.fulfill({
              status,
              headers: { "Access-Control-Allow-Origin": "http://localhost:5183" },
              json: { detail: { code: "SYNC_FAILED", message: "Máy chủ đang gặp sự cố" } },
            }),
      );
      await page.goto("/login");
      await logIn(page, email);
      await expect(page.getByRole("alert")).toContainText(message);
      await page.goto("/app/overview");
      await expect(page).toHaveURL(/\/login$/);
    });
  }

  test("Google sign-up: closing the popup is reported, finishing it opens the app", async ({
    page,
  }) => {
    await page.goto("/signup");
    const google = page.getByRole("button", { name: /Tiếp tục với Google/ });
    const [closed] = await Promise.all([page.waitForEvent("popup"), google.click()]);
    await closed.waitForURL(/emulator\/auth\/handler/);
    await closed.close();
    await expect(page.getByRole("alert")).toContainText("đóng cửa sổ đăng nhập Google", {
      timeout: 15_000,
    });

    const [popup] = await Promise.all([page.waitForEvent("popup"), google.click()]);
    await popup.waitForURL(/emulator\/auth\/handler/);
    await popup.getByRole("button", { name: /Add new account/i }).click();
    await popup.getByRole("button", { name: /Auto-generate user information/i }).click();
    await popup.getByRole("button", { name: /Sign in with Google\.com/i }).click();
    await expect(page).toHaveURL(/\/app\/overview$/);
  });

  test("a blocked Google popup explains how to allow it", async ({ page }) => {
    await page.addInitScript(() => {
      window.open = () => null;
    });
    await page.goto("/login");
    await page.getByRole("button", { name: "Tiếp tục với Google" }).click();
    await expect(page.getByRole("alert")).toContainText("Trình duyệt đã chặn cửa sổ bật lên");
  });

  test("pressing the Google button twice does not show the cancelled request as an error", async ({
    page,
  }) => {
    await page.goto("/login");
    const [first] = await Promise.all([
      page.waitForEvent("popup"),
      page.getByRole("button", { name: "Tiếp tục với Google" }).click(),
    ]);
    await first.waitForURL(/emulator\/auth\/handler/);
    await page.getByRole("button", { name: "Tiếp tục với Google (mở lại)" }).click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page).toHaveURL(/\/login$/);
  });
});
