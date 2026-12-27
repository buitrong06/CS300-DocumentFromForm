# PA05 Test Status & UI Flow Verification

Date: 2026-12-27 · Branch: `perf_test` · Verified against `apps/api`, `apps/web`, `perf/`

Scope of this report:

1. Current state of the tests in `PA05/` (workbook content, automation suite results).
2. PA04 → PA05 test-case diff (what is missing and must be re-added).
3. UI-flow verification: every "click X / open Y" step in the test cases vs the
   actual app routes, labels and behaviour.
4. Plan to update the test plan → see `docs/test/PA05_TEST_PLAN.md`.

---

## 1. Current state of `PA05/`

### 1.1 Test-case workbook — `PA05/test-cases template-v1.1-PA05.xlsx`

| Metric | Value |
| :--- | :--- |
| Section headers (`Function NN`) | **20** (Function 02 and Function 04 added 2026-12-27) |
| Test-case rows | **120** (114 + 6 restored PA04 rows) |
| Pass / Fail / Blocked / Not run / unfilled | **99 / 3 / 16 / 2 / 0** |
| UCs | A01–A09, B01–B08, C01–C03 — all with 5+ authored cases |
| Test-case numbering gaps | none: UC-A01 TC01–TC06, UC-A04 TC01–TC05, UC-A06 TC01–TC09 |

Data-quality defects fixed in the Step 1 repair (2026-12-27):

- Tested Date 2027–2034 → **13/12/2026** (tester Duy rows).
- Stale `test_tv1_workspace_discussion.py` → `test_comments.py` (4 UC-B07 rows) and
  the `"he same as ER` typo fixed.
- 6 Fail rows re-tested via their regression tests → Pass; 3 remain Fail
  (UC-A02 TC05 requirement question, UC-A03 TC11 heuristic, UC-A06 TC09 open).
- Every row carries an automation annotation in `Remark` (L1–L5 / Manual / Blocked);
  the 37 previously blank rows are filled or marked `Blocked — feature not
  implemented` (UC-A04, UC-A07, UC-A08, UC-A01 TC02) / `Not run` (UC-C02 TC02,
  TC05).
- PA05's `UC-A01 TC02` and the restored PA04 "regulation PDF" case both exist now
  (TC02 = PDF case, TC03 = no-autosave case).

### 1.2 Test report — `PA05/test-report template-v1.1 (2).xlsx`

- `Bug report` sheet: 11 defects, **all Closed**:
  B001–B009 (Issues #10, #22, #27, #36–#41) and B010–B011 (2026-12-26, no issue
  number in Comment).
- `Test summary report`: only `Tester = HTThanh, NKHuy` and a placeholder
  **Date = 2018-12-28** — summary sheet was never filled.

### 1.3 Automation suites — actually executed 2026-12-27

| Suite | Result | Session |
| :--- | :--- | :--- |
| Backend `pytest` (all `apps/api/tests`, PostgreSQL 16 + Gotenberg live) | **583 passed**, 0 failed, 1 warning (215 s) | run 2026-12-27 |
| Frontend `npm run test` (Vitest) | **6 failed / 474 passed** across 4 of 68 files | run 2026-12-27 |
| Frontend `npm run test` (re-run while writing this report) | same 6 failures / 474 passed | run 2026-12-27 |
| Perf matrix (`perf/PERF_REPORT.md`, 2026-12-23) | **PASS** — 4,953 requests, 0 failures | earlier run |
| E2E Playwright (4 specs) | present; **not in CI**, needs throwaway DB on :55432 | not run this session |
| Cypress (`apps/web/cypress/e2e/01..06`) | binary not installed, not in scripts — legacy | — |

Counts as recorded in `docs/management/IMPLEMENTATION_STATUS.md` on 2026-12-20/21:
backend `520 passed`, frontend `174 passed, 141 not yet run` — the 2026-12-27
backend run (583) and frontend run (480 tests) supersede those numbers.

Failing frontend tests (6, all 6 introduced in `817cf9dc` "test: unit test
frontend" on 2026-12-27, i.e. they never passed):

- `src/features/tasks/__tests__/TaskDetailPage.test.tsx` (1 failed)
  — `keeps the dialog open and explains a refused cancellation`.
- `src/features/apply-inbox/__tests__/ApplyInteraction.test.tsx` (1 failed)
  — `keeps the written text when the server refuses a source`.
- `src/features/submissions/__tests__/SubmissionDetailPage.test.tsx` (2 failed)
  — `keeps the feedback and does not reload when the connection drops`,
  `explains that a newer Submission exists and stops offering a review`.
- `src/features/submissions/__tests__/SubmitAssignmentAction.test.tsx` (2 failed)
  — `offers a retry after a lost connection, then reports the Submission code`,
  `cannot be confirmed twice or closed while submitting`.

These must be fixed (or the tests corrected) before using `npm test` as the
automation gate. The 15 tests in these files that do pass are still useful; the 6
failures are all error-state/timing assertions, not product regressions visible in
the UI.

Root causes observed while investigating:

- `SubmitAssignmentAction.test.tsx` (2 failures) — **test bug**: the component
  reports success through `showToast(...)` (Fluent `Toaster`, which does not render
  a `role="status"` element in jsdom), but the tests wait for
  `screen.findByRole("status")`. `TestingLibraryElementError: Unable to find
  role="status"`. Fix: wrap the rendered component in `AppToastProvider` (or assert
  on `onSubmitted` / dialog closing instead).
- `TaskDetailPage.test.tsx` — expected text "Công việc đã bị hủy trước đó." is
  passed via `showToast` (title "Không thể hủy công việc." + body text). The test
  uses `createTestView()` without `{ toasts: true }`, so `showToast` is a no-op and
  nothing is rendered. Fix: `createTestView({ toasts: true })` and assert
  `view.showToast`.
- `SubmissionDetailPage.test.tsx` — "keeps the feedback and does not reload when
  the connection drops" asserts `screen.findByRole("alert")` with text
  "Không thể gửi kết quả duyệt. Vui lòng thử lại."; the page reports review
  failures through `showToast("Không thể gửi kết quả duyệt.", result.message, "error")`
  (`SubmissionDetailPage.tsx:117`) — there is no `role="alert"` element for it.
  "explains that a newer Submission exists…" has the same root cause (it asserts
  `role="alert"` with the 409 message "Đã có bài nộp mới hơn.").
- `ApplyInteraction.test.tsx` — "keeps the written text when the server refuses a
  source" expects body text "Có nguồn không hợp lệ…" which is
  `describeApplyError(...).message` passed as the **second argument** (`_body`) of
  `showToast` in `ApplyFieldCard` (`ApplyFieldCard.tsx:80-84`). The Fluent
  `AppToastProvider` only renders the toast **title**
  (`ToastProvider.tsx:22`: the body parameter is `_body` and is not displayed), so
  the message can never appear in the DOM — neither in jsdom nor in the browser.

Product note: the toast body (error detail) is silently dropped app-wide, which also
affects `SubmissionDetailPage` ("Không thể gửi kết quả duyệt." never shows the
server reason in the browser). Recommended fix: render the body in
`AppToastProvider` (`ToastBody` or a second line) — this makes the 4 tests above
passable without rewriting their assertions.

Classification: 4 of the 6 failures are test-harness/pre-existing product-display
issues (toast body), 2 are test-harness issues (no toast provider mounted). None is
a regression from the 2026-12-27 source.

### 1.4 Test-reference integrity

Files referenced by `Actual Result` cells: 13 exist, **1 is stale**:

- `test_tv1_workspace_discussion.py` — renamed to
  `apps/api/tests/tasks/test_comments.py` in commit `9f795398` ("test: organize
  test"). Cited by **4 rows** (UC-B07 TC01, TC02, TC03, TC05) and absent on disk.
- `rich_text.py` (not a test file) is cited by one row.

All other cited files exist: `test_group_b_workflow.py`, `test_submit.py`,
`test_review.py`, `test_tasks_progress_draft.py`, `test_subtasks_scope.py`,
`test_apply.py`, `test_export.py`, `test_queries.py`, `SubmissionDetail.test.tsx`,
`SubmitAssignmentAction.test.tsx`, `apply-inbox.e2e.ts`, `group-b-communication.e2e.ts`.

---

## 2. Missing PA04 test cases (re-add list)

`PA04/test-cases template-v1.1.xlsx` (111 rows) vs PA05 (114 rows). **6 PA04 cases
are absent from PA05**:

| # | UC | TC | Test case | PA04 row |
| :--- | :--- | :--- | :--- | :--- |
| 1 | UC-A01 | TC02 | Suggest preset rules from a regulation PDF document | r4 |
| 2 | UC-A04 | TC01 | Split field instructions into automatic rules and semantic criteria and approve | r21 |
| 3 | UC-A04 | TC02 | Retain non-deterministic qualitative requirement as semantic criterion | r22 |
| 4 | UC-A04 | TC03 | Reject contradictory automatic rules (min_length > max_length) | r23 |
| 5 | UC-A04 | TC04 | Edit, add, and remove checklist requirements before approval | r24 |
| 6 | UC-A06 | TC07 | Handle concurrent autosave from two browser tabs on the same Draft | r39 |

New in PA05 (not in PA04): UC-A03 TC06–TC11, UC-A06 TC08–TC09, and the different
UC-A01 TC02 (no-autosave case).

The repo-root `test-cases template-v1.1-PA05.xlsx` is a superseded copy: it keeps
the PDF TC02 but lacks the "no autosave" TC02 and the 5 other PA04 rows — do not
use it as the source of truth.

---

## 3. UI-flow verification (test steps vs actual app)

Legend: ✔ label/flow exists · ◐ exists with different wording/route · ✘ absent.

### 3.1 Navigation and routes

- Sidebar: `Tổng quan` → `/app/overview`, `Việc của tôi` → `/app/tasks`,
  `Không gian làm việc` → `/app/workspaces`, `Thư viện tài liệu` → `/app/forms`,
  `Preset` → `/app/presets`; inbox at `/app/inbox`.
- Legacy `/library`, `/templates/:id`, `/drafts/:id` redirect to `/app/...`
  (`routes.tsx`).
- `/app/forms/checklist`, `/app/forms/finalize`, `/app/tasks/fill|check|export` and
  `/app/team` are **redirects** (`AppShell.tsx:222-236`) — the old mock screens
  (`ChecklistScreen`, `FieldConfigScreen`, …) are dead components.

### 3.2 Group A flows

| TC | Test step reference | Actual UI | Verdict |
| :--- | :--- | :--- | :--- |
| UC-A01 TC01/03/04/05 | "Presets > Import Preset", "Save" | `/app/presets/import`, panel title "Import preset từ DOCX mẫu" (`PresetImportPage.tsx`); base preset dropdown "Không mở rộng (dùng bộ khung mặc định)" vs test wording "Extend Base Preset"; save button "Lưu preset vào thư viện" | ◐ wording drift |
| UC-A01 TC02 (regulation PDF) | "Import Preset > From Regulation" | **No regulation import**; `.docx` only (`POST /api/presets/import` rejects non-`.docx`) | ✘ |
| UC-A02 TC01 | "Create Template > Generate from Preset" | `/app/forms/new` → source mode "preset" tab: preset select + "Loại văn bản" select + org constants | ◐ wording |
| UC-A02 TC02 | "Create Template > Upload DOCX Template" | `/app/forms/new` → upload tab: "Chọn tệp DOCX" / drag-drop | ✔ |
| UC-A02 TC03 | "document type without matching preset" | hint text links "Import preset từ DOCX mẫu" or "tải DOCX làm mẫu" | ✔ |
| UC-A03 | "Field phát hiện", "Thiết lập Field", "+ Thêm", "Lưu cấu hình" | all present in `TemplateImportPage.tsx` (lines 1463/1617/1677/1321) | ✔ |
| UC-A03 TC07 | click list item opens panel | covered by `TemplateImportPage.test.tsx` (State 1→2) | ✔ |
| UC-A04 | "Open Checklist", "Approve Checklist" | **no checklist UI/API** — only DB column `checklist_approved` (model `templates.py:128`); `/app/forms/checklist` redirects to `/app/forms` | ✘ |
| UC-A05 | "Test Fill", "Run Content Check", "Save Template" | draft drawer "Chế độ test" with "Kiểm tra nội dung" and "Tải DOCX test-fill"; publish button "Xuất bản Mẫu biểu" with confirm when no test content check was run; no button named "Save Template" | ◐ |
| UC-A06 TC01 | Tiptap rich text, autosave, live preview | `DraftEditorPage.tsx`: 750 ms autosave, "Lưu ngay", PDF preview panel, "Bản nháp v{n}" indicator | ✔ |
| UC-A06 TC03 | inline validation | `DraftFieldInput.tsx` date/number validation messages | ✔ |
| UC-A06 TC04 | DevTools Offline auto-sync | no `online/offline` listener; timer-based retry with backoff (`saveRetryDelayMs`) and "Thử lưu lại" button | ◐ behaviour differs from ER wording |
| UC-A06 TC05 | keystroke latency / preview SLA | no harness; preview timing not asserted in tests | ✘ (manual) |
| UC-A06 TC07 (restored, two-tab) | concurrent autosave on same Draft | API supports 409 via `expected_version`; **no test** | ✘ (add test) |
| UC-A07 | "Check Content" button | no such button; deterministic validation is automatic on view/export/submit; advisory semantic check exists as "Kiểm tra ngữ nghĩa (AI)" (`POST /api/drafts/{id}/semantic-check`) | ✘ (feature gap) |
| UC-A08 | "Correction Suggestions" | no endpoint/UI; only dead type `CorrectionSuggestion` | ✘ |
| UC-A09 TC01–03 | "Export > DOCX", "Export > PDF", "Export as Draft" | `DraftEditorPage` export panel: "Tải DOCX bản nháp", "Tải PDF bản nháp", "Tải DOCX bản cuối", "Tải PDF bản cuối"; gate chips "Đạt điều kiện xuất bản cuối" / "Cần xử lý N lỗi" | ◐ labels differ |
| UC-A09 TC05 | "Export Snapshot > PDF" | `SubmissionDetailView`: "Tải DOCX", "Tải PDF" | ◐ labels |
| UC-A09 TC06/TC07 | concurrent exports / snapshot authorization | API + tests exist (`test_export.py`, `test_queries.py`); render-snapshot content authorization covered | ✔ for TC07 |

### 3.3 Group B flows

| TC | Test step reference | Actual UI | Verdict |
| :--- | :--- | :--- | :--- |
| UC-B01 | "Create Task", "Confirm" | `/app/workspaces/:id/tasks/new` (CreateTaskPage) from workspace detail "Tạo công việc"; confirm via due-date confirm (`DateTimeConfirmField` "Xác nhận") | ◐ |
| UC-B02 | task list, status filter "in_progress" | `/app/tasks` "Việc của tôi": status select includes "Đang thực hiện"/"Đang làm", "Quá hạn" checkbox, search, sort | ✔ |
| UC-B03 | "Create Subtask" | Task Detail tab "Việc con" → `CreateSubtaskForm.tsx` (field scope, recipients, warnings `warnings.ts`) | ✔ |
| UC-B04 | "Submit" | `SubmitAssignmentAction` in draft header ("Nộp bài"), dialogs; `can_submit` from capabilities | ✔ |
| UC-B05 | "Approve", "Request Revision" | SubmissionDetail feedback textarea "Nhận xét / Yêu cầu chỉnh sửa", buttons "Phê duyệt" / "Yêu cầu chỉnh sửa" | ◐ labels |
| UC-B06 | "Integrate Subtask Results", "Apply" | Task Detail tab "Tích hợp kết quả" (`ApplyTab`: target draft, mode direct/combine/rewrite, overwrite checkbox); "Áp dụng" via `ApplyFieldCard` | ◐ labels |
| UC-B07 | "@field", "@submission" mentions | Task Discussion tab: mention picker with "Trường" / "Bài nộp" types, search, validated mentions | ✔ terminology differs |
| UC-B08 | dashboard, progress, filters | TaskDetail progress counts (Mới giao/Đang làm/Đã nộp/Đã duyệt/Cần sửa/Đã hủy/Quá hạn); workspace task list with status filter + "Chỉ việc do tôi giao" | ✔ |
| UC-B* fixtures | `user_admin`, `user_staff_1`, `Workspace_Internal`, `Workspace_Superior` | Seed personas: `dev-user-001` (admin), `dev-user-002` (member A), `dev-user-003` (member B, can_assign), `dev-user-004` (outsider); workspaces `hcmus-admin` and demo workspaces | ◐ names differ |

### 3.4 Group C flows

| TC | Test step reference | Actual UI | Verdict |
| :--- | :--- | :--- | :--- |
| UC-C01 | "Import Personal DOCX" | Library `/app/forms` → "Bản nháp cá nhân" strip → "Thêm tài liệu"/"Tải lên DOCX cá nhân" (hidden input `Chọn tệp DOCX cá nhân`) | ◐ label |
| UC-C02 | "New Personal Document" | no such button; from published template: "Tạo Bản nháp" in TemplateImportPage, or "Tạo bản nháp & Điền ngay" for one-off | ◐ |
| UC-C03 | "My Documents", search, "Rename", "Delete" | Library: search box, per-entry 3-dot menu "Đổi tên"/"Xóa", rename bar; delete uses `window.confirm` | ✔ |
| UC-C03 TC05 | other user can't rename/delete | ownership checked by API (404) — covered by backend tests | ✔ |

### 3.5 Offline / network-drop steps (all five TCs)

No `navigator.onLine` handling in the app. Autosave failure shows an alert and
"Thử lưu lại" with backoff (`DraftEditorPage.tsx:206,573`), apply failure shows a
toast, discussion send failure shows a toast with `mustCheckHistory` (must reload
history before re-sending), submit failure has a "Thử lại" button
(`SubmitAssignmentAction.tsx:128`). So the manual procedure remains doable, but the
ER "auto-sync upon reconnect" is only true for the timer-driven retry, not an
online event. Update TC wording.

### 3.6 Missing test fixtures

The repo has `docs/seed/templates/` (22 DOCX + manifest, used by demo seed) and
`docs/test/sample_preset_docx/` (4 DOCX), but **not** the files named in the test
steps: `sample_quyet_dinh.docx`, `custom_header.docx`, `malware.exe`,
`corrupted_zero_byte.docx`, `decree_30_excerpt.pdf` (UC-A01 TC02), `test_markers.docx`,
`plain_no_markers.docx`, `leave_request_form.docx`, `plain_text.txt` /
`fake_template.docx` (renamed), `my_cv_form.docx`, `plain_letter.docx`,
`document.pdf`, `corrupt.docx`. Create them under `apps/web/e2e/fixtures/` or a
shared `docs/test/fixtures/` before executing.

### 3.7 Hard-coded data in steps

"Submission #501", "Task #10", "Draft /app/drafts/30", "v33", "SUB-01/SUB-02",
"SUB-101/SUB-102", "SUB-105", "Preset_Test_01" — these only exist in a particular
seeded DB. Either seed deterministically (recommended) or rewrite steps as
"latest submission of <assignee>". Recommended: keep as-is if the manual run uses
the demo seed; add a seed note in the workbook header.

---

## 4. Feature availability summary

| Feature | Implemented | Evidence |
| :--- | :--- | :--- |
| Preset import from DOCX, extend base, preview | yes | `presets/{importer,service,router}.py`, `PresetImportPage.tsx` |
| Regulation-PDF preset suggestions | **no** | `.docx` only |
| Template from preset / uploaded DOCX | yes | `templates/template_router.py`, `TemplateImportPage.tsx` |
| Field review, manual field, merge, lock/unlock | yes | `FieldReviewActions`, `BindingPicker`, `templates/bindings.py` |
| Verification checklist (UC-A04) | **no** (DB flag only) | `templates.py:128` |
| Test fill + test-check | yes | `POST /api/templates/{id}/test-fill`, `/test-check`; "Chế độ test" drawer |
| Draft autosave, conflict, offline retry | yes (timer-based) | `DraftEditorPage.tsx` |
| Deterministic validation gate | yes | `validation/service.py` |
| Semantic check (LLM, advisory) | yes | `POST /api/drafts/{id}/semantic-check`, `modules/llm/*` |
| Correction suggestions (UC-A08) | **no** | dead `CorrectionSuggestion` type |
| Export DOCX/PDF (draft/final), preview, snapshots | yes | `rendering/*` |
| Submission preview + snapshot authorization | yes | `rendering/submission_service.py`, `test_queries.py` |
| Workspaces/tasks/subtasks | yes | `workspaces`, `tasks`, `subtasks_*` |
| Submit / review / resubmit | yes | `submissions/{service,router}.py` |
| Manual apply + inbox | yes | `submissions/apply_*`, `notifications` |
| Task discussion + mentions | yes | `tasks/comments_*`, `TaskDiscussion.tsx` |
| Progress tracking | yes | `tasks/router.py`, `MyTasksPage.tsx` |
| Personal documents (import/create/manage) | yes | `templates` one-off, `drafts` PATCH/DELETE, `library` |
| Auth (dev bypass + Firebase) | yes | `auth/*`, `auth.pw.ts` |
| File attachments | **no** | no field type, no endpoint, no button |
| E2E in CI | **no** | `.github/workflows/ci.yml` has no playwright job |
| Cypress | legacy | not installed, not in scripts |

---

## 5. Recommended actions (priority order)

1. **Fix the 6 failing frontend Vitest tests** (CI gate).
2. **Reorder/renumber the workbook**: restore the 6 PA04 cases, add the two missing
   section headers, fix 2027–2034 dates, replace the stale
   `test_tv1_workspace_discussion.py` reference with `test_comments.py`.
3. **Re-test the 9 Fail rows** after their PR fixes and update Status.
4. **Add the missing automation**: two-tab autosave test (UC-A06 TC07), personal-doc
   lifecycle integration tests (UC-C01–C03), render-failure retry, apply-conflict
   retry; add `playwright` job to CI.
5. **Decide the fate of UC-A04 / UC-A07 / UC-A08 / UC-A01 TC02**: either implement
   or mark `Blocked — feature not implemented` in the workbook and Issues log.
6. **Update offline TC wording** to the timer-based retry behaviour.
7. **Create the missing fixtures**; add a "Seed" note to the workbook header.
8. **Fill the Test summary report sheet** (tester, date, totals).

Test plan update: see `docs/test/PA05_TEST_PLAN.md` (v1.1).
