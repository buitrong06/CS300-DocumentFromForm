# DocFill Login Polish and UI Motion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **This document is a plan only.** Do not treat it as implemented work. Do not commit from the review session that produced it.

**Goal:** Make `/login`, `/signup`, and `/forgot-password` look finished and consistent with the existing Fluent/Office cobalt DocFill shell, and make the live app feel smoother through short, professional motion and fewer loading/layout jumps.

**Architecture:** Keep the current split auth layout and the existing `app-*` / token CSS system. Restyle auth with shared tokens, replace leftover purple/indigo inline styles, and add a small motion layer (hover/focus/press, popover enter, content fade, skeletons) that respects `prefers-reduced-motion`. No new visual language, no animation library, no backend or OpenAPI changes.

**Tech Stack:** React 19, React Router 7, Vite, existing CSS tokens in `apps/web/src/styles/tokens.css`, Fluent icons already used in the shell, Vitest, Playwright auth e2e.

## Global Constraints

- Product branding stays **DocFill** / **Document: Fill and Deliver**. Never reintroduce `EXTRACT FIELD`.
- Stay inside the current Fluent/Office cobalt palette: `--brand-primary: #0f6cbd`, `--brand-hover: #115ea3`, `--brand-pressed: #0c3b5e`, `--brand-tint: #ebf3fc`, `--bg-canvas: #f5f5f5`, `--bg-rail: #ebebeb`, `--bg-surface: #ffffff`, `--font-sans: "Segoe UI", ...`.
- Motion duration is **150–250ms**. Honor `prefers-reduced-motion: reduce` by disabling transform/opacity animation.
- Changes to shared frontend UI (`apps/web/src/shared/ui/`) or shared OpenAPI contracts require **explicit team review** (`AGENTS.md` §3, `WEEK0_CONTRACT_FIRST_SETUP.md`). Prefer auth-local CSS first; token/`app.css` edits are shared-shell work and need that review.
- Do not modify backend schema, Alembic, or `apps/web/src/shared/api/contracts.ts`.
- Keep existing auth copy that tests already query: heading `Đăng nhập`, button `Đăng nhập`, `Tiếp tục với Google`, link `Đăng ký ngay`, heading `Tạo tài khoản`, button `Đăng ký`.
- React 19 lint rule: never call `setState` synchronously inside `useEffect`.
- Frontend verification from `apps/web`: `npm run typecheck`; `npm run lint`; `npm test`; `npm run build`.
- Work on `feat/ui-login-motion` (or a successor UI branch). Do not mix this work with uncommitted `feat/demo-seed` files.

---

## 1. Review Context

| Item | Value |
| :--- | :--- |
| Review date | 2026-12-20 |
| Code inspected | worktree `D:\HCMUS_ComputerScience\Year3\CS300-SE\Code\CS300-DocumentFromForm-ui-review` on `feat/ui-login-motion` from `main` @ `c8bf421` |
| Live app | `http://localhost:5173` in `VITE_AUTH_MODE=dev` |
| Screenshot source | User-attached login capture, confirmed against live `/login` |
| Firebase `/login` | Live server was **dev** mode, matching the screenshot. Firebase layout was inferred from `LoginPage.tsx`: same split shell, without the indigo dev notice and without `Vào nhanh chế độ Dev`. |
| Existing UI notes | `docs/superpowers/plans/2026-12-18-ui-ux-refinement-plan.md` exists only as an untracked file on dirty `feat/demo-seed`. `main` already contains several of those outcomes (bounded page width, notification bell, grouped sidebar, library filters, 2-column presets). This plan does **not** redo that IA work. |

---

## 2. Login Diagnosis (screenshot + live page)

The attached screenshot and the live `/login` page are the same screen: split layout, solid cobalt left panel, gray right canvas, white form card.

### 2.1 What looks unfinished

1. **The left panel is a flat cobalt poster.** `.auth-brand-panel` is `background: var(--brand-primary)` with a small `DF` tile, title, subtitle, and three bullets. On a 1920×1080 viewport the brand block sits in a large empty blue field. There is no paper/document cue, no footer, and no relationship to the gray rail used by `AppShell`.
2. **The right side is sparse and gray.** `.auth-form-panel` sits on `--bg-canvas` (`#f5f5f5`). The form is a generic `.app-card` (`maxWidth: 420`, no shadow). Signup and forgot-password cards are even shorter, so they float in a large empty field.
3. **Auth CSS is mostly inline, and the leftover palette is not cobalt.**
   - Login links use `#4f38c7` (old purple).
   - Signup / forgot-password links use `#2563eb`.
   - Dev notice uses indigo `#eef2ff` / `#3730a3`.
   - `.app-input:focus` uses cobalt border **and** leftover purple glow `rgba(79, 56, 199, 0.12)` (confirmed live on `#login-email`).
4. **Control geometry is mixed.** Buttons use `--radius-sm` (4px) and height 36px. Inputs use `border-radius: 9px`. Cards use `--radius-lg` (8px). The form does not feel like one Office surface.
5. **Action hierarchy is weak.** `Đăng nhập`, `Tiếp tục với Google`, and `Vào nhanh chế độ Dev` are three stacked full-width buttons. Google has no mark. Dev is visually equal to Google.
6. **The dev notice is louder than the form.** It exposes `VITE_AUTH_MODE=dev` / `firebase` in the primary card. Useful for local work, but it currently dominates the first impression.
7. **Mobile drops branding entirely.** Below 960px `.auth-brand-panel { display: none; }`. Live 390×844 login is a lone card on gray with no DocFill lockup.
8. **Validation jumps the card.** Empty submit inserts `Vui lòng nhập email.` / `Mật khẩu cần tối thiểu 6 ký tự.` with no reserved space, no `aria-invalid` styling on the input, and an abrupt height change.
9. **Forgot-password is the sparsest of the three.** One field, one button, one link, same empty gray field.

### 2.2 Firebase vs screenshot

The screenshot notice is **dev** mode, not Firebase:

> Đang chạy chế độ phát triển (`VITE_AUTH_MODE=dev`)...

In Firebase mode the same `AuthLayout` remains. The indigo notice and Dev button disappear, so the card becomes shorter and the empty-canvas problem is stronger. Google and email/password stay. Any redesign must look complete **without** the dev notice.

### 2.3 What already works and must stay

- Split layout on desktop is a reasonable DocFill first screen.
- Brand strings are already correct: `DocFill`, `Document: Fill and Deliver`.
- Primary button already uses `--brand-primary`.
- Labels, autocomplete, and auth flows are wired; this is a visual/interaction pass, not an auth rewrite.

---

## 3. Other UI Issues Found (keep the later implementation focused)

These are real, but secondary to login + smoothness.

| Area | Finding | Include in this plan? |
| :--- | :--- | :--- |
| Route loading | Lazy routes in `AppShell` fall back to a bare `<p>Đang tải…</p>`. Live `/app/forms` and `/app/presets` flashed that line on a blank canvas. | Yes — Phase 3 |
| Auth/user flash | Full reload showed avatar fallback `LP` (`userInitials` default) and hid the display name until `/api` user resolved. | Yes — Phase 3, small |
| Page changes | Sidebar navigation swaps header + body instantly. No content enter. | Yes — Phase 2/3, subtle fade only |
| Pressed states | No `:active` rules. `--brand-pressed` is unused. Buttons feel dead on click. | Yes — Phase 2 |
| Popovers | Notification and profile popovers appear with no enter/exit. Bell hover has no transition. | Yes — Phase 2 |
| Leftover purple | `.app-input:focus`, `.doc-rich-editor:focus-within`, `.lib-add-entry:hover`, composer focus still use `rgb(79 56 199)`. | Yes — Phase 0 token cleanup, team review |
| Reduced motion gaps | Only `forms.css` authoring panel and `shared-ui.css` skeleton disable animation. Library preview pulse does not. | Yes — Phase 2 |
| Mixed loading UI | Overview/tasks use `SkeletonList`; library/presets/inbox/task detail still use plain text. | Yes — Phase 3, reuse existing skeleton |
| Login → app | Dev quick login jumps from split auth to shell with no continuity. | Optional 180ms shell fade; do not add a splash screen |
| Task table wrapping | Long Vietnamese titles wrap in `/app/tasks`. | No — separate polish |
| Library empty for Member B | `/app/forms` showed 0 templates for `dev-user-003`. Data/persona issue, not visual system. | No |
| 2026-12-18 IA items | Width tiers, bell, grouped nav, library search already present on `main`. | No — do not redo |

Overview itself is the most polished live screen (hero, KPI hover `translateY(-1px)`, skeletons). Use that as the in-app motion reference, not as a license for bounce or large travel.

---

## 4. Login Approaches

### Approach L1 — Token-faithful split refresh (recommended)

Keep the 42% cobalt brand panel and right form. Improve craft inside the current language:

- Left: keep cobalt, add a quiet document-paper stack using existing surfaces (`--bg-surface`, `--shadow-paper`, `--brand-tint`) and the three current bullets. No illustration library, no new brand colors.
- Right: switch the form panel to `--bg-surface` or a very light `--brand-tint` wash so the card is not stranded on gray. Give the card `--shadow-paper`.
- Replace every auth inline color with tokens. Unify link color to `--brand-primary`.
- Primary action stays filled cobalt. Google becomes secondary with a 16px mark. Dev becomes a ghost/text action under a divider, with a shorter local-only note using `--status-info-*`.
- Mobile: compact cobalt brand bar (`DF` + DocFill + subtitle), then the form.
- Reserve one line for field errors to reduce jump.

**Trade-off:** Still a split marketing/auth screen. Lowest risk, highest consistency with the screenshot’s structure and the shell’s cobalt.

### Approach L2 — Shell-like rail + paper card

Make the left panel `--bg-rail` like `Sidebar`, with cobalt used only for the mark, a left accent, and the primary button. Right side is white paper.

**Trade-off:** Closest to the in-app shell, but the login loses the current cobalt identity and can look like an unfinished settings page. Larger visual break from the screenshot the user already knows.

### Approach L3 — Centered Office card, no split

Drop the split. Center a 400–440px card on `--bg-canvas`, with a small DocFill lockup above the form, similar to Microsoft 365 sign-in.

**Trade-off:** Clean and familiar, but it discards the existing `AuthLayout` split and needs more layout work for signup’s taller form. Highest chance of looking like a different product.

**Recommendation: L1.** The user asked for a better login that stays consistent with the UI already built. L1 keeps DocFill cobalt, fixes the actual defects (empty fields, leftover purple, weak hierarchy, missing mobile brand), and does not invent a new style.

---

## 5. Motion / Smoothness Approaches

### Approach M1 — Interaction polish only

Add 150–180ms hover/focus/press on buttons, inputs, nav, cards. No route or loading work.

**Trade-off:** Cheap and safe, but page changes and `Đang tải…` flashes remain stiff.

### Approach M2 — Office-calm motion system (recommended)

Define motion tokens and apply them in this order:

1. Interaction: hover/focus/press, 150–180ms, color/border/shadow; press uses `--brand-pressed` and at most `translateY(1px)` or none.
2. Overlay: popover/profile enter `opacity + translateY(4px)` over 160–180ms.
3. Content: route body fade 180ms; **no** sliding pages.
4. Loading: replace bare `Đang tải…` on primary hubs with existing `SkeletonList`; keep previous content when refreshing.
5. `prefers-reduced-motion: reduce`: no transform, no fade; instant state change.

No Framer Motion. No View Transitions API requirement.

**Trade-off:** Touches more CSS and a few loading branches. Still professional and reversible.

### Approach M3 — Animation library / view transitions

Add Framer Motion or the View Transitions API for shared-element route changes.

**Trade-off:** Heavier, easier to look gimmicky, more test flake, unnecessary for an Office-like admin tool.

**Recommendation: M2.** The stiffness is missing feedback **and** abrupt loading, not a lack of spectacle. M2 matches Overview’s existing 120ms hover language and the user’s 150–250ms constraint.

---

## 6. Recommended Login Design (L1 detail)

Implement later; do not code in the review session.

### 6.1 Layout

- Desktop `≥960px`: keep `grid-template-columns: minmax(340px, 42%) minmax(0, 1fr)`.
- Left panel: `background: var(--brand-primary)`. Inner column `max-width: 400px`. Optional decorative paper stack behind/beside the bullets, `aria-hidden="true"`, using white/tint rectangles and `--shadow-paper`. Keep the three current Vietnamese bullets.
- Right panel: `background: var(--bg-surface)` (or `linear-gradient` from `#ffffff` to `#f7fafc` using existing tokens only). Form width `min(420px, 100%)`.
- Card: `.auth-card` extending `.app-card` with `box-shadow: var(--shadow-paper)`, padding `28px 28px 24px`.
- Mobile `<960px`: show `.auth-brand-bar` (not the full aside): cobalt strip, `DF` mark, `DocFill`, `Document: Fill and Deliver`. Form below on `--bg-canvas` or white.

### 6.2 Form chrome

- Move all auth inline styles into `apps/web/src/features/auth/auth.css` (feature-local; preferred over editing `shared/ui`).
- Shared classes: `.auth-card`, `.auth-alert`, `.auth-dev-note`, `.auth-field-error`, `.auth-link`, `.auth-actions`, `.auth-footer`.
- Inputs: align radius to `--radius-md` (6px) on auth screens only, or globally if the team accepts an `app.css` change. Focus ring: `0 0 0 3px rgb(15 108 189 / 18%)` — cobalt, not purple.
- Error text uses `--status-danger-fg`. Success (reset mail sent) uses `--status-success-*`.
- Links: `.auth-link { color: var(--brand-primary); font-weight: 600; }` with hover underline.

### 6.3 Actions

- Primary: `Đăng nhập` / `Đăng ký` / reset submit, full width, `.app-btn-primary`.
- Divider label `hoặc` between password submit and Google, using `--text-muted`.
- Google: `.app-btn-secondary` plus existing Fluent or inline Google “G” mark; keep accessible name `Tiếp tục với Google`.
- Dev only: `.app-btn-ghost` `Vào nhanh chế độ Dev`. Short note: `Chế độ phát triển — có thể vào workspace ngay.` Do not put env var names in the primary visual hierarchy; keep them in a `<code>` disclosure or `title` if local debugging still needs them. Tests do not currently assert the long env sentence.

### 6.4 Copy

Keep current headings and primary verbs. Subhead may stay. Branding on the left stays `DocFill` and `Document: Fill and Deliver`.

### 6.5 Out of scope for login

- No new auth providers, no password visibility toggle unless a later pass wants it (nice, not required).
- No Firebase config changes.
- Do not restyle `/prototype`.

---

## 7. Recommended Motion Design (M2 detail)

Add to `tokens.css` (shared; team review):

```css
--motion-fast: 150ms;
--motion-base: 180ms;
--motion-slow: 220ms;
--ease-standard: cubic-bezier(0.2, 0, 0, 1);
```

Rules:

- Hover/focus: color, background, border, shadow only. Duration `--motion-fast`.
- Press: background `--brand-pressed` on primary buttons. No bounce.
- Page body: optional `.app-page-body` opacity 0→1 over `--motion-base` on route change. Do not animate sidebar width beyond the existing 120ms collapse.
- Popovers: 160–180ms fade + 4px rise. Exit may be instant to avoid close lag.
- Skeletons: keep existing shimmer; disable under reduced motion (already done in `shared-ui.css`).
- Forbidden: parallax, looping decorative motion on login, staggered card cascades, duration >250ms.

`prefers-reduced-motion: reduce` block in `base.css` or `app.css`:

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

A global reduce rule is acceptable here because the product currently has almost no motion; still verify skeletons and library pulse stop.

---

## 8. File Map

| File | Responsibility in this plan |
| :--- | :--- |
| `apps/web/src/features/auth/AuthLayout.tsx` | Brand panel structure, mobile brand bar, decorative paper (aria-hidden) |
| `apps/web/src/features/auth/LoginPage.tsx` | Remove inline styles; action hierarchy; keep handlers |
| `apps/web/src/features/auth/SignUpPage.tsx` | Same chrome as login |
| `apps/web/src/features/auth/ForgotPasswordPage.tsx` | Same chrome as login |
| `apps/web/src/features/auth/auth.css` | **Create.** Auth-only layout, alerts, links, actions |
| `apps/web/src/styles/tokens.css` | Motion tokens; no palette change |
| `apps/web/src/styles/app.css` | Auth layout rules today live here; either keep layout in `app.css` or move auth rules to `auth.css`. Button `:active`, input focus ring, popover motion. **Shared shell — team review.** |
| `apps/web/src/styles/base.css` | Global reduced-motion guard |
| `apps/web/src/styles/forms.css` | Replace leftover purple focus ring |
| `apps/web/src/features/library/library.css` | Replace leftover purple hover; reduced-motion for preview pulse |
| `apps/web/src/features/template-authoring/components/composer.css` | Replace leftover purple focus ring |
| `apps/web/src/app/AppShell.tsx` | Suspense fallback → skeleton; optional page-body class for fade |
| `apps/web/src/app/Sidebar.tsx` | No IA change; pressed/focus already partly styled |
| `apps/web/src/features/auth/useAuth.ts` | Optional: avoid `LP` flash by rendering a neutral avatar placeholder while `user` is null |
| `apps/web/src/features/library/LibraryPage.tsx` | Loading text → skeleton |
| `apps/web/src/features/presets/PresetsPage.tsx` | Loading text → skeleton |
| `apps/web/src/features/auth/__tests__/authFlow.test.tsx` | Keep role/name queries green; add class/brand assertions if layout changes |
| `apps/web/src/app/__tests__/app.test.tsx` | Still expects `Đăng nhập` and `/signup` |
| `apps/web/e2e/auth.pw.ts` | Still clicks `Đăng nhập`, `Đăng ký ngay`, `Tiếp tục với Google` |
| `apps/web/src/shared/ui/*` | **Avoid** unless skeleton API must change. Team review required if touched. |

---

## 9. Phased Implementation

Implement later on `feat/ui-login-motion`. Each phase should leave the app usable.

### Task 1: Token cleanup for leftover purple/indigo (shared CSS, team review)

**Files:**
- Modify: `apps/web/src/styles/tokens.css`
- Modify: `apps/web/src/styles/app.css` (`.app-input:focus` shadow)
- Modify: `apps/web/src/styles/forms.css` (`.doc-rich-editor:focus-within`)
- Modify: `apps/web/src/features/library/library.css`
- Modify: `apps/web/src/features/template-authoring/components/composer.css`

- [ ] Add `--motion-fast`, `--motion-base`, `--motion-slow`, `--ease-standard`, and `--focus-ring: 0 0 0 3px rgb(15 108 189 / 18%)`.
- [ ] Replace every `79, 56, 199` / `#4f38c7` focus or hover glow with `--focus-ring` / `--brand-tint`.
- [ ] Confirm live login email focus glow is cobalt, not purple.
- [ ] Run `npm run typecheck`; `npm run lint`; `npm test`; `npm run build` in `apps/web`.

**Done when:** Focus rings across shell, library, and editor match `--brand-primary`.

### Task 2: Auth layout and shared auth chrome (L1)

**Files:**
- Create: `apps/web/src/features/auth/auth.css`
- Modify: `apps/web/src/features/auth/AuthLayout.tsx`
- Modify: `apps/web/src/styles/app.css` (auth section) **or** move those rules into `auth.css`
- Modify: `apps/web/src/main.tsx` or `AuthLayout.tsx` to import `auth.css`

- [ ] Keep desktop split. Restyle brand panel with paper cue, keep current bullets.
- [ ] Right panel uses surface white; card uses `--shadow-paper`.
- [ ] Add mobile brand bar; stop hiding all DocFill identity below 960px.
- [ ] Import auth CSS once.
- [ ] Browser-check `/login`, `/signup`, `/forgot-password` at 1440×900, 1920×1080, and 390×844.

**Done when:** Login no longer looks like a flat blue poster plus a floating unshadowed card, and mobile still shows DocFill.

### Task 3: Login / signup / forgot form polish

**Files:**
- Modify: `apps/web/src/features/auth/LoginPage.tsx`
- Modify: `apps/web/src/features/auth/SignUpPage.tsx`
- Modify: `apps/web/src/features/auth/ForgotPasswordPage.tsx`
- Modify: `apps/web/src/features/auth/auth.css`
- Test: `apps/web/src/features/auth/__tests__/authFlow.test.tsx`
- Test: `apps/web/src/app/__tests__/app.test.tsx`

- [ ] Remove inline style objects; use auth classes.
- [ ] Unify links to `.auth-link`.
- [ ] Reorder actions: primary, `hoặc`, Google with mark, optional Dev ghost.
- [ ] Restyle alerts with status tokens.
- [ ] Keep field error messages; add `aria-invalid` on invalid inputs.
- [ ] Preserve button accessible names used by Vitest and Playwright.
- [ ] Run frontend verification commands.

**Done when:** Dev and Firebase login both look complete; Google remains reachable by the existing accessible name.

### Task 4: Interaction motion (M2, first half)

**Files:**
- Modify: `apps/web/src/styles/app.css`
- Modify: `apps/web/src/styles/base.css`
- Modify: `apps/web/src/features/library/library.css`

- [ ] Add `:active` for `.app-btn-primary` using `--brand-pressed`.
- [ ] Add 150ms hover transition to `.app-notif-bell`.
- [ ] Add popover enter motion for `.app-notif-popover` and `.app-profile-popover`.
- [ ] Add global reduced-motion guard.
- [ ] Disable `.lib-entry-preview-skeleton` pulse under reduced motion.
- [ ] Manually click primary buttons, sidebar items, bell, and profile; confirm no bounce.

**Done when:** Hover/press/focus feel responsive, and reduced-motion removes movement.

### Task 5: Loading and route smoothness (M2, second half)

**Files:**
- Modify: `apps/web/src/app/AppShell.tsx`
- Modify: `apps/web/src/features/library/LibraryPage.tsx`
- Modify: `apps/web/src/features/presets/PresetsPage.tsx`
- Modify: `apps/web/src/features/auth/useAuth.ts` and/or `AppShell.tsx` for avatar placeholder
- Test: existing library/preset/app tests that look for loading text — update only if the accessible `role="status"` label remains available to screen readers

- [ ] Replace Suspense fallback `<p>Đang tải…</p>` with `SkeletonList` while keeping `role="status"`.
- [ ] Replace library/preset plain loading lines with `SkeletonList`.
- [ ] While `user` is null, render a neutral avatar placeholder instead of `LP`.
- [ ] Optional: 180ms opacity fade on `.app-page-body` keyed by pathname. Skip if it causes test or focus issues.
- [ ] Walk `/app/overview` → `/app/tasks` → `/app/forms` → `/app/presets` and confirm no blank-canvas flash.

**Done when:** Hub pages keep layout while loading, and the header does not flash `LP`.

### Task 6: Verification and review gate

- [ ] `npm run typecheck`; `npm run lint`; `npm test`; `npm run build` in `apps/web`.
- [ ] If auth e2e environment is available: `npm run test:e2e` (Firebase emulator suite).
- [ ] Browser: login, signup, forgot-password, empty-submit errors, Dev quick login, then overview/tasks/library/presets.
- [ ] Request team review before merging any `tokens.css`, `app.css`, `base.css`, or `shared/ui` change.
- [ ] Do not update `docs/management/IMPLEMENTATION_STATUS.md` until the UI is implemented and verified.

---

## 10. Suggested Later Commit Sequence

Only when an implementer is asked to commit:

1. `fix: replace leftover purple focus rings with cobalt tokens`
2. `feat: restyle DocFill auth screens in the existing office shell language`
3. `feat: add subtle interaction motion and reduced-motion guards`
4. `fix: replace hub loading flashes with skeletons`

Do not commit from the 2026-12-20 review session.

---

## 11. Explicitly Not Done in the Review Session

- No production UI code written.
- No commits, no pushes, no `IMPLEMENTATION_STATUS.md` update.
- Dirty `feat/demo-seed` files in the main workspace were left untouched.
- Firebase-mode live login was not restarted; diagnosis used the running dev server plus `LoginPage.tsx`.
