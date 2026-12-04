const { defineConfig } = require('cypress');

module.exports = defineConfig({
  reporter: 'cypress-mochawesome-reporter',
  reporterOptions: {
    reportDir: 'cypress/reports/html',
    reportPageTitle: 'Lab 2 - Document: Fill and Deliver UI tests',
    reportTitle: 'Lab 2 - Document: Fill and Deliver UI tests',
    charts: true,
    embeddedScreenshots: true,
    inlineAssets: true,
  },
  // Defaults match run.sh; override with CYPRESS_BASE_URL and CYPRESS_apiUrl.
  env: { apiUrl: 'http://localhost:8001' },
  e2e: {
    baseUrl: 'http://localhost:5174',
    viewportWidth: 1440,
    viewportHeight: 900,
    defaultCommandTimeout: 10000,
    video: false,
    setupNodeEvents(on) {
      require('cypress-mochawesome-reporter/plugin')(on);
      on('task', {
        table(rows) {
          console.table(rows); // accessibility violations, shown in the terminal
          return null;
        },
      });
    },
  },
});
