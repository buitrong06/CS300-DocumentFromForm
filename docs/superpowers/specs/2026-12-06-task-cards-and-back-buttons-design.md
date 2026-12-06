# Task cards + fixed-parent back buttons

Date: 2026-12-06
Status: approved (assigner name on the card, fixed-parent back), implementing

## Intent

The My Tasks and Workspace task lists show bare rows (title, one meta line, two text
links), and neither Task detail nor the Draft editor offers a way back. Refine the shared
card and give each Task's detail and form-filling screen a back button that returns to a
fixed parent, so the route you came from never changes where back lands.

## Decisions

- **One card component**, `features/tasks/TaskCard.tsx`, used by both lists.
  Renders: title (link), status chip, `Quá hạn` chip when overdue, `workspace · template`,
  `Người giao: <name>`, `Hạn: <dd/mm/yyyy hh:mm>`, and actions — `Chi tiết` always,
  `Điền biểu mẫu` when the row has a Draft. Both actions stay links styled as buttons.
- **Assigner on the card.** `TaskSummary` (frozen contract) has no assigner field, so the
  backend adds a module-local `AssignerTaskSummary(TaskSummary)` with
  `assigner_display_name` and returns it from `GET /api/me/assignments` and
  `GET /api/workspaces/{id}/tasks`; the mock twins return the same shape. `app/contracts/*`
  is untouched; the frontend mirrors it as `TaskCardItem` in `features/tasks/types.ts`.
- **Fixed-parent back buttons** (not history):
  - Task detail → `/app/tasks` (`← Việc của tôi`), rendered above the tabs so it is there
    while the detail is still loading.
  - Draft editor with `assignment_context` → `/app/tasks/{task_id}` (`← Quay lại công việc`).
  - Personal draft → `/app/forms` (`← Thư viện biểu mẫu`); while the draft is loading →
    `/app/tasks`.
- No new dependencies; styling reuses the `fapp-*` classes plus `.fapp-task-card` and
  `.fapp-back`.

## Verification

- Backend: both list endpoints and both mock payloads carry `assigner_display_name`
  (new assertions in `tests/test_tasks_progress_draft.py` and
  `tests/test_group_b_mock_endpoints.py`); `ruff`, `mypy`, full `pytest`.
- Frontend: SSR tests for `TaskCard` (assigner, status chip, one vs two actions), the Task
  detail back link, and the Draft editor back link in its loading state; `typecheck`,
  `lint`, `test`, `build`.

## Out of scope

Filtering/sorting changes, card images, and any change to the frozen contracts or routes
beyond the two list responses above.
