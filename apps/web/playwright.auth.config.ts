import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig, devices } from "@playwright/test";

// Records browser coverage when E2E_COVERAGE=1, like playwright.config.ts.
import "./e2e/measure/browser.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(__dirname, "../api");
const pythonExe =
  process.platform === "win32"
    ? path.join(apiDir, ".venv", "Scripts", "python.exe")
    : path.join(apiDir, ".venv", "bin", "python");

const scopedDbUrl = execFileSync(pythonExe, ["tests/e2e_db_ctl.py", "url"], {
  cwd: apiDir,
  encoding: "utf-8",
}).trim();

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.pw.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  use: {
    baseURL: "http://localhost:5183",
    trace: "retain-on-failure",
    launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH || undefined },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: `"${pythonExe}" -m uvicorn app.main:app --host 127.0.0.1 --port 8010`,
      cwd: apiDir,
      url: "http://127.0.0.1:8010/api/health",
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        APP_ENV: "test",
        DATABASE_URL: scopedDbUrl,
        AUTH_DEV_BYPASS: "false",
        FIREBASE_PROJECT_ID: "demo-docfill-e2e",
        FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
        FRONTEND_ORIGIN: "http://localhost:5183",
      },
    },
    {
      command: "npx vite --port 5183 --strictPort",
      cwd: __dirname,
      url: "http://localhost:5183/login",
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        VITE_API_BASE: "http://localhost:8010",
        VITE_AUTH_MODE: "firebase",
        VITE_FIREBASE_API_KEY: "demo-api-key",
        VITE_FIREBASE_AUTH_DOMAIN: "demo-docfill-e2e.firebaseapp.com",
        VITE_FIREBASE_PROJECT_ID: "demo-docfill-e2e",
        VITE_FIREBASE_APP_ID: "1:1234567890:web:abcdef123456",
        VITE_FIREBASE_AUTH_EMULATOR_URL: "http://127.0.0.1:9099",
      },
    },
  ],
});
