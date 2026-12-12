---
id: 2026-12-06-group-b-demo-mocks-design
aliases: []
tags: []
---

# Group B demo mocks + TV2 button styling

Date: 2026-12-06
Status: approved approach (B), pending implementation
Owner: TV2 implementer

## Intent and why

TV1/TV3/TV5 have not landed, so seven places in the Group B UI are still
`Placeholder cho …` text: `SubmissionsTab`, `SubmissionDetailPage`, `ApplyTab`,
`InboxPage`, `TaskDiscussion`, `WorkspacesPage`, and the Workspace detail
members tab. Nobody can walk a Task end to end (create → fill → submit →
review → apply → discuss) until those slices merge.

Separately, the TV2 pages built in this slice used inline `style={{…}}`
attributes, so their buttons do not match the rest of the application, which
uses the `fapp-*` classes in `apps/web/src/figma-app/styles.css`.

Goal: make every Group B screen walkable today with believable, clickable demo
content behind one switch, and make TV2's controls use the application's button
style.

## Goals

- One switch, dev-only, turns demo content on for all seven places at once.
- Each mock is visibly labelled as demo data, so it can never be mistaken for
  real records. It is prepended by MOCK_DATA for the label.
- Mocks are clickable with local component state only (approve, request
  revision, apply, post a comment, add a member, mark a notification read).
- TV2 buttons, toolbars, badges, and tables use `fapp-*` classes; the four TV2
  task pages and the editor's new controls lose their inline styles.
- Every mock file lives beside the component it stands in for, so the owning
  slice deletes one file when it implements the real thing.

## Non-goals

- No backend mocks, no new endpoints, no changes to `app/main.py`,
  `app/contracts/*`, `apps/web/src/shared/api/*`, or `FigmaApp.tsx`.
- No persistence of demo edits (reload resets them). Only the switch itself is
  remembered.
- No new npm dependencies (no jsdom, no testing-library).
- No visual redesign: the same palette, spacing, and typography as the existing
  `fapp-*` components.

## Anti-goals

- A mock that looks like production data with no label.
- Mocks leaking into a non-dev build or into real API calls.
- Mock code that TV1/TV3/TV5 would have to untangle from their own components.

## Approaches considered

- **A. One switch per placeholder** — each stub carries its own toggle.
  Rejected: seven switches and seven storage keys, and a demo can be half on.
- **B. One dev switch for the whole app, mock body per slice** — rejected: hard to switch out later, plus affecting the UI.
- **C. Mock the HTTP layer** (`MOCK_GROUP_B_ENDPOINTS` in FastAPI). Rejected:
  the seven components render no data at all today, so faking responses changes
  nothing on screen, and `main.py` is frozen.
Chosen approach:
Create another endpoint `<current_endpoint>/mock`, returning a list of mock data suitable for displaying. The buttons mutate the local state, never write back (would be implemented in later phases).

## Design

### The switch

`apps/web/src/figma-app/demoMode.ts`:

- `DEMO_MODE_STORAGE_KEY = "docfill.demo_mode"`, value `"on"`.
- `getDemoMode(): boolean`, `setDemoMode(on: boolean): void`,
  `subscribeDemoMode(listener): () => void`, `useDemoMode(): boolean`
  (`useSyncExternalStore`), plus a `storage` listener so a second tab follows. make it query the mock endpoint instead of the actual endpoint
- `Sidebar` renders a `Dữ liệu minh hoạ` switch directly under the existing
  persona picker, inside the same dev-only block — it appears only when
  `GET /api/auth/dev-personas` succeeds, i.e. when `APP_ENV=development` and
  `AUTH_DEV_BYPASS` are on. Non-development clears any persisted switch and the
  backend serves `404` for every `/mock` route.
  Toggling it does **not** reload the page (the persona picker does, because the
  auth header changes).

### The mocks

Each stub keeps its current placeholder body and adds one branch:

```tsx
export function SubmissionsTab({ taskId }: SubmissionsTabProps) {
  if (useDemoMode()) return <SubmissionsTabMock taskId={taskId} />;
  return (… existing placeholder …);
}
```

| File (beside owner's component) | Demo content | Local interaction |
| --- | --- | --- |
| `features/submissions/SubmissionsTab.mock.tsx` | Submission rows: public code, submitter, submitted at, review decision chip | Select a row → detail panel; `Duyệt` / `Yêu cầu sửa` update the chip and freeze the row |
| `features/submissions/SubmissionDetailPage.mock.tsx` | Snapshot field table, verification summary, marked PDF paper sketch | Same two review actions; export buttons disabled with a demo note |
| `features/apply-inbox/ApplyTab.mock.tsx` | Approved sources with checkboxes, target field select, apply mode, provenance log | `Apply` appends a provenance row and updates the target value; guarded by selection |
| `features/apply-inbox/InboxPage.mock.tsx` | Notification rows with type chips and unread dots | Row click marks read, `Đánh dấu tất cả đã đọc`; filter chips by type |
| `features/workspaces/TaskDiscussion.mock.tsx` | `Chung` and `Riêng` channels, message list, composer | Posts a message to the active channel; composer disabled when `canComment` is false |
| `features/workspaces/WorkspacesPage.mock.tsx` | Workspace cards (name, role, members) + create form | Creates a card locally; validation message on empty name |
| `features/workspaces/WorkspaceMembers.mock.tsx` | Member table (name, role, `can_assign`) | Toggles `can_assign`/role locally, adds an invited member from a picker |

Rules every mock follows: a `Dữ liệu minh hoạ` badge at the top of the section;
actions that would call a real endpoint are either disabled with a one-line note
or purely local; derived state (unread count, applied value, decision chip) lives
in the component or a pure helper next to it; the pure helpers are exported so
they can be unit-tested.

Non-trivial logic goes into pure helpers so it is testable without a DOM:
`features/submissions/reviewState.ts` (`reviewSubmission(state, decision)` with
the "already reviewed" guard), `features/apply-inbox/applyState.ts`
(`applySelection(...)` merge + provenance append), and
`features/apply-inbox/inboxState.ts` (`markRead`, `markAllRead`, `countUnread`).

### Styling

Add to `apps/web/src/figma-app/styles.css`, in the existing component/section
layout and following the existing tokens:

- `.fapp-btn-danger` (red text/border, red fill on hover) for
  `Hủy công việc` / `Hủy phân công`
- `.fapp-btn-ghost` (transparent, borderless, for row actions and sort buttons)
- `.fapp-btn:disabled` (muted, `cursor: not-allowed`)
- `.fapp-toolbar` (flex row with gap, wraps — replaces the repeated
  `display:flex; gap:8px` inline blocks)
- `.fapp-badge` + reuse of `.fapp-chip-*` colors for status/decision badges
- `.fapp-demo-note` (small italic hint) and `.fapp-demo-badge` (amber chip,
  marks mock sections)
- `.fapp-switch` (label + checkbox + text, used by the sidebar switch)
- `.fapp-table` (bordered, compact, `th` aligned left) for progress, members,
  submissions, provenance

Replaced inline styles: `CreateTaskPage`, `MyTasksPage`, `WorkspaceTasksList`,
`TaskDetailPage`, and the new `DraftEditorPage` submit slot + breadcrumb. Status
text lines become `.fapp-chip` badges with the same words. No layout change
beyond using the shared classes.

## Verification

- `apps/web/src/figma-app/__tests__/demoMode.test.ts` — default off, set/get,
  subscriber notification, `storage` event handling.
- SSR renders (`renderToString`) for each mock with demo mode on (assert the
  badge and one piece of content) and the stub's placeholder with it off.
- Pure helper tests: `reviewState` guard, `applySelection` merge + provenance,
  `inboxState` unread count.
- `npm run typecheck && npm run lint && npm test -- --run && npm run build`.
- Manual: `docs/` free walkthrough — toggle on, open a task, visit all five tabs
  and `/app/workspaces`, `/app/inbox`, and the submission detail route.

## Left to the builder

Exact Vietnamese copy of the demo records; the shape of each mock's local state;
whether a mock action is disabled or local (default: local unless it would imply
a real write to the server).
