# Group B Demo Mocks + TV2 Styling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Make all seven Group B placeholder screens walkable with clickable demo data served from dev-only `<endpoint>/mock` routes behind one sidebar switch, and move TV2's controls onto the app's `fapp-*` button style.

**Architecture:** Each pending slice router (submissions, apply, notifications, comments, workspaces) gains one `GET …/mock` route that returns a static payload tagged `mock_data: true` / `mock_label: "MOCK_DATA"`; the routes 404 unless `APP_ENV=development` and `AUTH_DEV_BYPASS` are on. The frontend keeps a `demoMode` store (`useSyncExternalStore` + `localStorage`); when it is on, each placeholder component renders a `.mock.tsx` sibling that fetches its `/mock` route and mutates only local state. Styling is extracted into `figma-app/styles.css` classes.

**Tech Stack:** FastAPI + Pydantic (module-local models, no `app/contracts/*` changes), React 19 + TypeScript + Vite, Vitest (SSR `renderToString`, no DOM library), Pytest.

**Spec:** `docs/superpowers/specs/2026-12-06-group-b-demo-mocks-design.md`

## Global Constraints

- Frozen, do not modify: `apps/api/app/main.py`, `apps/api/app/contracts/*`, `apps/web/src/shared/api/*`, `apps/web/src/figma-app/FigmaApp.tsx`.
- No new npm or Python dependencies.
- Mock endpoints 404 unless `settings.app_env == "development"` and `settings.auth_dev_bypass` is true; they never read or write the database.
- Buttons in mocks mutate local component state only; nothing is persisted, nothing calls a real endpoint.
- Every mock payload carries `mock_data: true` and `mock_label: "MOCK_DATA"`; every mock section renders that label as a badge.
- Vietnamese UI copy, matching the existing screens.

## Review Focus

- A grader with demo mode off must still see the current placeholder text, not an empty screen, and no badge.
- Demo mode must never redirect a real call: `/api/tasks/{id}` must still hit `/api/tasks/{id}`, not `/api/tasks/{id}/mock`.
- Mock routes must be unreachable outside development and with `AUTH_DEV_BYPASS=false`, even when the caller is authenticated.
- Clicking a fake action twice must not corrupt local state (double approve, empty apply, comment while read-only).
- Restyling must not change text a test or a person relies on (`aria-label`s, button labels, link hrefs).

---

### Task 1: Demo guard + first mock route (Inbox)

**Files:**
- Create: `apps/api/app/modules/demo/__init__.py`, `apps/api/app/modules/demo/mock_data.py`, `apps/api/app/modules/demo/guard.py`
- Modify: `apps/api/app/modules/notifications/router.py`
- Test: `apps/api/tests/test_group_b_mock_endpoints.py`

**Interfaces:**
- Produces: `require_mock_mode(settings)` dependency raising `404` unless `settings.app_env == "development"` and `settings.auth_dev_bypass`; `MOCK_LABEL = "MOCK_DATA"`; `MockEnvelope` base model with `mock_data: bool = True`, `mock_label: str = MOCK_LABEL`; `notification_items() -> list[NotificationItemMock]`.
- Produces: `GET /api/me/notifications/mock` → `MockNotifications` (`items: list[NotificationItemMock]`, each `{id, kind, title, body, created_at, read}`).

- [x] **Step 1: Write the failing test** — `tests/test_group_b_mock_endpoints.py` with a `mock_client` fixture (TestClient + `dependency_overrides[get_settings]` returning `Settings(auth_dev_bypass=True)`) asserting `GET /api/me/notifications/mock` is `200`, `body["mock_data"] is True`, `body["mock_label"] == "MOCK_DATA"`, and `len(body["items"]) >= 3`; a second test with `auth_dev_bypass=False` asserting `404`.
- [x] **Step 2: Run it, expect 404/KeyError failures** — `uv run pytest tests/test_group_b_mock_endpoints.py -q`
- [x] **Step 3: Implement the guard, envelope, and notifications mock route**
- [x] **Step 4: Re-run, expect pass**
- [x] **Step 5: Commit** — `feat(api): add dev-only mock routes for the Inbox feed`

### Task 2: Remaining mock routes

**Files:**
- Modify: `apps/api/app/modules/submissions/router.py`, `apps/api/app/modules/submissions/apply_router.py`, `apps/api/app/modules/tasks/comments_router.py`, `apps/api/app/modules/workspaces/router.py`, `apps/api/app/modules/demo/mock_data.py`
- Test: `apps/api/tests/test_group_b_mock_endpoints.py`

**Interfaces:**
- `GET /api/tasks/{task_id}/submissions/mock` → `{items: [{id, public_code, submitter_name, submitted_at, decision: "approved"|"revision_requested"|null}]}`
- `GET /api/submissions/{submission_id}/mock` → `{submission: {id, public_code, task_title, submitter_name, submitted_at, decision}, fields: [{field_key, label, value}], findings: [{code, status, message}]}`
- `GET /api/tasks/{task_id}/apply-options/mock` → `{sources: [{submission_id, label, approved_at, field_keys}], target_fields: [{field_key, label}]}`
- `GET /api/tasks/{task_id}/comments/mock` → `{channels: {shared: [msg…], private: [msg…]}}`, each msg `{id, author_name, body, created_at, mine}`
- `GET /api/workspaces/mock` → `{items: [{id, name, role, member_count}]}`
- `GET /api/workspaces/{workspace_id}/members/mock` → `{items: [{user_id, display_name, role, can_assign, is_active}]}`

- [x] **Step 1: Extend the test file** with one `200` + shape assertion per route and a `404`-when-disabled assertion for one of them
- [x] **Step 2: Run, expect failures**
- [x] **Step 3: Implement the payloads and the six routes**
- [x] **Step 4: Run the file, expect all pass; then `uv run ruff check` + `uv run mypy .` on touched paths**
- [x] **Step 5: Commit**

### Task 3: `demoMode` store, `demoPath`, sidebar switch

**Files:**
- Create: `apps/web/src/figma-app/demoMode.ts`, `apps/web/src/figma-app/__tests__/demoMode.test.ts`
- Modify: `apps/web/src/figma-app/components/Sidebar.tsx`

**Interfaces:**
- `DEMO_MODE_STORAGE_KEY = "docfill.demo_mode"`; `getDemoMode(): boolean`; `setDemoMode(on: boolean): void`; `subscribeDemoMode(l: () => void): () => void`; `useDemoMode(): boolean`; `demoPath(path: string): string` — returns `` `${path}/mock` `` when demo mode is on, preserving a `?query`.
- Sidebar renders `<label className="fapp-switch"><input type="checkbox" …/> Dữ liệu minh hoạ</label>` inside the existing dev-only block.

- [x] **Step 1: Write the failing test** — default `false`; `setDemoMode(true)` then `getDemoMode() === true`; a subscriber is called once per change; `demoPath("/api/tasks/3/submissions") === "/api/tasks/3/submissions/mock"` only while on, and `demoPath("/api/x?y=1")` keeps the query
- [x] **Step 2: Run, expect failures** — `npm test -- --run src/figma-app/__tests__/demoMode.test.ts`
- [x] **Step 3: Implement `demoMode.ts`** (`useSyncExternalStore`, `storage` listener, `window`/`localStorage` guarded like `shared/api/http.ts`)
- [x] **Step 4: Wire the sidebar switch** (no reload on toggle)
- [x] **Step 5: Run, expect pass; commit**

### Task 4: TV3 mocks (submissions tab, submission detail)

**Files:**
- Create: `apps/web/src/features/submissions/SubmissionsTab.mock.tsx`, `apps/web/src/features/submissions/SubmissionDetailPage.mock.tsx`, `apps/web/src/features/submissions/reviewState.ts`, `apps/web/src/features/submissions/__tests__/reviewState.test.ts`
- Modify: `apps/web/src/features/submissions/SubmissionsTab.tsx`, `apps/web/src/features/submissions/SubmissionDetailPage.tsx`

**Interfaces:**
- `type ReviewDecision = "approved" | "revision_requested"`; `reviewSubmission(rows: SubmissionRow[], id, decision): SubmissionRow[]` — throws `Error("ALREADY_REVIEWED")` when that row already has a decision.
- Both mock components fetch `demoPath(...)` via `apiJson`, render `.fapp-demo-badge` with `mock_label`, a `.fapp-table` of rows, and `Duyệt` / `Yêu cầu sửa` buttons that call `reviewSubmission`.

- [x] **Step 1: Write the failing helper test** — approve flips the row, second approve on the same row throws, unknown id throws `Error("UNKNOWN_ROW")`
- [x] **Step 2: Run, expect failure**
- [x] **Step 3: Implement `reviewState.ts`**
- [x] **Step 4: Run, expect pass**
- [x] **Step 5: Add SSR smoke test** for both mocks in demo mode (badge + public code present) and for the stub with demo mode off (placeholder text present), stubbing `fetch`
- [x] **Step 6: Implement both mock components and the `useDemoMode()` branch in each stub**
- [x] **Step 7: Run `npm test -- --run`; commit**

### Task 5: TV5 mocks (apply tab, inbox)

**Files:**
- Create: `apps/web/src/features/apply-inbox/ApplyTab.mock.tsx`, `apps/web/src/features/apply-inbox/InboxPage.mock.tsx`, `apps/web/src/features/apply-inbox/applyState.ts`, `apps/web/src/features/apply-inbox/inboxState.ts`, `apps/web/src/features/apply-inbox/__tests__/applyState.test.ts`, `apps/web/src/features/apply-inbox/__tests__/inboxState.test.ts`
- Modify: `apps/web/src/features/apply-inbox/ApplyTab.tsx`, `apps/web/src/features/apply-inbox/InboxPage.tsx`

**Interfaces:**
- `applySelection(state: ApplyState, selection: ApplySelection): ApplyState` — appends a provenance entry `{at, mode, field_key, value_before, value_after}` and sets the target value; throws `Error("NO_SOURCE")` when `submissionIds` is empty.
- `markRead(items, id)`, `markAllRead(items)`, `countUnread(items)`; `markRead` on an unknown id returns the same array.

- [x] **Step 1: Write failing tests** for both helpers (guard, merge, provenance append, unread count down to 0)
- [x] **Step 2: Run, expect failures**
- [x] **Step 3: Implement both helpers**
- [x] **Step 4: Run, expect pass**
- [x] **Step 5: Add SSR smoke tests**, implement both mocks, wire the `useDemoMode()` branch
- [x] **Step 6: Run, commit**

### Task 6: TV1 mocks (discussion, workspaces, members)

**Files:**
- Create: `apps/web/src/features/workspaces/TaskDiscussion.mock.tsx`, `apps/web/src/features/workspaces/WorkspacesPage.mock.tsx`, `apps/web/src/features/workspaces/WorkspaceMembers.mock.tsx`
- Modify: `apps/web/src/features/workspaces/TaskDiscussion.tsx`, `apps/web/src/features/workspaces/WorkspacesPage.tsx`, `apps/web/src/features/workspaces/WorkspaceDetailPage.tsx`

**Interfaces:**
- `TaskDiscussionMock` keeps `canViewDiscussion` / `canComment` semantics: read-only message when `canViewDiscussion` is false, composer disabled when `canComment` is false, `Chung` / `Riêng` channel buttons, local post.
- `WorkspacesPageMock` create form rejects an empty name with an inline `.fapp-demo-note` message.
- `WorkspaceMembersMock` toggles `role` (`admin`↔`member`) and `can_assign` locally, and adds an invited member from a `<select>`.

- [x] **Step 1: Add SSR smoke tests** (discussion badge + both channel labels; workspaces badge; members badge + one member name)
- [x] **Step 2: Implement the three mocks and their branches; WorkspaceDetailPage members tab switches on `useDemoMode()`**
- [x] **Step 3: Run `npm test -- --run`; commit**

### Task 7: Styling

**Files:**
- Modify: `apps/web/src/figma-app/styles.css`, `apps/web/src/features/tasks/{CreateTaskPage,MyTasksPage,WorkspaceTasksList,TaskDetailPage}.tsx`, `apps/web/src/features/document-filling/DraftEditorPage.tsx`

**Interfaces:** new classes `.fapp-btn-danger`, `.fapp-btn-ghost`, `.fapp-btn:disabled`, `.fapp-toolbar`, `.fapp-badge`, `.fapp-demo-badge`, `.fapp-demo-note`, `.fapp-switch`, `.fapp-table`.

- [x] **Step 1: Add the classes** to `styles.css` next to the existing `.fapp-btn*` block, reusing the current color tokens
- [x] **Step 2: Replace inline styles** in the four task pages and the editor's submit slot/breadcrumb; status lines become `.fapp-chip` badges with unchanged words
- [x] **Step 3: `npm run typecheck && npm run lint && npm test -- --run && npm run build`**
- [x] **Step 4: Commit**

### Task 8: Gates and docs

- [x] **Step 1: Backend** — `uv run ruff check app/modules/demo app/modules/notifications app/modules/submissions app/modules/tasks/comments_router.py app/modules/workspaces tests/test_group_b_mock_endpoints.py && uv run mypy . && uv run pytest -q`
- [x] **Step 2: Frontend** — `npm run typecheck && npm run lint && npm test -- --run && npm run build`
- [x] **Step 3: Record** the demo switch and mock routes in `docs/management/IMPLEMENTATION_STATUS.md` (demo-only row, noting TV1/TV3/TV5 own the real screens) and commit the plan + spec
