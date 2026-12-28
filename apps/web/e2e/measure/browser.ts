import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { type BrowserContext, chromium, type Page } from "@playwright/test";

/**
 * Imported by playwright.config.ts. With `E2E_COVERAGE=1` every page any scenario opens records
 * its V8 coverage into coverage/system/, for `npm run e2e:coverage`. Without it this does nothing.
 */
const OUT = path.resolve(
  import.meta.dirname,
  "../..",
  process.env.E2E_COVERAGE_DIR ?? "coverage/system",
);
export const measuring = Boolean(process.env.E2E_COVERAGE);

/** Runs the API command (the part after the Python executable) under coverage.py when measuring. */
export function apiCommand(python: string, script: string): string {
  const server = path.join(import.meta.dirname, "server.py");
  if (measuring) return `"${python}" "${server}" ${script}`;
  return `"${python}" ${script}`;
}

function measure(context: BrowserContext): void {
  const live = new Set<Page>();
  const start = async (page: Page) => {
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    live.add(page);
  };
  const stop = async (page: Page) => {
    if (!live.delete(page)) return;
    const entries = await page.coverage.stopJSCoverage();
    const own = entries.filter((entry) => /:\d+\/src\//.test(entry.url));
    writeFileSync(path.join(OUT, `web-${randomUUID()}.json`), JSON.stringify(own));
  };
  const newPage = context.newPage.bind(context);
  context.newPage = async () => {
    const page = await newPage();
    await start(page);
    // V8 drops the counters of the old document, so save them before a scripted navigation.
    const restart = async () => {
      if (page.url() === "about:blank" || !live.has(page)) return;
      await stop(page);
      await start(page);
    };
    const goto = page.goto.bind(page);
    const reload = page.reload.bind(page);
    const close = page.close.bind(page);
    page.goto = async (...args) => (await restart(), goto(...args));
    page.reload = async (...args) => (await restart(), reload(...args));
    page.close = async (...args) => (await stop(page), close(...args));
    return page;
  };
  const closeContext = context.close.bind(context);
  context.close = async (...args) => {
    for (const page of context.pages()) await stop(page);
    return closeContext(...args);
  };
}

if (measuring) {
  mkdirSync(OUT, { recursive: true });
  const launch = chromium.launch.bind(chromium);
  chromium.launch = async (options) => {
    const browser = await launch(options);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (contextOptions) => {
      const context = await newContext(contextOptions);
      measure(context);
      return context;
    };
    return browser;
  };
}
