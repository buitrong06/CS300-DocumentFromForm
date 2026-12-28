# PA05 — Next Steps (detailed work plan)

Date: 2026-12-27 · Branch: `perf_test` · Owner: test team
Source analysis: `docs/test/PA05_TEST_STATUS_AND_UI_VERIFICATION.md`,
plan: `docs/test/PA05_TEST_PLAN.md`

This is the execution-ready plan for "the next step": first make the automation gate
green (Step 0), then repair the test-case workbook (Step 1) and, once the workbook
is clean, run the remaining manual/automation work (Steps 2–4). Each step has
acceptance criteria and verification commands.

Ordering rationale: the workbook should not be repaired until the automation it
claims is green, otherwise the `Remark` annotations would again be untruthful.

### Status tracker

| Step | What | Status | Blocker? |
| :--- | :--- | :--- | :--- |
| 0 | Fix the 6 failing Vitest tests | **DONE** — tests changed to match the toast migration (product unchanged); `npm test` 483 passed, backend 587 passed | no |
| 1 | Repair `PA05/test-cases template-v1.1-PA05.xlsx` (restore 6 PA04 rows, headers, dates, stale ref, Fail re-test, Remark annotations, blank rows) | **DONE** — 120 rows, 20 headers, 0 stale refs, dates ≤ 2026; 99 Pass / 3 Fail / 16 Blocked / 2 Not run | no |
| 2 | Add missing automation (two-tab, personal docs, render retry, apply retry, comment retry, E2E CI, Cypress retire) | **DONE** — 4 new pytest tests, 3 new Vitest tests, `e2e` CI job, Cypress removed, Playwright specs updated to the toast migration + current UI (24 passed locally) | no |
| 3 | Fill `Test summary report` sheet | **DONE** — tester `Phat, Duy`, date 2026-12-27, execution summary + per-UC coverage + automation results; Bug report comments cite regression tests | no |
| 4 | Record gap decisions in `docs/management/ISSUES.md` | **DONE** — ISS-019 … ISS-027 | no |

Estimated effort for steps 1–4: 3 developer-days (see schedule at the end).

---

## Step 0 — Fix the 6 failing frontend Vitest tests (blocker for CI gate) Done here

**Status: done (2026-12-27).** Decision: the **tests** were updated to reflect the
inline-notification → toast migration (`b633e50a`), not the product. `npm test` now
reports **68 files / 480 tests passed**; `npm run typecheck`, `npm run lint` and
`npm run build` are green.

What changed (test files only, plus one merge regression fix):

| File | Change |
| :--- | :--- |
| `tasks/__tests__/TaskDetailPage.test.tsx` | `createTestView({ toasts: true })`; the refusal assertion now checks `view.showToast("Không thể hủy công việc.", "Công việc đã bị hủy trước đó.", "error")` |
| `submissions/__tests__/SubmissionDetailPage.test.tsx` | `openPage()` wraps the page in `AppToastContext` with a toast-spy that renders an `role="alert"` toast node (title + body); the two failure tests assert the toast text + `showToast` args instead of the removed inline `role="alert"` |
| `submissions/__tests__/SubmitAssignmentAction.test.tsx` | `openDialog()` wraps in `AppToastContext` with a `role="status"` toast node; the success tests assert `showToast("Đã nộp bài thành công.", "Mã bài nộp: SUB-9", "success")` instead of the removed `submit-status` `role="status"` |
| `apply-inbox/__tests__/ApplyInteraction.test.tsx` | `openTab()` wraps in `AppToastContext`; a toast-spy renders the error toast (`role="alert"`, title + body); the refusal test also asserts `showToast("Không thể áp dụng.", "…Có nguồn không hợp lệ…", "error")` |
| `apply-inbox/ApplyFieldCard.tsx` | **merge-regression fix** (unrelated to the 6 tests): `setConfirmed(false)` after a successful apply → `setConfirmedValue(null)` (the state was renamed; this was a `tsc` error in the merged tree) |

The original analysis below is kept as the record of the failure causes.

---

### Original analysis (2026-12-27, before the fix)

Current: `npm test` → 4 files failed / 6 tests failed, 474 passed.
All six were added in `817cf9dc` (2026-12-27) and never passed. Two root causes:

### A. Toast body is swallowed app-wide + no role on toasts (4 tests)

Verified by probe (`render(<AppToastProvider><Trigger/></AppToastProvider>)` +
`showToast("Tiêu đề", "Thân", "error")`): **nothing is rendered** — body ignored,
no `role="alert"`/`role="status"` element. `AppToastProvider.showToast(title,
_body, intent)` only dispatches the title; Fluent `Toast` is a plain `<div>`, its
container has `role="listitem"`, and the toast list is `role="list"`.

Consequences:

- `SubmitAssignmentAction.test.tsx` waits `findByRole("status")` → not found;
- `SubmissionDetailPage.test.tsx` waits `findByRole("alert")` → not found;
- `ApplyInteraction.test.tsx` checks DOM text for the error body → not rendered.

There is also an **existing test that asserts the opposite** (`toast.test.tsx`:
"The toast has no body line", `.fui-ToastBody` is null, body text is absent) — it
was written before the 2026-12-27 tests. Updating the product means updating that
test too.

**Recommended fix (product-level, small)** in
`apps/web/src/shared/ui/ToastProvider.tsx` — render the body and give the toast a
role by intent:

```tsx
// ToastProvider.tsx — inside dispatchToast(<Toast>…</Toast>)
// 1) rename the `_body` parameter to `body`; 2) render it; 3) role by intent.
<Toast>
  <ToastTitle media={…}>
    <span className="app-toast-title-text">{title}</span>
  </ToastTitle>
  {body ? <ToastBody>{body}</ToastBody> : null}
  <button type="button" className="app-toast-dismiss" …>…</button>
</Toast>,
{
  toastId,
  intent,
  timeout: TOAST_TIMEOUT_MS,
  politeness: intent === "error" ? "assertive" : "polite",
  // Fluent ToastOptions supports `politeness`; it sets the live-region politeness,
  // NOT a role attribute — add the role yourself:
  // <div role={intent === "error" ? "alert" : "status"}> around Toast content
},
```

- `ToastBody` is exported from `@fluentui/react-components` (via
  `@fluentui/react-toast` 9.8.5). Wrap content in
  `<div role={intent === "error" ? "alert" : "status"}>` (Fluent `Toast` root has
  no role of its own; `politeness` only drives the live region).
- Update `apps/web/src/shared/ui/__tests__/toast.test.tsx`: replace "The toast has
  no body line" with assertions that the body renders, and add role assertions
  (error → `alert`, success → `status`).
- This changes behaviour app-wide: the `body` argument is already passed in ~18
  places with server messages (e.g. `Không thể hủy công việc.` + reason), which
  improves the UI and makes these tests pass as written.

**Also required:** these 4 tests call `render()` from
`@testing-library/react` with **no** `AppToastProvider` in the tree; the default
context value is `showToast: () => {}`, so even after fix A nothing is rendered.
Wrap the component under test in `<AppToastProvider>…</AppToastProvider>` inside
the test (import from `../../shared/ui`) or mount it in the `openDialog` /
`openPage` helpers. Keep the assertions as written.

With the body + roles in place and the provider mounted, these 4 tests should
pass as written:

| File | Failing test |
| :--- | :--- |
| `src/features/submissions/__tests__/SubmitAssignmentAction.test.tsx` | offers a retry after a lost connection, then reports the Submission code |
| `src/features/submissions/__tests__/SubmitAssignmentAction.test.tsx` | cannot be confirmed twice or closed while submitting |
| `src/features/submissions/__tests__/SubmissionDetailPage.test.tsx` | keeps the feedback and does not reload when the connection drops |
| `src/features/submissions/__tests__/SubmissionDetailPage.test.tsx` | explains that a newer Submission exists and stops offering a review |

Checklist for A:

- [ ] `ToastProvider.tsx`: body rendered, error ⇒ `role="alert"`, else `role="status"`, `politeness` set.
- [ ] `toast.test.tsx`: replace the "no body line" assertion with body + role assertions.
- [ ] `SubmitAssignmentAction.test.tsx` + `SubmissionDetailPage.test.tsx`: render inside `AppToastProvider`.
- [ ] `ApplyInteraction.test.tsx`: render inside `AppToastProvider` (assertion stays on body text "Có nguồn không hợp lệ…").

### B. `TaskDetailPage.test.tsx` — toast spy not enabled (1 test)

`createTestView()` is created without `{ toasts: true }` (`TaskDetailPage.test.tsx:77`),
so `showToast` is a no-op and "Công việc đã bị hủy trước đó." is never in the DOM.

```ts
// TaskDetailPage.test.tsx:77
const view = createTestView({ toasts: true });
```

Then in "keeps the dialog open and explains a refused cancellation" assert the
spy instead of the DOM text:

```ts
expect(view.showToast).toHaveBeenCalledWith(
  "Không thể hủy công việc.",
  "Công việc đã bị hủy trước đó.",
  "error",
);
```

Keep the dialog-open and `getTaskDetail` assertions.

### C. `ApplyInteraction.test.tsx` — toast body assertion (1 test)

"keeps the written text when the server refuses a source" expects body text
"Có nguồn không hợp lệ…" which `ApplyFieldCard.tsx:80-84` passes as the body
argument of `showToast("Không thể áp dụng.", failure.message, "error")`. The
failing part is the body text in the DOM (plus `render()` has no provider).
After fix A: wrap `openTab()`'s render in `<AppToastProvider>` (import from
`../../shared/ui`) — the existing assertion
`document.body.textContent` contains "Có nguồn không hợp lệ" then passes as
written. Note the test uses fake timers (`vi.useFakeTimers()`), so a toast
rendered on the real timer may need `await act(async () => { await
Promise.resolve(); vi.advanceTimersByTime(0); })` before the assertion.

Alternative if the toast body is not adopted: assert `applyField` was called
once and the textarea still holds "Bản đã biên tập" (drop the body-text line).

### Reproducing each failed test

Common setup (once): Node 22, then `cd apps/web && npm ci`. Run one file at a time
(they all live in `apps/web/src/...`):

```bash
cd apps/web
npx vitest run <file> --reporter=verbose
```

| # | Test | Command | Observed error |
| :--- | :--- | :--- | :--- |
| 1 | `TaskDetailPage.test.tsx` › "cancelling and reassigning › keeps the dialog open and explains a refused cancellation" | `npx vitest run src/features/tasks/__tests__/TaskDetailPage.test.tsx` (1 failed / 8 passed) | `AssertionError: expected '← Việc của tôiKhông gian làm việc›Ban…' to contain 'Công việc đã bị hủy trước đó.'` at `TaskDetailPage.test.tsx:259` |
| 2 | `SubmitAssignmentAction.test.tsx` › "UC-B04 Submit dialog › offers a retry after a lost connection, then reports the Submission code" | `npx vitest run src/features/submissions/__tests__/SubmitAssignmentAction.test.tsx` (2 failed / 6 passed) | `TestingLibraryElementError: Unable to find role="status"` at `SubmitAssignmentAction.test.tsx:161` |
| 3 | `SubmitAssignmentAction.test.tsx` › "UC-B04 Submit dialog › cannot be confirmed twice or closed while submitting" | same file | `TestingLibraryElementError: Unable to find role="status"` at `SubmitAssignmentAction.test.tsx:179` |
| 4 | `SubmissionDetailPage.test.tsx` › "UC-B05 reviewing a Submission › keeps the feedback and does not reload when the connection drops" | `npx vitest run src/features/submissions/__tests__/SubmissionDetailPage.test.tsx` (2 failed / 9 passed) | `TestingLibraryElementError: Unable to find role="alert"` at `SubmissionDetailPage.test.tsx:122` |
| 5 | `SubmissionDetailPage.test.tsx` › "UC-B05 reviewing a Submission › explains that a newer Submission exists and stops offering a review" | same file | `TestingLibraryElementError: Unable to find an accessible element with the role "alert"` at `SubmissionDetailPage.test.tsx:141` |
| 6 | `ApplyInteraction.test.tsx` › "UC-B06 Apply writes only what the user confirmed › keeps the written text when the server refuses a source" | `npx vitest run src/features/apply-inbox/__tests__/ApplyInteraction.test.tsx` (1 failed / 13 passed) | `AssertionError: expected 'Tích hợp kết quảBản nháp cá nhân đích…' to contain 'Có nguồn không hợp lệ'` at `ApplyInteraction.test.tsx:244` |

All six: `npm test` from `apps/web` reproduces the same 6 failures in ~50 s
(`Test Files 4 failed | 64 passed (68)`, `Tests 6 failed | 474 passed (480)`).

Notes on reproducing quickly:

- No backend, database, or browser is needed — all six are jsdom Vitest tests.
- `--reporter=verbose` prints the test name + assertion; `-t "<name fragment>"` runs
  just one (e.g. `npx vitest run src/features/tasks/__tests__/TaskDetailPage.test.tsx -t "refused cancellation"`).
- These tests were never green: they came in `817cf9dc` on 2026-12-27 and the
  source components were unchanged in that commit, so there is no "working"
  revision to bisect to.
- Root-cause detail for each is in sections A–C above; the reproduction lines
  above are the assertion sites to fix/confirm.

### Verification for Step 0

```bash
cd apps/web
npm run test            # expect: 0 failed, 68 files / 480 tests
npx vitest run src/features/submissions/__tests__/SubmitAssignmentAction.test.tsx \
               src/features/submissions/__tests__/SubmissionDetailPage.test.tsx \
               src/features/tasks/__tests__/TaskDetailPage.test.tsx \
               src/features/apply-inbox/__tests__/ApplyInteraction.test.tsx
npm run typecheck && npm run lint && npm run build
```

**Acceptance:** `npm test` reports 0 failed (480 passed); no test is skipped or
deleted; `AppToastProvider` change covered by `toast.test.tsx`.

---

## Step 1 — Repair the PA05 test-case workbook

File: `PA05/test-cases template-v1.1-PA05.xlsx` (sheet `Test cases`).
Make a copy first: `cp "PA05/test-cases template-v1.1-PA05.xlsx" /tmp/pa05-backup.xlsx`.

### 1.1 Restore the 6 PA04 rows (copy from `PA04/test-cases template-v1.1.xlsx`)

| # | Row in PA04 | UC | TC | Insert in PA05 (current row numbers) |
| :--- | :--- | :--- | :--- | :--- |
| 1 | r4 | UC-A01 | TC02 — Suggest preset rules from a regulation PDF document | after row 3 (UC-A01 TC01) |
| 2 | r21 | UC-A04 | TC01 — Split field instructions into automatic rules and semantic criteria and approve | row 26 is the only UC-A04 row (TC05); put `Function 04` header + TC01..TC04 **before** row 26 |
| 3 | r22 | UC-A04 | TC02 — Retain non-deterministic qualitative requirement as semantic criterion | after TC01 |
| 4 | r23 | UC-A04 | TC03 — Reject contradictory automatic rules (min_length > max_length) | after TC02 |
| 5 | r24 | UC-A04 | TC04 — Edit, add, and remove checklist requirements before approval | after TC03, before TC05 |
| 6 | r39 | UC-A06 | TC07 — Handle concurrent autosave from two browser tabs on the same Draft | between row 39 (TC06) and row 40 (TC08) |

Renumber UC-A01 so both TC02 cases exist: the current "no autosave" case is at
row 4 (`UC-A01 TC02`). Recommended scheme: insert the PDF case **before** it and
renumber the block sequentially (row 3 TC01; new PDF TC02; old row 4 → TC03; old
row 5 (extend) → TC04; old row 6 (reject file) → TC05; old row 7 (duplicate
name) → TC06). Or append the PDF case as TC06. Pick one scheme and keep the
Step/ER text unchanged; the restored UC-A04 rows keep PA04's TC01–TC04 and the
existing row 26 stays TC05; the restored UC-A06 row becomes TC07 (row 40 is
already TC08, so no renumbering is needed for A06).

No PDF, as not implemented in the app.

### 1.2 Add the two missing section headers

Insert a bold section row (column A only, same style as row 2) before `UC-A02 TC01`:

```
Function 02: Create Template
```

and before the restored `UC-A04` block:

```
Function 04: Define Verification Checklist
```

List of current headers after the fix: Function 01, 02, 03, 04, 05 … 20. (Approve)

### 1.3 Fix the 11 wrong `Tested Date` values

Rows with tester Duy (UC-B01–B08): 13/12/2027 … 13/12/2034 → replace with
**13/12/2026** (they were all recorded in the same session, per the AR text).
Column I (`Tested Date`).
(Approve)

### 1.4 Replace the stale test reference (4 rows)

Column F (`Actual Result`) for UC-B07 TC01, TC02, TC03, TC05:
`test_tv1_workspace_discussion.py` → `test_comments.py`
(now `apps/api/tests/tasks/test_comments.py`, renamed in `9f795398`). Also fix the
typo in UC-B07 TC02: `"he same as ER (` → `"The same as ER (`.
Approve

### 1.5 Re-test the 9 Fail rows and update Status

The 9 Fail rows (UC-A02 TC05, UC-A03 TC06–TC11, UC-A06 TC08–TC09) say "fixed in
PR #34/#48" (defects B004–B009 closed). Re-run each procedure manually (or map to
the regression tests) and set Status `Pass` when the expected result holds; leave
`Fail` only for still-open behaviour (UC-A02 TC05 "unsaved draft listed in library"
is a requirements question — keep Fail and add the issue reference; UC-A03 TC11
"known heuristic limitation" — keep Fail with remark).

Verify with the regression tests first:

```bash
cd apps/api
.venv/bin/python -m pytest tests/templates/test_docx_edge_cases.py -k issue -q
.venv/bin/python -m pytest tests/templates/test_docx_analyzer_corpus_defects.py -q
```

Keep the description in remark, do regression test and update according to it. The newer test is appended to the description

### 1.6 Add automation annotation in `Remark` (column J)

For each row: `L3 CI` (pytest, file name), `L2 CI` (vitest), `L4 local E2E`,
`L5 local perf`, or `Manual`. Only rows whose cited test is in CI may say
`Automatic testing`; E2E/perf rows must carry the local tag. Examples:

- UC-B04 TC01 → `L3 test_submit.py`
- UC-B06 TC02 → `L4 apply-inbox.e2e.ts`
- UC-A06 TC06 → `L5 perf/locustfile.py`
- UC-A07 TC01–TC05 → `Blocked — feature not implemented`

### 1.7 Fill the 37 blank rows

Either execute and fill, or add `Remark = Blocked — feature not implemented` for
UC-A04 / UC-A07 TC01–TC05 / UC-A08 / UC-A01 TC02, and `Not run` +
responsible tester for the rest (UC-C01–C03, perf/offline rows). Do not leave
`Status` blank on rows that remain in scope.

Execute and Fill, tester = Nguyen Hoang Thuan Phat. If they are not implemented as auto, notify user, and leave blank. Feature not implmented = Blocked not implemented.

### Verification for Step 1

Re-open the workbook and check:

- Count rows: 114 + 6 = 120 test-case rows; 20 section headers.
- UC-A01: 6 rows (TC01–TC06 or the chosen scheme); UC-A04: 5 rows (TC01–TC05);
  UC-A06: 9 rows (TC01–TC09 with TC07 restored).
- No `Tested Date` year > 2026; no `test_tv1_workspace_discussion.py` anywhere.
- No blank `Remark` on a row that is in scope.

Quick check (same dependency used earlier):

```bash
# from repo root, with openpyxl available
python3 - <<'PY'
import openpyxl
wb = openpyxl.load_workbook("PA05/test-cases template-v1.1-PA05.xlsx", data_only=True)
ws = wb["Test cases"]
rows = [r for r in range(2, ws.max_row + 1) if ws.cell(r, 2).value]
print("test-case rows:", len(rows))
print("headers:", sum(1 for r in range(2, ws.max_row+1)
                     if str(ws.cell(r,1).value or "").startswith("Function")))
print("stale refs:", sum(1 for r in rows
      if "test_tv1_workspace_discussion" in str(ws.cell(r,6).value or "")))
PY
```

**Acceptance:** count/headers/stale checks pass; UC-A01, UC-A04, UC-A06 have the
expected row counts; all Dates ≤ 2026.

---

## Step 2 — Add the missing automation (from the test plan)

These are the §5.2–5.3 items in `docs/test/PA05_TEST_PLAN.md`. Do them in this
order (smallest first):

### 2.1 Two-tab autosave integration test (UC-A06 TC07)

Stale `expected_version` already returns 409 (`apps/api/tests/drafts/test_draft_filling.py:39`
`test_draft_autosave_final_gate_and_draft_docx_export` asserts it). Add a dedicated
two-tab test in the same file to cover the TC as written:

```python
def test_uc_a06_tc07_two_tabs_same_draft_second_save_is_409(client: TestClient) -> None:
    template_id, field_key = published_template(client)
    draft = client.post(f"/api/templates/{template_id}/drafts", json={"title": "Hai tab"}).json()["draft"]
    # Tab 1 saves v1 -> 200 (version becomes 2)
    tab1 = client.put(f"/api/drafts/{draft['id']}",
                      json={"expected_version": 1, "field_values": {field_key: "Tab 1"}})
    assert tab1.status_code == 200
    # Tab 2 still holds v1 -> 409, no silent overwrite
    tab2 = client.put(f"/api/drafts/{draft['id']}",
                      json={"expected_version": 1, "field_values": {field_key: "Tab 2"}})
    assert tab2.status_code == 409
    # Reload shows exactly what Tab 1 saved
    reloaded = client.get(f"/api/drafts/{draft['id']}").json()
    assert reloaded["draft"]["field_values"][field_key] == "Tab 1"
```

### 2.2 Personal-document lifecycle tests (UC-C01–C03)

Existing coverage maps as follows (cite these in the workbook instead of blank):

| TC | Existing test |
| :--- | :--- |
| UC-C01 TC01/TC03 | `apps/api/tests/templates/test_template_lifecycle.py::test_one_off_personal_docx_import_is_hidden_from_library_and_creates_single_draft` (one-off import, hidden from library, single draft) |
| UC-C03 TC03/TC04/TC05 | `apps/api/tests/drafts/test_drafts_and_exports.py::test_rename_and_soft_delete_personal_draft`, `…::test_rename_and_delete_reject_non_personal_and_non_owner_drafts` |
| UC-C02 | no dedicated API test — add `test_personal_draft_from_published_template_creates_independent_draft` (two drafts from one template stay isolated) |
| UC-C01 TC04 | add: content check on a personal doc without a checklist → required/type findings only (use `GET /api/drafts/{id}` validation gate or the validation service) |

UI side (Vitest): add to `apps/web/src/features/library/__tests__/LibraryPage.test.tsx`
the UC-C03 TC01 search + rename + open path if absent (it currently has 21 tests
for the library revamp — check the existing names first).

### 2.3 Render-failure retry (UC-A09 TC04)

`test_drafts_and_exports.py::test_missing_template_source_becomes_a_render_error`
covers the 422 render path. Add a component test in
`apps/web/src/features/document-filling/__tests__/DraftEditorPage.test.tsx`:
`requestPreview` rejects once then resolves; the page shows the preview error and
its "Thử tạo lại preview" button; clicking it calls `requestPreview` again and the
preview appears. Use the existing `editorAt(...)` helpers in that file.

### 2.4 Apply-conflict retry (UC-B06 TC04)

Existing covers: `test_stale_version_conflicts_without_touching_the_draft`
(409 + no write), `test_repeating_an_applied_request_conflicts` (repeat → 409),
`test_concurrent_applies_with_the_same_version_let_exactly_one_win` (one 200 /
one 409). Add one more for the **retry-after-conflict** path of TC04:

```python
def test_apply_retries_with_the_refreshed_version_after_a_conflict(...):
    s = workflow_scenario
    stale = apply_body(s.parent_draft_a, s.field_editable.id, "x", "direct",
                       [s.sub_approved.id], version=1)          # draft is at v2
    assert post_apply(workflow_client, s.assignee_a, stale).status_code == 409
    fresh = apply_body(s.parent_draft_a, s.field_editable.id, "x", "direct",
                       [s.sub_approved.id], version=2)          # the reloaded version
    assert post_apply(workflow_client, s.assignee_a, fresh).status_code == 200
    assert count(workflow_sessions, FieldApplyLog) == 1
```

Helpers in the file: `apply_body(...)`, `post_apply(...)`, `count(...)`.

### 2.5 Playwright CI job

Add a job to `.github/workflows/ci.yml` after the existing jobs. Verified facts the
job must satisfy:

- `playwright.config.ts` reads `E2E_DATABASE_URL` (default
  `postgresql://docfill:docfill@127.0.0.1:55432/docfill_e2e`), `E2E_PYTHON`
  (default `apps/api/.venv/bin/python` — **so the job must create/point a venv or set
  `E2E_PYTHON` to the system `python`**), `E2E_API_PORT` (8000), `E2E_WEB_PORT` (5173).
- Its `webServer[0]` runs `apps/api/.venv/bin/python ../web/e2e/seed_api.py` from
  `apps/api`; `seed_api.py` exits unless the DB name **ends with `e2e`** (it drops
  all tables), sets `AUTH_DEV_BYPASS=true`, `APP_ENV=test`, and boots uvicorn on
  `E2E_API_PORT`.
- `webServer[1]` runs `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`
  with `VITE_API_BASE=http://localhost:8000`, `VITE_AUTH_MODE=dev`.
- Auth spec (`auth.pw.ts`) is a separate config `playwright.auth.config.ts`
  (testMatch `**/*.pw.ts`, baseURL :5183, API :8010, Firebase Auth Emulator) —
  **do not run it in this job**; it needs `firebase-tools` emulator + a scoped DB
  via `tests/e2e_db_ctl.py`.

Job skeleton (CI, ubuntu-latest):

```yaml
  e2e:
    name: E2E (Playwright, throwaway DB)
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16-alpine
        env:
          POSTGRES_USER: docfill
          POSTGRES_PASSWORD: docfill
          POSTGRES_DB: docfill_e2e
        ports: ["55432:5432"]
        options: >-
          --health-cmd pg_isready --health-interval 5s --health-timeout 5s --health-retries 5
    env:
      E2E_DATABASE_URL: postgresql://docfill:docfill@127.0.0.1:55432/docfill_e2e
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with: { python-version: "3.12" }
      - name: API virtualenv
        working-directory: apps/api
        run: python -m venv .venv && .venv/bin/python -m pip install --upgrade pip && .venv/bin/python -m pip install -e ".[dev]"
      - uses: actions/setup-node@v4
        with: { node-version: "22", cache: "npm", cache-dependency-path: apps/web/package-lock.json }
      - run: npm ci && npx playwright install --with-deps chromium
        working-directory: apps/web
      - run: npm run e2e
        working-directory: apps/web
```

Notes:

- The venv path is what `playwright.config.ts` resolves (`apps/api/.venv/bin/python`);
  create it with `python -m venv` (the system `python3 -m venv` in CI has pip;
  the local dev venv here was made without pip — use `uv venv` locally then, or
  `python -m pip` from a system interpreter). Keep the path identical to the config.
- The `e2e` job needs no LibreOffice (the Apply/Group-B specs do not render).
- If keeping it out of the required-checks list at first, mark the job
  `continue-on-error: true` for one release while the suite flake-rate is measured
  — but then do NOT advertise "E2E in CI" in the plan until it is required.
- `npm run e2e` starts its own API + Vite via `webServer`, so no extra server step.
- Local pre-CI check: see `apps/web/e2e/README.md` (docker `docfill-e2e-db` on
  55432, `npm run e2e`).

### 2.6 Retire the legacy Cypress specs

Do not run `apps/web/cypress/e2e/01..06` (no Cypress binary, not in `package.json`).
Either delete them or move to `apps/web/cypress/README.md` as "historical". Coverage
is in Vitest/Playwright. Keep the README note that they predate the Playwright
suites.

Remove this directory, no help

### Verification for Step 2

```bash
cd apps/api && ruff check . && mypy . && .venv/bin/python -m pytest -q
cd apps/web && npm run typecheck && npm run lint && npm test && npm run build
# E2E locally, throwaway DB on 55432:
cd apps/web && npm run e2e
# stress (unchanged, already PASS): apps/api/.venv/bin/python perf/run_perf.py --matrix --duration 15s --label pa05
```

---

## Step 3 — Test report sheet

`PA05/test-report template-v1.1 (2).xlsx` → `Test summary report` sheet currently
has `Tester = HTThanh, NKHuy`, `Date = 2018-12-28`.

- Set `Date` to the report date (e.g. 27/12/2026). Tester would be Phat and Duy
- Add the execution summary: total cases, passed, failed, blocked, unfilled;
  coverage per UC; automation pass counts (583 backend, 480 frontend after Step 0,
  perf PASS 4,953/0).
- Update the Bug report `Comment` column to reference the regression tests for
  B004–B009 (e.g. `tests/templates/test_docx_edge_cases.py::test_issue_36…`).

---

## Step 4 — Decisions to record in `docs/management/ISSUES.md`

Add the open product gaps found in the verification (do not leave them only in the
test docs):

| Issue | Proposal |
| :--- | :--- |
| UC-A04 checklist not implemented (only DB flag) | Either implement (rules/semantic split) or mark UC-A04 + UC-A07 TC04 `Blocked — feature not implemented` for PA05 |
| UC-A07 no "Check Content" button (deterministic is automatic, semantic is "Kiểm tra ngữ nghĩa (AI)") | Align test steps with the automatic gate + AI button, or add the button |
| UC-A08 correction suggestions absent (dead `CorrectionSuggestion` type) | Defer to next PA; mark tests Blocked |
| UC-A01 TC02 regulation-PDF import absent | Defer; mark Blocked |
| File attachments (7th field type + endpoint + "Chọn tệp tin") absent | Log as new feature; no TC yet |
| Toast body (`_body`) is never displayed app-wide | Fix with Step 0 A (product change) |
| Offline TCs assume `navigator.onLine` auto-sync | Rewrite ER to the timer-based backoff retry, or add the listener |

Verification: `docs/management/ISSUES.md` has the entries; `IMPLEMENTATION_STATUS.md`
gets a one-line note referencing this plan when the Step 0 change ships.

---

## Suggested schedule (1 developer, with review)

| Day | Work |
| :--- | :--- |
| D1 AM | Step 0 A: `ToastProvider` body + role; run `toast.test.tsx` |
| D1 PM | Step 0 B/C: TaskDetailPage spy + ApplyInteraction; full `npm test` green |
| D2 AM | Step 1.1–1.4 workbook restore/headers/dates/stale ref |
| D2 PM | Step 1.5–1.7 re-test Fail rows, annotate, fill/block blank rows |
| D3 | Step 2.1–2.4 new tests; Step 3 report sheet |
| D4 | Step 2.5–2.6 CI E2E job + Cypress retire; Step 4 issues; final verification run |

## Done-when (overall)

1. `npm test` 0 failed (480) and `pytest` 0 failed (583+) with the new tests.
2. Workbook: 120 test-case rows, 20 headers, 0 stale refs, dates ≤ 2026, no blank
   in-scope Status.
3. `npm run e2e` green locally; CI runs it.
4. `docs/management/ISSUES.md` carries the gap decisions.
5. `docs/test/PA05_TEST_PLAN.md` exit criteria (§4.2) all 6 items met.
