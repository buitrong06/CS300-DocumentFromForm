# PA05 concurrency load tests (Locust)

Covers the four concurrency test cases in `test-cases template-v1.1-PA05.xlsx`:

| Test case | Scenario | What it drives | ER thresholds |
| :--- | :--- | :--- | :--- |
| UC-A06 TC06 | `autosave` | `PUT /api/drafts/:id` on N independent Drafts | baseline (5): p95 < 1.0 s, error 0 %; high (50): p95 < 2.0 s, error < 1 %, no cross-mixed data; spike (100, optional): error < 5 % |
| UC-A09 TC06 | `export` | save a new Draft version then `POST /api/drafts/:id/exports` (PDF, 1-page and 10-page) | baseline: 1-page p95 < 5 s, 10-page p95 < 12 s, error 0 %; high: 1-page p95 < 15 s, error < 2 %; active conversions ≤ 2 (the app's `MAX_CONCURRENT_CONVERSIONS`) |
| UC-B04 TC06 | `submit` | fill then `POST /api/submissions` once per Assignment | baseline: 1 Submission per user, accurate `latest_submission_id`, Draft editable, p95 < 2.0 s; high: no duplicates, error < 1 %, p95 < 3.0 s |
| UC-B07 TC06 | `comment` | `POST /api/tasks/:id/comments` | message order == timestamp order, failure < 1 %, latency ≤ 5000 ms |

## Files

- `bootstrap.py` — creates a throwaway schema `perf_<label>`, runs the baseline seed, creates N users + one Task/Assignment/Draft per user through the real HTTP API, and starts a dedicated API on `--port`. Writes `perf/perf_manifest.json`.
- `locustfile.py` — the Locust user classes (`AutosaveUser`, `ExportUser`, `SubmitUser`, `CommentUser`). `PERF_SCENARIO` selects which runs; the others are marked `abstract`.
- `run_perf.py` — orchestrator: bootstrap → run Locust in-process headless → evaluate the ER thresholds → print JSON → cleanup (drops the schema and stops the API).

## Run

From the repo root, using the API virtualenv:

```bash
# one scenario, one level
apps/api/.venv/bin/python perf/run_perf.py --scenario autosave --level baseline --duration 15s --label smoke

# the baseline + high matrix from the workbook (used to fill the PA05 sheet)
apps/api/.venv/bin/python perf/run_perf.py --matrix --duration 15s --label pa05
```

The orchestrator prints a JSON block per scenario with each request route's count, failures and p95, the integrity checks, and a `verdict` (`pass` + per-check results), then `OVERALL: PASS|FAIL` (exit code 0/1). Results are also written incrementally to `perf/results_<label>.json` (override with `--output`) so an interrupted run keeps its completed scenarios. In `--matrix` mode, bootstrap creates **55** users: a disjoint 5-user slice for baseline and 50-user slice for high, so Submit integrity (exactly one Submission per Assignment) is not broken by reusing baseline Assignments.

The verified 2026-12-23 matrix run is recorded in [`PERF_REPORT.md`](PERF_REPORT.md) with raw data in [`results_pa05.json`](results_pa05.json).

### Environment

- Needs the API venv (`apps/api/.venv`) with `locust` (now a dev dependency in `apps/api/pyproject.toml`).
- Needs PostgreSQL reachable through `apps/api/.env` (the bootstrap reuses the dev DB but lives in its own schema).
- The export SLA is measured against the Gotenberg renderer (`http://127.0.0.1:3100`, DEC-022) when it is reachable, because the local LibreOffice fallback is ~8–15 s per conversion. Override with `PERF_RENDER_SERVICE_URL=...`; set `PERF_RENDER_SERVICE_URL=none` to force local LibreOffice.
- A 10-page document is produced with ~8,800 chars in each of `noi_dung_de_xuat` and `noi_nhan` (the 10,000-char rich-text limit per field); the resulting PDF is 10 pages.
- PDF exports are cached per (draft, version, purpose); the export scenario saves a new Draft version before each export so a real conversion happens.

Run a single scenario manually against an already-bootstrapped API:

```bash
PERF_SCENARIO=export PERF_MANIFEST=perf/perf_manifest.json \
  apps/api/.venv/bin/locust -f perf/locustfile.py --headless -u 5 -r 5 -t 15s --host http://127.0.0.1:8099
```
