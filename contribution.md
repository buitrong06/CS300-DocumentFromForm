
# Git Log Summary by Member

Source: `git-log.txt` — **207 commits** from **Nov 14 – Dec 21, 2026**, with 5–6 contributors.

---

## 1. buitrong-06 / buitrong06 (~49 commits)

**Role: Project lead, architecture/docs, Group B core features**

- **Repo foundation:** Initial commit, directory structure, Phase 0 shared foundation, frontend feature-slice refactor.
- **Docs & contracts:** Frozen the Group B workspace workflow contract, recorded DEC-024..026.
- **Group B features:**
  - TV1: Workspace membership and Task discussions (`feat/workspaces`).
  - TV4: Cross-Workspace Subtask delegation and field-scope policy.
  - TV2 permission/access alignment with DEC-026 and workflow fixes.
- **DOCX extraction & preview work:** Improved field extraction, multiline fill, bullet-list long text, money currency formatting, preview rendering, auto-fit A4 preview with zoom, read-only preview controls, click-to-select fields.
- **PA04/PA02 UI:** Figma UI application to PA04 workflows, field-review flows, PA02 polish, prototype removal.

---

## 2. Nguyen Huu Phuoc (~55 commits)

**Role: Infrastructure, auth, security gates, Mode A/B templates, UX polish**

- **Architecture & DB:** Established C4 baseline, domain specs, ER model; added 18-table SQLAlchemy models, Alembic migration, seed, and PostgreSQL CI check.
- **CI/API foundation:** FastAPI core setup, docker-compose Postgres, dev-bypass auth, skeleton routers, pytest setup, backend CI.
- **Authentication:** Firebase ID token verification + user sync, frontend login/signup/Google OAuth/password reset, async auth token provider, Playwright + Firebase Emulator E2E suite (DEC-027).
- **Submissions & Export:** UC-B04 submit, UC-B05 review, UC-A09 export (TV3); fixed history cursor pagination for ruff.
- **Documents & Templates:**
  - Mode A preset composition (outline storage, frame render/save, form editor UI, tests).
  - Preset frame preview, Mode B compliance on template import, Youth Union preset, preset field rendering as dotted blanks, DOCX edge-case fixes.
- **Deployment:** Containerized API, Cloudflare R2/GCS object storage, Firebase Hosting config.
- **UX/UI refinements:** Overview hierarchy, workspace/task navigation, bounded page width, notifications header bell, preset card grid, template creation stepper, document library search/filters, personal draft export, task cancellation, confirming due dates, hiding one-page pagers, login/loading motion.
- **Dev tooling:** Demo seed + guarded reset, gating Group B demo mocks to development only.

---

## 3. Le Gia Phuc (~26 commits)

**Role: Template rendering, form rules, Apply/Inbox feature, testing**

- **PA04 core:** Template lifecycle, personal drafts, rendering snapshots, deterministic final-export gate, local LibreOffice + optional Gotenberg renderer (DEC-022), migrations 0003/0004, ER docs sync.
- **Template authoring UI:** Field review, manual bindings/merge/rules, test mode, guided Draft editor with autosave/conflict handling, PDF preview, library.
- **DOCX field detection fixes:** Prevent overwriting fixed text, date grouping, bracket placeholders, blank boundary handling (ISS-008..011).
- **Form rules & templates:** Mode A rules and DOCX edge cases (#36, #38–#41), checkbox matching fix, relationship preservation, ISO date "ngày ngày" fix, ND30 all 15 document types, preset detail/DOCX import, Youth Union document numbers (DEC-028..030), sample presets.
- **Group B Apply/Inbox:** UC-B06 manual Apply backend (apply options, provenance logs, 409 conflict handling) + ApplyTab/Inbox UI, plus Playwright E2E.
- **Form responsiveness:** 2-second debounced PDF preview, number-input fix, removed minimum-length defaults, stripped UC labels/descriptions.

---

## 4. Bix2llets (<thuanphat4b@gmail.com>) (~50 commits)

**Role: Frontend architecture, TV2 Tasks & Drafts, demo mocking layer, UI revamp**

- **Frontend architecture:** Client architecture design, component fixes, integrated PA02 prototype screens, merged `figma-app` into `app` and renamed `fapp-*` → `app-*`, unified CSS/screens.
- **TV2 implementation (major):** Root Task creation, Assignments, per-recipient Drafts, Task Detail/Progress, cascading Cancel/Reassign, scoped validation, readonly locking, autosave; plus UI pages (CreateTask, MyTasks, TaskDetail, WorkspaceTasks) and tests.
- **Demo mocking layer:** Dev-only `/mock` routes and frontend demo switch (`demoPath`, `MockBadge`, mock UI bodies, pure logic + tests), then gated to dev only.
- **Task UX:** Assigner shown on task cards, shared `TaskCard`, fixed-parent back buttons, hidden assign button without permission.
- **UI work:** Revamped library view, removed prototype, Fluent-style UI update, double-column form configuration layout, Vietnamese translation, detached prototype, icons, scroll additions, "UI overview and task nav" refinements.

---

## 5. yiasop (~21 commits) — and Duy Huỳnh (6 merge commits)

**Likely the same member (Duy Huỳnh / yiasop); role: Communication feature, UI polish, cross-workspace subtasks, testing**

- **Cross-workspace subtasks:** SCRUM-173 feature — Cross-Workspace Subtasks & Field-Scope Policy.
- **Communication feature tests:** E2E tests, removed fixture mocks and added more tests (`test_communication`).
- **Rendering/template fixes:** Reject blank PDFs/cache, DOCX XML range mapping failure, template publish dry-run, DB transaction optimization, backend bug fixes, mypy strictness in tests.
- **UI work:** Submission tab/detail views, task screens, overview polish, sidebar mobile fix, drafts UX, enhanced form screen, "giao việc mới" fix, Vietnamese language fixes, submit action & export panel styling.
- **Duy Huỳnh** (<duy.hnk06@gmail.com>) authored 6 merge commits integrating PRs (communication tests, form-preset templates, rendering/template fixes, PA04 preview debounce), likely same person using a second identity.

---

## Contribution Snapshot (commit counts by author)

| Author | Commits |
| --- | --- |
| Nguyen Huu Phuoc | 55 |
| Bix2llets (both emails) | 50 |
| buitrong-06 / buitrong06 | 49 |
| Le Gia Phuc | 26 |
| yiasop | 21 |
| Duy Huỳnh | 6 |

**Overall:** Nguyen Huu Phuoc led infra/auth/templates/UX, buitrong-06 led docs/contracts/workspaces/extraction, Bix2llets led frontend architecture/TV2/mocks, Le Gia Phuc led PA04 rendering/Apply-Inbox/rules, and yiasop/Duy Huỳnh led subtasks/communication tests/UI polish.
