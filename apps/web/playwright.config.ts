import path from "node:path";

import { defineConfig } from "@playwright/test";

import { apiCommand } from "./e2e/measure/browser.ts";

const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql://docfill:docfill@127.0.0.1:55432/docfill_e2e";
const API_DIR = path.resolve(import.meta.dirname, "../api");
const PYTHON =
  process.env.E2E_PYTHON ??
  (process.platform === "win32"
    ? path.join(API_DIR, ".venv/Scripts/python.exe")
    : path.join(API_DIR, ".venv/bin/python"));
const API_PORT = process.env.E2E_API_PORT ?? "8000";
const WEB_PORT = process.env.E2E_WEB_PORT ?? "5173";
const API_BASE = `http://127.0.0.1:${API_PORT}`;
const WEB_BASE = `http://localhost:${WEB_PORT}`;
/**
 * Browser E2E for the Group B Apply tab and Inbox (TV5).
 * Needs a throwaway PostgreSQL (database name ending in `e2e`) — see e2e/README.md.
 * Not part of `npm test`; run with `npm run e2e`.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: "list",
  use: {
    baseURL: WEB_BASE,
    viewport: { width: 1360, height: 1000 },
    screenshot: "only-on-failure",
    launchOptions: {
      executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    },
  },
  webServer: [
    {
      command: apiCommand(PYTHON, "../web/e2e/seed_api.py"),
      cwd: API_DIR,
      url: `${API_BASE}/api/health`,
      timeout: 120_000,
      reuseExistingServer: false, // always start from a freshly seeded database
      env: { E2E_DATABASE_URL: DATABASE_URL, E2E_API_PORT: API_PORT, FRONTEND_ORIGIN: WEB_BASE },
    },
    {
      command: `npm run dev -- --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      url: WEB_BASE,
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
      env: {
        VITE_API_BASE: process.env.E2E_API_BASE ?? API_BASE,
        VITE_AUTH_MODE: "dev",
      },
    },
  ],
});
