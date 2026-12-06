# Task Cards + Back Buttons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A shared task card with the assigner name on it, and fixed-parent back buttons on every Task's detail and form-filling screen.

**Architecture:** The backend adds a module-local `AssignerTaskSummary(TaskSummary)` (+`assigner_display_name`) for the two list endpoints and their `/mock` twins; the frontend renders one `TaskCard` from it and adds `← ` links with fixed targets.

**Tech Stack:** FastAPI/Pydantic, React 19 + TS, Vitest SSR, Pytest.

**Spec:** `docs/superpowers/specs/2026-12-06-task-cards-and-back-buttons-design.md`

## Global Constraints

- No changes to `apps/api/app/contracts/*`, `apps/web/src/shared/api/*`, `FigmaApp.tsx`, `main.py`.
- No new dependencies.
- Back buttons use fixed parents, never `history.back()`.
- Existing copy used by tests (`aria-label`s, `Placeholder cho …`, link hrefs) stays intact.

## Review Focus

- A caller reading a list gets the assigner with the row, not one request per card.
- Cards for a Task without a Draft must not render a dead "Điền biểu mẫu" link.
- Back must work while the detail/editor is still loading.
- Mock twins must keep the same shape as the real responses.

---

### Task 1: Backend `assigner_display_name` on both list responses

**Files:** `apps/api/app/modules/tasks/service.py`, `apps/api/app/modules/demo/task_mock_data.py`, `apps/api/tests/test_tasks_progress_draft.py`, `apps/api/tests/test_group_b_mock_endpoints.py`

**Interfaces:** `class AssignerTaskSummary(TaskSummary): assigner_display_name: str`; `MyAssignmentItem.task: AssignerTaskSummary`; `list_workspace_tasks(...) -> Page[AssignerTaskSummary]`; mock `TaskSummaryMock(AssignerTaskSummary)`.

- [x] **Step 1:** Add failing assertions — `GET /api/me/assignments` item `task["assigner_display_name"] == "Trưởng ban Bình"`; `GET /api/workspaces/{id}/tasks` items carry the key; both `/mock` twins too.
- [x] **Step 2:** Run them, expect `KeyError`/`ValidationError`.
- [x] **Step 3:** Add the model, join the assigner `User` (aliased) in both queries, return it.
- [x] **Step 4:** Re-run; `ruff` + `mypy` on the touched files.
- [x] **Step 5:** Commit.

### Task 2: `TaskCard` + both lists

**Files:** `apps/web/src/features/tasks/TaskCard.tsx` (new), `types.ts`, `MyTasksPage.tsx`, `WorkspaceTasksList.tsx`, `apps/web/src/figma-app/styles.css`, `apps/web/src/features/tasks/__tests__/taskCard.test.tsx` (new)

**Interfaces:** `TaskCardItem = TaskSummary & { assigner_display_name?: string | null }`; `TaskCard({ task, assignment?: AssignmentView | null })`.

- [x] **Step 1:** Failing SSR test: with an assignment → assigner text, status chip label, `/app/tasks/{id}` and `/app/drafts/{draftId}` links; without one → no `Điền biểu mẫu` link.
- [x] **Step 2:** Run, expect failure.
- [x] **Step 3:** Implement `TaskCard` + `.fapp-task-card` CSS; `statusLabel()` map for the six statuses.
- [x] **Step 4:** Replace both lists' row markup with `<TaskCard/>`; `MyAssignmentItem.task` becomes `TaskCardItem`, `listWorkspaceTasks -> Page<TaskCardItem>`.
- [x] **Step 5:** Run the card test and the whole suite; commit.

### Task 3: Back buttons

**Files:** `apps/web/src/features/tasks/TaskDetailPage.tsx`, `apps/web/src/features/document-filling/DraftEditorPage.tsx`, `apps/web/src/figma-app/styles.css`, tests in `screenNavigation.test.tsx` (new)

- [x] **Step 1:** Failing SSR test: Task detail (loading state) renders `← Việc của tôi` → `/app/tasks`; Draft editor (loading state) renders `← Việc của tôi` → `/app/tasks`.
- [x] **Step 2:** Run, expect failure.
- [x] **Step 3:** Render the detail back link above the tabs/loading branch; in the editor, replace the `fapp-breadcrumb` links with `.fapp-back` links (`assignmentContext ? /app/tasks/{id} : /app/forms`) and add one to the loading branch.
- [x] **Step 4:** `typecheck`, `lint`, `test`, `build`.
- [x] **Step 5:** Commit.

### Task 4: Gates + docs

- [x] **Step 1:** Backend `ruff`/`mypy`/`pytest`; frontend `typecheck`/`lint`/`test`/`build`.
- [x] **Step 2:** Commit the spec + plan.
