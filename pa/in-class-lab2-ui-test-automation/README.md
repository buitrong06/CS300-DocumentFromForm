# In-class Lab 2: UI test automation (Track A, Cypress)

Application under test: **Document: Fill and Deliver** (our CS300 project), run locally.

## Task mapping

The lab sheet is written for the SauceDemo shop. We applied each task to the matching behaviour
of our application. It has no password screen yet: in development a user is selected by uid.

| Lab task | Test in our application | Spec |
| --- | --- | --- |
| 1 Login succeeds, product page | Active user selected in the sidebar; the library shows the seeded Template | `01-login` |
| 2 Locked-out user sees an error | Inactive user gets HTTP 403 and the message "An active account is required" | `01-login` |
| 3 Add 2 products, badge "2" | Fill the 2 required fields; progress badge goes from "0/2" to "2/2" | `02-form-filling` |
| 4 Complete checkout, thank-you message | Complete the form, export final DOCX and PDF, see the success messages | `02-form-filling` |
| 5 Data-driven login (3+ rows) | 5 rows in `cypress/fixtures/users.json` | `03-login-data-driven` |
| 6 Bonus: accessibility | cypress-axe on 3 pages, serious and critical rules | `04-accessibility` |

Extra: one end-to-end Template authoring test (create from preset, approve fields, publish, open a Draft).

## Run

Requirements: Node 22 or 24, Google Chrome, Docker, LibreOffice, and the application
dependencies already installed (`apps/api/.venv` and `apps/web/node_modules`).

```bash
cd pa/in-class-lab2-ui-test-automation
npm install
npm test                          # tests the application in this repository
npm run test:open                 # same app, with the interactive Cypress window
APP_DIR=/path/to/app npm test     # or test another checkout
```

`npm test` runs `run.sh`: it starts an isolated copy of the application (temporary PostgreSQL,
storage folder, API on port 8001, web on port 5174), runs Cypress in Chrome, and removes it.
The interactive window uses Electron. The HTML report is written by `npm test` to
`cypress/reports/html/index.html` (not committed).

## Result

13 tests: **10 pass, 3 fail**. The failures are the accessibility checks and report real defects
in the application. They were left failing on purpose.

| Rule (serious) | Elements |
| --- | --- |
| `color-contrast` | sidebar subtitle, "Tải DOCX" help text on the create page, breadcrumb, the two "Tải … bản cuối" buttons |
| `label-content-name-mismatch` | "Chọn workspace" link, "numbered list" button of the rich-text toolbar |

Screenshot of the run report: `report-screenshot.png`.
