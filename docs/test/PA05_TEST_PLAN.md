# PA05 Test Plan — Document: Fill and Deliver

Version 1.1 · Draft for review · 2026-12-27

This document is the update of `PA04/TestPlan.docx` (v1.0, 2026-11-29) for the PA05
submission. It keeps the v1.0 structure and re-baselines the scope, the test-case
inventory, the automation layers and the stress/concurrency plan against the code
that is actually in the repository on 2026-12-27.

Related artifacts:

- Test-case suite: `PA05/test-cases template-v1.1-PA05.xlsx`
- Test report: `PA05/test-report template-v1.1 (2).xlsx`
- Concurrency harness: `perf/run_perf.py`, `perf/locustfile.py`, `perf/README.md`
- Review notes: `docs/test/PA05_TEST_STATUS_AND_UI_VERIFICATION.md`
- Execution plan: `docs/test/PA05_NEXT_STEPS.md`

---

## 1. Introduction

### 1.1 Purpose

Define the complete test scope, approach, environment, automation layers and exit
criteria for the PA05 release of **Document: Fill and Deliver** (Automatic Document
Filing with Forms). The release must satisfy the 20 Use Cases of the Use-Case
Specification v1.1 (`UC-A01`–`UC-A09`, `UC-B01`–`UC-B08`, `UC-C01`–`UC-C03`) and
the domain invariants of `AGENTS.md`, and must be provable with automated tests,
not only with manual walkthroughs.

### 1.2 Scope

In scope:

- Group A — presets, template authoring, form filling, content check, correction
  suggestions, export.
- Group B — workspaces, task delegation, subtasks, immutable submissions, review,
  manual Apply, task discussion, progress tracking.
- Group C — personal documents (import, create, manage).
- Cross-cutting: authentication, validation gate, rendering, concurrency.

Out of scope for PA05 (documented as known gaps, see §7):

- Verification checklist authoring (UC-A04) and the checklist half of UC-A07,
  correction suggestions (UC-A08), regulation-PDF preset import (UC-A01 TC02).
- File attachments on personal documents.
- Mobile native apps, accessibility certification, penetration testing.

### 1.3 Quality objectives

| # | Objective | Measure |
| :--- | :--- | :--- |
| O1 | Functional correctness | 100% of the 20 Use Cases have ≥ 5 test cases; 100% executed with Pass/Fail verdict |
| O2 | Automation | Every executable test case maps to at least one automated test (unit/component/integration/E2E) or is explicitly marked `Manual` |
| O3 | Performance | Per-test-case latency SLAs are checked by automated harness (see §5.4) |
| O4 | Concurrency integrity | Data integrity under 5 / 50 / 100 concurrent users measured by Locust harness (§5.4) |
| O5 | Network resilience | Autosave/submit/apply/discussion failure and retry paths verified by component tests |
| O6 | Traceability | Every test case cites its automated test file(s) in the `Actual Result`/`Remark` column |

### 1.4 Roles

- **Template Creator** (contextual) — presets, template authoring, publish.
- **Assigner** — create tasks/subtasks, review submissions, apply results.
- **Assignee / Filler** — fill drafts, submit, discuss.
- **Individual User** — personal documents.
- **Workspace Admin / Member** — membership and permissions.

Contextual role duality (a user can be Assigner in one workspace and Assignee in
another) is tested as UC-B01 TC05.

---

## 2. Target test items

| Area | Code | UCs |
| :--- | :--- | :--- |
| Presets (import DOCX, extend base, preview) | `apps/api/app/modules/presets`, `apps/web/src/features/presets` | UC-A01 |
| Template authoring (upload, from preset, field review, publish) | `apps/api/app/modules/templates`, `apps/web/src/features/template-authoring` | UC-A02, A03, A05 |
| Template verification checklist | (model flag only — not implemented) | UC-A04 |
| Draft filling, autosave, validation | `apps/api/app/modules/drafts`, `validation`, `apps/web/src/features/document-filling` | UC-A06 |
| Content check / semantic feedback | `apps/api/app/modules/llm`, `apps/api/app/modules/drafts/router.py` (`semantic-check`) | UC-A07 |
| Correction suggestions | (not implemented — dead model type only) | UC-A08 |
| Rendering (DOCX/PDF, preview, snapshots) | `apps/api/app/modules/rendering` | UC-A09 |
| Workspaces & tasks | `apps/api/app/modules/workspaces`, `tasks`, `apps/web/src/features/{workspaces,tasks}` | UC-B01, B02, B08 |
| Subtasks & scope | `apps/api/app/modules/tasks/subtasks_*` | UC-B03 |
| Submissions & reviews | `apps/api/app/modules/submissions`, `rendering/submission_service.py` | UC-B04, B05 |
| Manual apply & inbox | `apps/api/app/modules/submissions/apply_*`, `notifications`, `apps/web/src/features/apply-inbox` | UC-B06 |
| Task discussion | `apps/api/app/modules/tasks/comments_*`, `apps/web/src/features/workspaces/TaskDiscussion.tsx` | UC-B07 |
| Personal documents | `templates` (one-off), `drafts` (list/rename/delete), `apps/web/src/features/library` | UC-C01–C03 |
| Auth | `apps/api/app/modules/auth`, `apps/web/src/features/auth` | DEC-013, DEC-027 |

---

## 3. Test approach and design techniques

### 3.1 Techniques (unchanged from v1.0)

- **Scenario-based testing** for every UC: basic flow + alternative/exception flows,
  at least 5 test cases per UC.
- **Boundary value analysis / equivalence partitioning** on typed fields
  (`short_text`, `long_text`, `date`, `number`, `amount_of_money`, `choice`),
  `min_length`/`max_length`, numeric bounds, 25 MB DOCX cap.
- **State-machine checks** for template lifecycle (draft → published → archived),
  draft save lifecycle (saved → unsaved → saving → error → conflict), submission
  review lifecycle (submitted → approved / revision_needed), assignment status.
- **Requirements-as-checklists** for gatekeepers (final export / submit allowed
  only when blocking findings are empty; semantic findings are advisory only).

### 3.2 Automation layers (updated)

| Layer | Tool | Location | Gate |
| :--- | :--- | :--- | :--- |
| L1 Unit / pure logic | pytest (backend), Vitest (frontend) | `apps/api/tests/**`, `apps/web/src/**/__tests__/**` (68 test files, 480 tests) | CI |
| L2 Component / UI | Vitest + Testing Library | e.g. `apps/web/src/features/document-filling/__tests__/DraftEditorPage.test.tsx` | CI |
| L3 API + DB integration | pytest + FastAPI TestClient + PostgreSQL 16 (real schema per test) | `apps/api/tests/**` (583 tests, verified 2026-12-27) | CI |
| L4 Browser E2E | Playwright (Chromium), real API + PostgreSQL + Vite | `apps/web/e2e/*.e2e.ts` (24 tests), `auth.pw.ts` | CI (`e2e` job) + local |
| L5 Concurrency / stress | Locust 2.48 | `perf/` | Local (not CI) |
| L6 Manual | SharePoint-style checklist via workbook | workbook rows | Release sign-off |

Rule: a test case may claim `Automatic testing` only if the cited test exists in L1–L3
(CI-run) or the row is explicitly annotated `L4` (E2E, local-only) / `L5` (perf,
local-only). The workbook's `Remark` column must carry this annotation (v1.1 change).

### 3.3 Automation mapping conventions

Each test-case row's `Actual Result` must cite one of:

- `pytest: apps/api/tests/.../test_<name>.py::<test>` — integration.
- `vitest: apps/web/src/.../__tests__/<File>.test.tsx::<test>` — unit/component.
- `e2e: apps/web/e2e/<file>.e2e.ts` — Playwright, local.
- `perf: perf/locustfile.py::<UserClass>` — Locust, local.
- `manual` — no automation, checklist steps in the workbook.

Prohibited: citing a renamed/deleted file path; citing an E2E spec as if it were a
CI test; citing a perf test as a functional test.

---

## 4. Entry, exit criteria and metrics

### 4.1 Entry criteria

- PostgreSQL 16 (`docfill`), FastAPI, Vite dev server, Gotenberg `renderer` on :3100
  or LibreOffice headless are available.
- `alembic upgrade head && alembic check && python -m app.core.seed` succeeds.
- CI (`ruff`, `mypy`, `pytest`, frontend `typecheck`, `lint`, `vitest`, `build`) is
  green on the release branch.

### 4.2 Exit criteria (updated for PA05)

1. **Test-case inventory**: 20/20 UCs have ≥ 5 authored test cases; the UC-A04
   block has ≥ 5 authored cases (even if blocked, see §7).
2. **Execution**: 100% of executable rows have Status Pass/Fail; Pass rate ≥ 95%
   on implemented UCs; 0 open blocker defects; all defects logged in the Bug report.
3. **Automation**: backend `pytest` 0 failures (verified 583 passed on 2026-12-27);
   frontend `vitest` 0 failures after fixing the 6 known failures (§7, row
   "Frontend suite has 6 failing tests").
4. **E2E**: Playwright suites green locally against a freshly seeded throwaway DB.
5. **Stress**: `perf/run_perf.py --matrix` verdict PASS with 0 failures (verified
   2026-12-23: 4,953 requests, 0 failures — see `perf/PERF_REPORT.md`).
6. **Documentation**: test plan, test-case workbook, test report, and defect log
   updated; no stale test references (repair list W5 in §5.1).

### 4.3 Metrics

- Requirements coverage: UCs with ≥1 executed test case / 20.
- Test-case coverage: authored → executed → passed.
- Automation ratio: automated rows / executable rows.
- Mean time to detect: from defect report to regression test.

---

## 5. Test suites and new automation tests

### 5.1 Functional test-case inventory (workbook)

State of `PA05/test-cases template-v1.1-PA05.xlsx` after the Step 1 repair
(2026-12-27):

- 120 test-case rows across 20 section headers (`Function 01`–`Function 20`).
- Status: **99 Pass, 3 Fail, 16 Blocked, 2 Not run, 0 unfilled** (3 Fail: UC-A02
  TC05; UC-A03 TC11; UC-A06 TC09).
- UC-A01 TC01–TC06, UC-A04 TC01–TC05, UC-A06 TC01–TC09 are complete; the 6 missing
  PA04 cases are restored; every row carries its automation layer in `Remark`
  (`L1`–`L3` CI, `L4` E2E, `L5` perf, `Manual`, `Blocked`).
- Repair list W1–W8 applied; the Blocked rows map to §7 gap decisions (ISS-019 …
  ISS-023).

Repair list:

| # | Action | Detail |
| :--- | :--- | :--- |
| W1 | Re-add 6 PA04 cases missing from PA05 | list in §6 |
| W2 | Add `Function 02: Create Template` header before row `UC-A02 TC01` and `Function 04: Define Verification Checklist` header before the restored `UC-A04` rows | structural |
| W3 | Renumber UC-A04 cases TC01–TC04 (from PA04) + TC05, and UC-A06 to fill TC07 | see §6 |
| W4 | Fix `Tested Date` 2027–2034 → 2026 (11 rows, tester Duy) | data hygiene |
| W5 | Replace stale test reference `test_tv1_workspace_discussion.py` → `test_comments.py` (4 rows: B07 TC01, TC02, TC03, TC05) | renamed in commit `9f795398` |
| W6 | Re-verify the 9 Fail rows after their fixes (B004–B009 closed in #34/#48) and update Status to Pass or retire | retest |
| W7 | Add per-row automation annotation in `Remark` (`L1–L3` CI, `L4` E2E, `L5` perf, `Manual`) | traceability |
| W8 | Fill the 37 blank rows (A01, A07, A08, C01–C03 and the perf/offline rows) or move to §7 gap list | execution |

### 5.2 New unit tests (L1/L2)

| UC / TC | Test to add | File |
| :--- | :--- | :--- |
| UC-A06 TC09 | Rich-text bullet/indent consistency across `long_text` fields | `apps/web/src/features/document-filling/__tests__/RichTextField.test.tsx` (exists, extend) |
| UC-A06 TC06 | Per-tab Draft isolation (two tabs, stale version) | new `apps/web/src/features/document-filling/__tests__/multiTabAutosave.test.tsx` |
| UC-A07 TC02 | Deterministic post-check downgrade of ungrounded semantic finding to `UNCERTAIN` | `apps/api/tests/llm/test_grounding.py` (exists, extend) |
| UC-A05 TC02 | Publish-without-test-fill confirm dialog | `apps/web/src/features/template-authoring/__tests__/TemplateImportPage.test.tsx` (exists) |
| UC-B05 TC03 | Out-of-order review → 409 | `apps/api/tests/submissions/test_review.py` (exists) |
| UC-B06 TC03 | Apply `combine`/`rewrite` provenance | `apps/api/tests/submissions/test_apply.py` (exists) |
| UC-B03 TC03/TC04 | Overlap / due-after-parent non-blocking warnings | `apps/api/tests/tasks/test_subtasks_scope.py` (exists) |
| UC-C03 TC04 | Rename blank/whitespace rejected | `apps/api/tests/drafts/test_drafts_and_exports.py` (exists, extend) |

### 5.3 Integration tests (L3) — gaps to close

| Gap | Test | File |
| :--- | :--- | :--- |
| UC-A06 TC07 two-tab autosave 409 | duplicate-version PUT returns 409 and preserves Tab 1 | `apps/api/tests/drafts/test_drafts_and_exports.py` |
| UC-A09 TC04 render failure retry | export error → retry once online | `apps/api/tests/rendering/test_render_service.py` |
| UC-B06 TC04 apply after version conflict | `409 DRAFT_VERSION_CONFLICT` retry path | `apps/api/tests/submissions/test_apply.py` |
| UC-B02 TC04 overdue draft still editable | already covered | `apps/api/tests/tasks/test_tasks_progress_draft.py` |
| UC-C01–C03 personal lifecycle | one-off import, create, rename, delete, isolation | `apps/api/tests/templates/test_template_lifecycle.py` + `apps/api/tests/drafts/test_drafts_and_exports.py` |

### 5.4 Stress / concurrency (L5) — Locust harness

Harness: `perf/run_perf.py --matrix --duration 15s --label pa05`.
Verified run 2026-12-23 (`perf/PERF_REPORT.md`), 4,953 requests, 0 failures:
autosave 5/50 users p95 0.039 s / 0.750 s; export 1-page 1.600 s / 11.000 s;
submit p95 0.084 s / 0.120 s; comment p95 0.021 s / 0.300 s; integrity checks all
0 anomalies; active-conversion cap = 2.

| TC | Scenario | Levels | Thresholds |
| :--- | :--- | :--- | :--- |
| UC-A06 TC06 | `AutosaveUser` — `PUT /api/drafts/{id}` | 5 / 50 / optional 100 | p95 < 1 s / < 2 s; error 0% / < 1% / < 5% |
| UC-A09 TC06 | `ExportUser` — save + `POST /api/drafts/{id}/exports` | 5 / 50 | 1-page p95 < 5 s / < 15 s; error 0% / < 2%; conversions ≤ 2 |
| UC-B04 TC06 | `SubmitUser` — `POST /api/submissions` | 5 / 50 | 1 submission/user, accurate `latest_submission_id`, p95 < 2 s / < 3 s |
| UC-B07 TC06 | `CommentUser` — `POST /api/tasks/{id}/comments` | 5 / 50 | order == timestamp order; failure < 1%; 1000–5000 ms |

Additions for the next run:

- Re-run matrix with `--duration 30s` for a stable p95.
- Add a **spike** 100-user run for autosave (optional in TC06).
- Optionally add `ApplyUser` (POST `/api/apply`) as a 5th scenario.

### 5.5 E2E browser (L4)

Playwright specs (24 tests, now in CI as the `e2e` job): `apply-inbox.e2e.ts` (13 tests),
`group-b-communication.e2e.ts` (9), `tv2-workflow-ui.e2e.ts` (2); `auth.pw.ts` (5) is a separate
config (Firebase emulator) and is not run in the `e2e` job.
Recommendation:

1. Add a `playwright` job to `.github/workflows/ci.yml` with `postgres:16` +
   `E2E_DATABASE_URL` pointing to a throwaway `*_e2e` DB, running
   `npm run e2e` after `pip install -e ".[dev]"` and `npx playwright install chromium`.
2. Fix the 6 failing Vitest tests before treating CI as the automation gate
   (root causes in `docs/test/PA05_TEST_STATUS_AND_UI_VERIFICATION.md` §1.3).
3. Retire the legacy Cypress specs (`apps/web/cypress/e2e/01..06`) — the Cypress
   binary is not installed and `cypress` is not in `package.json`; their coverage
   is now in Playwright/Vitest. Keep as a documented reference only.

---

## 6. Missing PA04 test cases (must be re-added)

Diff `PA04/test-cases template-v1.1.xlsx` (111 rows) vs
`PA05/test-cases template-v1.1-PA05.xlsx` (114 rows) found **6 PA04 cases absent from
PA05**:

| # | UC | TC | Test case | PA04 row |
| :--- | :--- | :--- | :--- | :--- |
| 1 | UC-A01 | TC02 | Suggest preset rules from a regulation PDF document | PA04 r4 |
| 2 | UC-A04 | TC01 | Split field instructions into automatic rules and semantic criteria and approve | PA04 r21 |
| 3 | UC-A04 | TC02 | Retain non-deterministic qualitative requirement as semantic criterion | PA04 r22 |
| 4 | UC-A04 | TC03 | Reject contradictory automatic rules (min_length > max_length) | PA04 r23 |
| 5 | UC-A04 | TC04 | Edit, add, and remove checklist requirements before approval | PA04 r24 |
| 6 | UC-A06 | TC07 | Handle concurrent autosave from two browser tabs on the same Draft | PA04 r39 |

Notes:

- PA05's `UC-A01 TC02` is a *different* case ("Presets where save buttons are not
  pressed are not saved (no autosave)"). Both must exist — restore the PDF case as
  e.g. `UC-A01 TC02a` (or renumber sequentially to 6 cases).
- The only PA04 case present in PA05's `UC-A06` list not in PA04 is the renumbered
  `TC08`/`TC09` UI cases; keep them.
- `test-cases template-v1.1-PA05.xlsx` in the repo root still contains the PDF TC02
  (it is a superseded copy) — do not use the root copy as the source of truth;
  PA05/ is authoritative.
- After re-adding, restore section header `Function 04: Define Verification Checklist`
  before the UC-A04 block.

---

## 7. Known gaps — tests that cannot pass until the feature exists

| Gap | Evidence in code | Affected TCs |
| :--- | :--- | :--- |
| **UC-A04 checklist not implemented** — only `DocumentTemplate.checklist_approved` column + migration; no API, no UI; routes `/app/forms/checklist`, `/app/forms/finalize` redirect to `/app/forms` | `apps/api/app/core/models/templates.py:128`, `apps/web/src/app/AppShell.tsx:225` | UC-A04 TC01–TC05 |
| **UC-A07 Check Content has no dedicated flow** — deterministic validation runs on every draft view/export/submit (`validate_draft`); semantic check exists as `POST /api/drafts/{id}/semantic-check` (LLM optional, cached, advisory), but no "Check Content" button and no approved-checklist branch | `apps/api/app/modules/validation/service.py`, `apps/api/app/modules/drafts/router.py:125`, `apps/web/src/features/document-filling/DraftEditorPage.tsx` (`Kiểm tra ngữ nghĩa (AI)`) | UC-A07 TC01–TC05 (TC04 blocked) |
| **UC-A08 Correction Suggestions not implemented** — dead type `CorrectionSuggestion` in `apps/web/src/features/document-validation/model.ts`; no endpoint, no UI | `apps/web/src/features/document-validation/model.ts:14` | UC-A08 TC01–TC05 |
| **UC-A01 TC02 regulation-PDF import not implemented** — `PresetImportPage` accepts `.docx` only; `POST /api/presets/import` validates `.docx` | `apps/web/src/features/presets/PresetImportPage.tsx`, `apps/api/app/modules/presets/router.py:152` | UC-A01 TC02 |
| **File attachments missing** — no 7th field type (`TemplateFieldType` = 6 values), no attachment endpoint, no "Chọn tệp tin" in the form page | `apps/api/app/contracts/templates.py:15` | (new feature, no TC yet) |
| **Offline sync is timer/back-off based, not `navigator.onLine`** — no online/offline listener; retries via 750 ms autosave + backoff | `apps/web/src/features/document-filling/DraftEditorPage.tsx:206`, `state.ts` | UC-A06 TC04, UC-A09 TC04, UC-B04 TC04, UC-B06 TC04, UC-B07 TC04 |
| **UI label drift** — test steps say "Save Template" / "Import Preset" / "Export > PDF" while UI says "Xuất bản Mẫu biểu" / "Import preset từ DOCX mẫu" / "Tải PDF bản cuối" | `TemplateImportPage.tsx`, `DraftEditorPage.tsx` | many |
| **Frontend suite has 6 failing tests on the current branch** | `npm test`: 4 files failed, 6 tests failed (TaskDetailPage cancel/refuse message; SubmitAssignmentAction status role) | CI gate |

---

## 8. Environments and tools

Unchanged from v1.0 plus:

| Item | Version / config |
| :--- | :--- |
| Backend | Python 3.12, FastAPI, SQLAlchemy 2, Alembic; `.venv` in `apps/api` |
| Database | PostgreSQL 16 `docfill` (dev), throwaway schema per test; E2E uses `docfill_e2e` on 55432 |
| Renderer | Gotenberg 8.40 `renderer` on :3100 (DEC-022) or LibreOffice headless |
| Frontend | Node 22, Vite, React 19, TypeScript 5.9 |
| Test tooling | pytest 9.2, Vitest 5.1, Playwright 1.65, Locust 2.48 |
| Browser | Chromium via Playwright (`npx playwright install chromium`) |

Commands:

```bash
# CI gate
cd apps/api && ruff check . && mypy . && pytest
cd apps/web && npm run typecheck && npm run lint && npm test && npm run build

# E2E (local, throwaway DB)
cd apps/web && npm run e2e

# Stress matrix
apps/api/.venv/bin/python perf/run_perf.py --matrix --duration 15s --label pa05
```

---

## 9. Risks and mitigations

| Risk | Mitigation |
| :--- | :--- |
| Offline cases not reproducible (no `online` listener) | Document as "timer-based retry" in TC steps; change expected results to observable retry behavior |
| Timeline: 3 UCs unimplemented (A04/A07/A08) | Keep TCs authored, mark `Blocked`; do not mark Pass; log in Issues/Decisions |
| Stale workbook references (renamed test file) | Fix W5; add the automation-annotation column W7 |
| E2E not in CI | Add Playwright job (§5.5) |
| Frontend suite red | Fix the 6 failing tests before release sign-off |

---

## 10. Test deliverables

- This test plan (`docs/test/PA05_TEST_PLAN.md`, and the exported `PA04/TestPlan.docx`
  → `PA05/TestPlan.docx` once approved).
- Test-case suite `PA05/test-cases template-v1.1-PA05.xlsx` (with W1–W8 applied).
- Test report `PA05/test-report template-v1.1 (2).xlsx` (summary + 11 defects:
  B001–B011).
- Concurrency report `perf/PERF_REPORT.md`.
- Review/verification notes `docs/test/PA05_TEST_STATUS_AND_UI_VERIFICATION.md`.

---

## 11. Revision history

| Date | Version | Description | Author |
| :--- | :--- | :--- | :--- |
| 29/11/2026 | 1.0 | First version | All group members |
| 27/12/2026 | 1.1 | Re-baseline scope to PA05: restore 6 PA04 cases, automation layers L1–L5, Locust harness, E2E CI proposal, implemented-vs-gap feature table, stale-reference repair list | Test team |
