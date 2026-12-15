# Browser E2E (Playwright)

Drives the real UI → API → PostgreSQL for **Apply**, **Inbox**, Task creation from Overview,
and scoped Subtask creation and Submit.
It is not part of `npm test` or CI; run it locally.

```bash
# 1. Throwaway PostgreSQL — the database name MUST end with "e2e" (the seed script drops all tables).
docker run -d --name docfill-e2e-db -e POSTGRES_USER=docfill -e POSTGRES_PASSWORD=docfill \
  -e POSTGRES_DB=docfill_e2e -p 127.0.0.1:55432:5432 postgres:16-alpine

# 2. Once: API virtualenv (apps/api/.venv) and a browser
(cd ../api && python -m venv .venv && .venv/bin/pip install -e ".[dev]")
npx playwright install chromium        # or: export PW_CHROMIUM_PATH=/path/to/chrome

# 3. Run (starts a freshly seeded API on :8000 and Vite on :5173 itself)
npm run e2e
```

Environment overrides: `E2E_DATABASE_URL` (default
`postgresql://docfill:docfill@127.0.0.1:55432/docfill_e2e`), `E2E_PYTHON`, `PW_CHROMIUM_PATH`,
`E2E_API_PORT` and `E2E_WEB_PORT`. On Windows the default Python path is
`apps/api/.venv/Scripts/python.exe`.

`seed_api.py` seeds `tests/fixtures/workspace_workflow.py` plus extra Submissions and events. Until
TV4 merges `resolve_task_field_scope`, it installs the same test double as
`apps/api/tests/apply_inbox/conftest.py`, and switches itself off once the real function exists.
