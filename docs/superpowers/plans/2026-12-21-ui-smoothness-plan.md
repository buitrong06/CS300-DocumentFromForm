# DocFill UI Smoothness Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox (`- [x]`) syntax. Do **not** commit unless the user asks.

**Goal:** Ship Phase 1 layout stability, then Phase 2 office-calm motion, on `feat/ui-login-motion`.

**Architecture:** Extend existing shared skeleton primitives and motion tokens. Keep previous content in list/detail fetchers. Lift auth chrome so route changes crossfade the form only. CSS-only motion; no new libraries.

**Tech Stack:** React 19, React Router 7, Vite, existing CSS tokens, Vitest.

## Global Constraints

- Work only in `D:\HCMUS_ComputerScience\Year3\CS300-SE\Code\CS300-DocumentFromForm-ui-review` on `feat/ui-login-motion`.
- Product branding stays DocFill. `--brand-primary: #0f6cbd`. No `#4f38c7`, no `EXTRACT FIELD`.
- Motion: 150–220ms, `--ease-standard`. Honor `prefers-reduced-motion`.
- No Framer Motion, parallax, splash, staggered cards, or looping login paper motion.
- Keep uncommitted login restyle. Leave `docs/superpowers/plans/2026-12-20-ui-login-motion-plan.md` untouched.
- Do not commit. Do not edit the main `feat/demo-seed` repo.
- PowerShell: run frontend commands sequentially with `;` and stop on failure.
- Vite stays on `http://localhost:5173`. API is `http://127.0.0.1:8000`.
- Frontend verification in `apps/web`: `npm run typecheck`; `npm run lint`; `npm test`; `npm run build`.

---

### Task 1: Shared skeleton primitives

**Files:**
- Modify: `apps/web/src/shared/ui/SkeletonList.tsx`
- Create: `apps/web/src/shared/ui/SkeletonDetail.tsx`, `SkeletonForm.tsx`, `SkeletonPreview.tsx`
- Modify: `apps/web/src/shared/ui/index.ts`, `apps/web/src/shared/ui/shared-ui.css`
- Test: `apps/web/src/shared/ui/__tests__/skeletons.test.tsx`

**Interfaces:**
- Produces: `SkeletonList`, `SkeletonDetail({ label })`, `SkeletonForm({ label, fields? })`, `SkeletonPreview({ label })`

- [x] **Step 1: Write the failing test**

```tsx
it("renders a detail skeleton with status label and layout blocks", () => {
  const html = renderToString(<SkeletonDetail label="Đang tải chi tiết công việc…" />);
  expect(html).toContain('role="status"');
  expect(html).toContain("ui-skeleton-detail");
  expect(html).toContain("Đang tải chi tiết công việc");
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm test -- src/shared/ui/__tests__/skeletons.test.tsx`  
Expected: FAIL because `SkeletonDetail` is not defined.

- [x] **Step 3: Implement the four skeleton components and CSS**

Each component is a `role="status"` wrapper with `aria-label={label}` and `aria-hidden` shimmer blocks. CSS reuses `.ui-skeleton-row` shimmer and disables it under reduced motion.

- [x] **Step 4: Run test to verify it passes**

---

### Task 2: Keep previous list content while reloading

**Files:**
- Modify: `apps/web/src/features/workspaces/usePagedList.ts`
- Modify: `apps/web/src/features/tasks/prefetchList.ts`
- Modify: `apps/web/src/shared/api/http.ts` (persona revision + subscribe)
- Create: `apps/web/src/shared/api/devPersona.ts` if needed
- Test: `apps/web/src/features/workspaces/__tests__/usePagedList.test.tsx`

- [x] **Step 1: Write the failing test**

Reload the same feed and assert previous items remain visible while the second request is pending.

- [x] **Step 2: Run test to verify it fails**

- [x] **Step 3: Keep previous page when `load` identity is unchanged; refetch on persona revision**

- [x] **Step 4: Run test to verify it passes**

---

### Task 3: Replace remaining page loaders with skeletons

**Files:**
- Modify loaders in: `InboxPage.tsx`, `ApplyTab.tsx`, `TaskDetailPage.tsx`, `CreateTaskPage.tsx`, `WorkspacesListView.tsx`, `WorkspaceDetailPage.tsx`, `WorkspaceOverview.tsx`, `WorkspaceMembersPanel.tsx`, `TaskDiscussion.tsx`, `PresetDetailPage.tsx`, `DraftEditorPage.tsx`, `PersonalDocumentsBar.tsx`, `SubmissionsTab.tsx`, `SubtasksTab.tsx`, `SubmissionDetailPage.tsx`, `CreateSubtaskForm.tsx`, `AssignTaskScreen.tsx`, `NotificationBell.tsx`, `routes.tsx`, `RequireAuth.tsx`, `TemplateImportPage.tsx`, `twoColumnList.tsx`
- Update tests that currently expect visible “Đang tải…” body text to accept skeleton status labels.

- [x] **Step 1: Update loader tests to require `.ui-skeleton-*` and `role="status"`**
- [x] **Step 2: Run those tests and confirm they fail**
- [x] **Step 3: Swap each remaining loader to the matching skeleton; keep previous content when data already exists**
- [x] **Step 4: Re-run the updated tests**

---

### Task 4: Persona switch without blanking the shell

**Files:**
- Modify: `apps/web/src/app/Sidebar.tsx`
- Modify: `apps/web/src/features/auth/AuthProvider.tsx`
- Modify mount-fetch pages so they depend on persona revision: Library, Presets, Overview, Task detail, Draft editor, Inbox, Create task, Workspace detail

- [x] **Step 1: Write a test that persona change does not require `location.reload` and keeps previous list markup until the next payload**
- [x] **Step 2: Confirm the test fails against current `window.location.reload()`**
- [x] **Step 3: `setDevPersonaUid` notifies subscribers; Sidebar updates without reload; AuthProvider refetches the current user**
- [x] **Step 4: Re-run the test**

---

### Task 5: PDF preview frame stability

**Files:**
- Modify: `apps/web/src/features/document-filling/DraftEditorPage.tsx`
- Modify: `apps/web/src/styles/forms.css`
- Test: `apps/web/src/features/document-filling/__tests__/DraftEditorPage.test.tsx`

- [x] **Step 1: Assert draft loading renders a preview frame skeleton, not only header text**
- [x] **Step 2: Confirm fail**
- [x] **Step 3: Render draft skeleton + persistent `.doc-pdf-frame` placeholder while the first PDF is pending**
- [x] **Step 4: Confirm pass; existing iframe remount test still passes**

---

### Task 6: Auth entrance, crossfade, and control motion

**Files:**
- Modify: `apps/web/src/features/auth/AuthLayout.tsx`, `LoginPage.tsx`, `SignUpPage.tsx`, `ForgotPasswordPage.tsx`, `auth.css`
- Modify: `apps/web/src/app/routes.tsx`, `apps/web/src/styles/app.css`
- Test: `apps/web/src/app/__tests__/app.test.tsx`, `apps/web/src/features/auth/__tests__/authFlow.test.tsx`

- [x] **Step 1: Assert login markup includes `auth-enter` and form slot crossfade class**
- [x] **Step 2: Confirm fail**
- [x] **Step 3: Add one-time entrance, keep AuthLayout mounted across auth routes, crossfade form card, fade app main without hiding sidebar, add 150–220ms auth hover/press/focus**
- [x] **Step 4: Confirm pass**

---

### Task 7: Verification

- [x] Run `npm run typecheck`; stop on failure
- [x] Run `npm run lint`; stop on failure
- [x] Run `npm test`; stop on failure
- [x] Run `npm run build`; stop on failure
- [x] Browser-verify login entrance, auth route change, Dev login, sidebar nav, a former loader screen, PDF preview wait, reduced-motion, mobile login brand bar
- [x] Update `docs/management/IMPLEMENTATION_STATUS.md` only with verified paths and passing tests
