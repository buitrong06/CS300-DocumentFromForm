import { defineConfig } from "cypress";

/**
 * E2E coverage for the verified PA04 vertical slice.
 *
 * The app talks to the API through `VITE_API_BASE` (default http://localhost:8000).
 * Specs stub that boundary with `cy.intercept`, so the suite is deterministic and
 * does not require PostgreSQL or LibreOffice. Use `CYPRESS_BASE_URL` to point at a
 * different Vite dev server.
 */
export default defineConfig({
  e2e: {
    baseUrl: process.env.CYPRESS_BASE_URL ?? "http://localhost:5173",
    specPattern: "cypress/e2e/**/*.cy.ts",
    supportFile: "cypress/support/e2e.ts",
    fixturesFolder: "cypress/fixtures",
    video: false,
    screenshotOnRunFailure: true,
    viewportWidth: 1440,
    viewportHeight: 960,
    defaultCommandTimeout: 8_000,
    env: {
      apiBaseUrl: process.env.VITE_API_BASE ?? "http://localhost:8000",
    },
  },
});
