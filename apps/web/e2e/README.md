# Browser E2E (Playwright)

Drives the real UI → API → PostgreSQL. Each scenario title starts with its use case.

| File | Use cases |
| :--- | :--- |
| `preset-import.e2e.ts` | UC-A01 |
| `group-a-c-forms.e2e.ts` | UC-A02, UC-A03, UC-A05, UC-A06, UC-A09, UC-C01, UC-C02, UC-C03 |
| `checklist.e2e.ts` | UC-A04 |
| `content-check.e2e.ts` | UC-A07 |
| `correction-suggestions.e2e.ts` | UC-A08 |
| `group-b-tasks.e2e.ts` | UC-B01, UC-B02, UC-B03, UC-B04, UC-B07, UC-B08 |
| `submission-review.e2e.ts` | UC-B05 |
| `apply-inbox.e2e.ts` | UC-B06, UC-B01, UC-B04 (scoped Subtask Submit), Inbox |
| `group-b-communication.e2e.ts`, `tv2-workflow-ui.e2e.ts` | UC-B02, UC-B03, UC-B05, UC-B07, UC-B08 and Workspaces, on the shared seeded data |
| `user-journeys.e2e.ts` | Menus, filters, lists and panels around UC-A02, A04, A05, A06, A08, B01, B02, B05..B08; runs last |

`support.ts` holds the shared helpers. Not part of `npm test` or CI; run it locally with
the steps below.
`auth.pw.ts` is a separate config (`playwright.auth.config.ts`, `npm run test:e2e`) that needs the
Firebase Auth Emulator and is not run or measured here.

```bash
# 1. Throwaway PostgreSQL — the database name MUST end with "e2e" (the seed script drops all tables).
docker run -d --name docfill-e2e-db -e POSTGRES_USER=docfill -e POSTGRES_PASSWORD=docfill \
  -e POSTGRES_DB=docfill_e2e -p 127.0.0.1:55432:5432 postgres:16-alpine

# 2. Once: API virtualenv (apps/api/.venv) and a browser
(cd ../api && python -m venv .venv && .venv/bin/pip install -e ".[dev]")
npx playwright install chromium        # or: export PW_CHROMIUM_PATH=/path/to/chrome
# The PDF scenarios (UC-A09) also need LibreOffice Writer on this machine.

# 3. PDF renderer: the UC-A09 scenarios need real PDFs (or a local LibreOffice, then skip this)
(cd ../.. && docker compose up -d renderer) && export RENDER_SERVICE_URL=http://127.0.0.1:3100

# 4. Run (starts a freshly seeded API on :8000 and Vite on :5173 itself)
npm run e2e
```

Environment overrides: `E2E_DATABASE_URL` (default
`postgresql://docfill:docfill@127.0.0.1:55432/docfill_e2e`), `E2E_PYTHON`, `PW_CHROMIUM_PATH`,
`E2E_API_PORT` and `E2E_WEB_PORT`. On Windows the default Python path is
`apps/api/.venv/Scripts/python.exe`.

`seed_api.py` seeds `tests/fixtures/workspace_workflow.py` plus extra Submissions and events and
the Decree 30 FormattingPreset. It points the LLM at a fake one that it starts itself on
`E2E_API_PORT` + 1000, so a run never calls a real provider.

## System coverage

`E2E_COVERAGE=1` makes `npm run e2e` record statement coverage of the browser code (V8)
and of the API (coverage.py) into `coverage/system/`. Runs add up until you delete that folder.

```bash
rm -rf coverage/system
npm run test:coverage              # unit; also supplies the list of frontend statements
(cd ../api && .venv/bin/python -m coverage run -m pytest)   # unit, backend; optional
E2E_COVERAGE=1 npm run e2e
npm run e2e:coverage               # prints unit and system tables; add "-- --missing" for a file list
```

In PowerShell set the variable first: `$env:E2E_COVERAGE = "1"; npm run e2e`.
The second table of each pair leaves out the five developer scripts named in `measure/report.mjs`.

## DOCX fixtures

`fixtures/` holds blank forms from the team's dataset with the author names and Google Docs data
removed, and one synthetic file. Never add a file that holds real personal data.

| File | Source | Used for |
| :--- | :--- | :--- |
| `vb-02-cong-van-thue.docx` | VB-02 | Field review, test fill, publish, Drafts from a Template, Submissions |
| `nd30-07-to-trinh.docx` | NĐ30-07 | Upload keeps the original, merging day/month/year |
| `bm-02-phieu-dang-ky.docx` | BM-02 | Personal documents, export |
| `khong-co-truong.docx` | Synthetic | No Field detected |
| `phieu-cau-lac-bo.docx` | Synthetic (python-docx) | Checkboxes, empty table cells, brackets, Word comment |
| `bm-01-don-hoc-bong.docx` | BM-01 | Filling in a real form |
| `bm-05-bao-cao-cong-trinh.docx` | BM-05 | Filling in a real form |
| `vb-04-to-trinh-kinh-phi.docx` | VB-04 | Filling in a real form, format comparison |
| `nd30-06-cong-van.docx` | NĐ30-06 | Filling in a real form |
