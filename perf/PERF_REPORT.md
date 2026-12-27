# PA05 Performance / Concurrency Test Report

- **Date run:** 2026-12-23 (UTC 14:09:56 → 14:12:13, ~137 s wall time)
- **Harness:** `perf/run_perf.py --matrix --duration 15s --label pa05`
- **Raw results:** [`perf/results_pa05.json`](results_pa05.json)
- **Console log:** `perf/matrix_run.log` (ignored by `*.log` in `.gitignore`)
- **Overall verdict:** **PASS** — all 8 scenario/level runs met their thresholds with **0 failed requests** out of 4,953 total requests.

## Environment

| Item | Value |
| :--- | :--- |
| Host | Linux, 8 vCPU, 15.6 GB RAM |
| Backend | FastAPI via `uvicorn app.main:app` on `127.0.0.1:8099` (`APP_ENV=test`, `AUTH_DEV_BYPASS=true`) |
| Database | PostgreSQL 16 at `127.0.0.1:5432`, throwaway schema `perf_pa05` (dropped after run) |
| Renderer | Gotenberg `http://127.0.0.1:3100` (health: chromium up, libreoffice up), DEC-022 |
| Storage | Throwaway `.perf-storage/pa05` (removed after run) |
| Tooling | Python 3.12.16, Locust 2.48.0 |
| Dataset | 55 independent perf users in the manifest: baseline slice = users `0..4` (5), high slice = users `5..54` (50) |

Each scenario ran for **15 s** against its own users/Drafts/Tasks, with the API ramp-up `spawn_rate = min(users, 10)`.

## Thresholds and Results

| Scenario / TC | Level | VUs | Requests | Failures | Error rate (limit) | Latency p95 (limit) | Verdict |
| :--- | :--- | ---: | ---: | ---: | :--- | :--- | :--- |
| UC-A06 TC06 autosave | baseline | 5 | 905 | 0 | 0.00% (0%) | PUT autosave p95 **0.039 s** (< 1.0 s) | PASS |
| UC-A06 TC06 autosave | high | 50 | 1,316 | 0 | 0.00% (< 1%) | PUT autosave p95 **0.750 s** (< 2.0 s) | PASS |
| UC-A09 TC06 export | baseline | 5 | 145 | 0 | 0.00% (0%) | 1-page p95 **1.600 s** (< 5 s); 10-page p95 **1.987 s** (< 12 s) | PASS |
| UC-A09 TC06 export | high | 50 | 209 | 0 | 0.00% (< 2%) | 1-page p95 **11.000 s** (< 15 s); 10-page p95 10.000 s (no limit) | PASS |
| UC-B04 TC06 submit | baseline | 5 | 15 | 0 | 0.00% (0%) | POST submit p95 **0.084 s** (< 2.0 s) | PASS |
| UC-B04 TC06 submit | high | 50 | 150 | 0 | 0.00% (< 1%) | POST submit p95 **0.120 s** (< 3.0 s) | PASS |
| UC-B07 TC06 comment | baseline | 5 | 403 | 0 | 0.00% (< 1%) | POST comment p95 **0.021 s** (≤ 5.0 s) | PASS |
| UC-B07 TC06 comment | high | 50 | 1,810 | 0 | 0.00% (< 1%) | POST comment p95 **0.300 s** (≤ 5.0 s) | PASS |

### Route detail

| Scenario / Level | Route | Requests | Failures | p95 | Avg |
| :--- | :--- | ---: | ---: | ---: | ---: |
| autosave baseline | `GET /api/drafts/{id}` | 453 | 0 | 0.028 s | 0.0164 s |
| autosave baseline | `PUT /api/drafts/{id}` (autosave) | 452 | 0 | 0.039 s | 0.0252 s |
| autosave high | `GET /api/drafts/{id}` | 670 | 0 | 0.730 s | 0.4022 s |
| autosave high | `PUT /api/drafts/{id}` (autosave) | 646 | 0 | 0.750 s | 0.4471 s |
| export baseline | `GET /api/drafts/{id}` | 50 | 0 | 0.041 s | 0.0190 s |
| export baseline | `PUT /api/drafts/{id}` (save before export) | 50 | 0 | 0.055 s | 0.0272 s |
| export baseline | `POST /api/drafts/{id}/exports` (pdf 1-page) | 31 | 0 | 1.600 s | 1.1308 s |
| export baseline | `POST /api/drafts/{id}/exports` (pdf 10-page) | 14 | 0 | 1.987 s | 1.3313 s |
| export high | `GET /api/drafts/{id}` | 86 | 0 | 2.000 s | 0.5470 s |
| export high | `PUT /api/drafts/{id}` (save before export) | 84 | 0 | 1.800 s | 0.4861 s |
| export high | `POST /api/drafts/{id}/exports` (pdf 1-page) | 28 | 0 | 11.000 s | 7.5080 s |
| export high | `POST /api/drafts/{id}/exports` (pdf 10-page) | 11 | 0 | 10.000 s | 6.1685 s |
| submit baseline | `GET /api/drafts/{id}` | 5 | 0 | 0.062 s | 0.0483 s |
| submit baseline | `PUT /api/drafts/{id}` (fill before submit) | 5 | 0 | 0.109 s | 0.0775 s |
| submit baseline | `POST /api/submissions` | 5 | 0 | 0.084 s | 0.0714 s |
| submit high | `GET /api/drafts/{id}` | 50 | 0 | 0.120 s | 0.0773 s |
| submit high | `PUT /api/drafts/{id}` (fill before submit) | 50 | 0 | 0.120 s | 0.1058 s |
| submit high | `POST /api/submissions` | 50 | 0 | 0.120 s | 0.0949 s |
| comment baseline | `POST /api/tasks/{id}/comments` | 403 | 0 | 0.021 s | 0.0157 s |
| comment high | `POST /api/tasks/{id}/comments` | 1,810 | 0 | 0.300 s | 0.1818 s |

## Integrity checks

| Check | Baseline | High |
| :--- | :--- | :--- |
| Export: cross-mixed Drafts | 0 | 0 |
| Export: active conversion cap | 2 (`MAX_CONCURRENT_CONVERSIONS`) | 2 |
| Submit: expected / created | 5 / 5 | 50 / 50 |
| Submit: duplicate Submissions | 0 | 0 |
| Submit: missing Submissions | 0 | 0 |
| Submit: wrong `latest_submission_id` | 0 | 0 |
| Submit: Draft not editable/deleted | 0 | 0 |
| Comment: message order matches timestamp order | true | true |
| Comment: tasks with ordered comments checked | 5 / 5 | 50 / 50 |

Notes:
- Export `max_concurrent_conversions = 2` is enforced in `apps/api/app/modules/rendering/service.py` by a `threading.BoundedSemaphore(MAX_CONCURRENT_CONVERSIONS)`; the harness asserts the configured cap, it does not sample live concurrency.
- Submit baseline and high use disjoint Assignment sets (manifest slices), so each Assignment receives exactly one Submission across the whole matrix.

## Resource utilisation

Host-level samples from `/proc` recorded after each scenario:

| Scenario / Level | CPU load-derived % | Memory used % |
| :--- | ---: | ---: |
| autosave baseline | 21.42 | 38.55 |
| autosave high | 25.07 | 39.33 |
| export baseline | 27.83 | 40.33 |
| export high | 32.99 | 41.66 |
| submit baseline | 31.30 | 41.03 |
| submit high | 29.05 | 40.45 |
| comment baseline | 25.29 | 40.84 |
| comment high | 32.85 | 41.45 |

- CPU stayed below the 40% target in every sample.
- Host memory was around 39–42% throughout the run; the idle host after the run was ~39.5% used (6.2 GB of 15.6 GB), so the workload itself added only ~1–2 percentage points. The workbook's `< 40%` memory target is therefore marginal at host level, though the API workload is not the driver. The harness records utilisation but does not hard-gate on it.

## What was fixed before this rerun

The earlier 2026-12-22 run stopped mid-matrix during `submit` baseline and saved no verdict. Changes made in this pass:

1. **Matrix user provisioning:** `--matrix` now bootstraps 55 users (5 baseline + 50 high) and gives each level a disjoint manifest slice; previously bootstrap created only 5 users for all levels, causing high runs to reuse Drafts and baseline Assignments to be double-submitted.
2. **Result persistence:** `run_perf.py` writes `perf/results_<label>.json` incrementally after each scenario (`--output` override) and handles `SIGTERM`/`KeyboardInterrupt`, saving partial results and still running cleanup.
3. **Safe cleanup:** stale/invalid PID files are ignored; the API is only signalled after verifying `/proc/<pid>/cmdline` is the uvicorn app, with graceful wait and kill fallback. The throwaway schema and storage directory are removed in `finally`.
4. **Stronger integrity checks:**
   - Submit verifies exactly one Submission per active user, no missing/duplicate Submissions, `latest_submission_id` equals the actual latest Submission, and Drafts are not soft-deleted.
   - Comment requires at least one task's ordered comments to be checked.
   - Export/comment/submit integrity checks are scoped to the active level's manifest slice.
5. **Locust submit users** now stay idle via wait time after their single submission instead of sleeping inline.
6. **Documentation:** `perf/README.md` updated for the 55-user matrix, disjoint slices, and result file.

## Limitations / caveats

- Each run is a 15-second burst; no sustained soak test or the optional 100-user spike level was performed.
- Export latency depends on the external Gotenberg renderer on `:3100`; the local LibreOffice fallback was not measured.
- The 50-user export high run is close to the 1-page p95 limit (11.0 s vs 15 s) because requests queue behind the two-conversion cap; baseline is comfortably under limit.
- The PA05 workbook rows for UC-A06 TC06, UC-A09 TC06, UC-B04 TC06, and UC-B07 TC06 can now be filled from this report; the workbook itself was not modified.
