# DocFill UI Smoothness Design

**Date:** 2026-12-21  
**Status:** Approved (user: “Oke làm đi”; option C — both phases, Phase 1 first)  
**Branch:** `feat/ui-login-motion`  
**Worktree:** `CS300-DocumentFromForm-ui-review`

## Goal

Make DocFill feel stable and office-calm: loading states keep layout, persona/refresh does not blank the page, PDF preview does not jump, and auth/app motion stays short and professional.

## Product constraints

- Branding stays **DocFill** / **Document: Fill and Deliver**. Never reintroduce `EXTRACT FIELD`.
- Palette stays Fluent/Office cobalt: `--brand-primary: #0f6cbd`. No purple `#4f38c7`.
- Motion tokens already exist: `--motion-fast: 150ms`, `--motion-base: 180ms`, `--motion-slow: 220ms`, `--ease-standard`.
- No animation library (no Framer Motion). CSS only.
- Honor `prefers-reduced-motion: reduce`.
- Keep existing uncommitted login restyle (`auth.css`, `GoogleMark`, motion tokens). Extend it; do not discard it.
- Out of scope: parallax, splash, staggered cards, decorative looping motion on the login paper stack.

## Phase 1 — layout stability

### 1.1 Layout-matching skeletons

Replace remaining visible “Đang tải…” page/section loaders with skeletons that occupy the same space as the loaded layout.

Covered screens:

- Workspace list, workspace detail, workspace overview cards, members list
- Task detail, create-task, submissions, subtasks, apply tab, submission detail
- Inbox and notification bell
- Discussion thread
- Preset detail
- Draft editor open state
- Personal documents strip
- Assign-task workspace picker
- Route-level Suspense fallbacks that still use plain text
- Template authoring preview wait

Loading copy may remain on `aria-label` / `role="status"` for accessibility. Visible body text “Đang tải…” is removed from those loaders. Pagination buttons may still say “Đang tải…” / “Đang tải thêm…” while a request is in flight.

Shared primitives live in `apps/web/src/shared/ui/`:

- `SkeletonList` — list/table rows (existing)
- `SkeletonDetail` — title + card blocks for detail pages
- `SkeletonForm` — labeled field blocks for create-task / create-subtask
- `SkeletonPreview` — paper frame matching the PDF/DOCX preview pane

Skeleton shimmer uses existing tokens. Under reduced motion, shimmer is static.

### 1.2 Keep previous content on refresh and persona switch

When data is already on screen, a refresh or Dev persona switch must keep that content until the new payload arrives. The whole page must not blank to a skeleton.

Rules:

- First load with no data: show the matching skeleton.
- Subsequent load with existing data: keep showing the previous content; optional quiet busy state is allowed on the refresh control.
- `usePagedList` and `usePrefetchList` keep the previous page while reloading the same feed.
- Dev persona switch updates the persona and refetches in place. It does **not** call `window.location.reload()`. Sidebar stays mounted.
- Pages that fetch on mount also refetch when the Dev persona changes.

### 1.3 PDF preview wait

Opening a Draft currently shows “Đang tải Bản nháp…”, then an empty preview note, then a dark iframe.

Required behavior:

- Draft open uses a two-column skeleton: form fields + preview frame.
- While the first PDF is generating, the preview panel keeps a `.doc-pdf-frame`-sized paper placeholder. The wait copy sits inside that frame.
- When the blob URL is ready, the iframe occupies the same frame. No jump from a short text line to a tall dark iframe.
- Later preview refreshes keep the previous iframe mounted (already implemented) and keep the frame size stable.

### 1.4 Reduced motion

`prefers-reduced-motion: reduce` disables entrance, crossfade, shimmer, and hover transitions. Existing global rule in `base.css` stays. New animations must not bypass it.

## Phase 2 — visible but office-calm motion

### 2.1 Auth entrance

`/login`, `/signup`, and `/forgot-password` play a one-time entrance on first visit:

- Fade + 6–8px translate
- Duration 180–220ms (`--motion-base` / `--motion-slow`)
- Easing `--ease-standard`
- No bounce, no looping paper-stack motion

### 2.2 Auth route change and login → app

- Switching among login / signup / forgot-password keeps the auth brand chrome mounted and crossfades only the form card.
- Login → app uses a short crossfade of the main content. The sidebar must not disappear or slide away.
- In-app sidebar navigation keeps the existing short page fade on `.app-page-enter`. Sidebar stays.

### 2.3 Hover / press / focus

Interactive controls use 150–220ms transitions for hover, press, and focus. Auth controls currently have no transitions; they get the same tokenized treatment as the shell.

## Testing

- Vitest: skeleton `role="status"` + layout class on remaining loaders; previous content kept across reload; PDF wait keeps `.doc-pdf-frame`; auth pages expose entrance/crossfade classes; reduced-motion CSS still present.
- Frontend gate: `npm run typecheck`; `npm run lint`; `npm test`; `npm run build`.
- Browser: login entrance, auth route change, Dev login into app, sidebar navigation, a former “Đang tải” screen, PDF preview wait if reachable, reduced-motion on and off, desktop + mobile login brand bar.

## Non-goals

- Backend, OpenAPI, or database changes
- Demo-seed files
- Committing unless the user asks
