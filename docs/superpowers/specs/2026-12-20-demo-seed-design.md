# Local demo seed and reset

Date: 2026-12-20
Status: implemented (local demo seed)

## Intent

Local testing is slow because `python -m app.core.seed` only creates four dev users, one
Workspace, the built-in ND30 preset, one Tờ trình Template, and one personal Draft. Testers
also accumulate leftover click-through data. This design adds a development-only demo
catalog and an explicit local reset, without putting fixture rows into Alembic.

## Decisions

- **Alembic stays schema-only.** Seed data is never added to an existing revision and never
  shipped as a new `0008` data migration.
- **Three layers:**
  1. `alembic upgrade head` — tables.
  2. `python -m app.core.seed` — thin baseline used by CI and first-time local setup.
  3. Demo seed + local reset — rich catalog for manual testing.
- **Reset is explicit.** Normal seed stays idempotent. Reset rebuilds the local database and
  local object storage, then runs baseline seed and demo seed. It refuses to run unless
  `APP_ENV=development` and the database host is local (`127.0.0.1` or `localhost`).
- **Production stays clean.** Demo seed and reset refuse `APP_ENV=production`. Real users
  enter through Firebase and `POST /api/auth/sync`. After deploy, only reference data
  (built-in presets) may be loaded; fake `dev-user-*` rows are not copied onto real accounts.
- **Demo library presets:** `nd30-2020` and `doan-tncs-hcm` only. The other sample YAML
  files stay in Git for pytest and are not loaded into the demo database.
- **Twenty published Templates** from the PA02 corpus. Commit the twenty `.docx` files into
  the repository so teammates do not download Drive. Skip `VB-02` (`.gdoc`) and `VB-03`
  (`.doc`). The Drive folder currently totals about 0.78 MB.
- **Field review is curated.** Demo seed must not accept every detector proposal. Each
  committed Template ships with a reviewed Field list so a tester can open it and fill it.
- **Personas stay the existing four dev users.** Group B maps onto them instead of creating
  a second `ws-*` identity set:
  - `dev-user-001` Dev User: admin/assigner of the superior Workspace, owner of demo
    Templates and personal Drafts.
  - `dev-user-003` Member B: `can_assign`, Parent Task assignee, admin of the internal
    Workspace.
  - `dev-user-002` Member A: member; Subtask assignee in the internal Workspace.
  - `dev-user-004` Outsider: authenticated, not a member of either Workspace.
- **Two Workspaces:** superior Workspace for ordinary assignment, internal Workspace for
  cross-Workspace Subtask (`DEC-011`).
- **Group B catalog:** four Parent Tasks covering `in_progress`, submitted/awaiting
  review, `revision_needed`, and `approved`; one cross-Workspace Subtask with field
  scope; immutable Submissions and reviews that satisfy the latest-Submission rule;
  Inbox events for the personas who should see them.
- **Discussion:** a small `task_comments` set only: 2–3 messages on the shared channel
  of one Parent Task, 2 messages on one private Assigner ↔ Assignee channel, and 1
  message with a real Field `@mention`. No general chat outside Tasks.
- **Apply:** leave one approved Subtask Submission ready for the Parent Assignee to
  Apply. Do not pre-write `field_apply_logs`; testers perform Apply themselves.
- **Personal Drafts:** exactly three partially filled Drafts for `dev-user-001`, using
  three different published Templates. The seed does not create one Draft per Template.
- **Duplicate corpus files stay.** `BM-03`/`VB-05` and `BM-05`/`VB-06` may be
  byte-identical; both filenames are still committed and published as separate Templates
  so the library matches the Drive corpus names.
- **CI unchanged:** GitHub Actions still runs `alembic upgrade head && alembic check &&
  python -m app.core.seed`. Demo seed is local-only.

## Catalog files

Commit the twenty `.docx` files under `docs/seed/templates/`, keeping the original corpus
filenames. Add `docs/seed/templates/README.md` listing each file, the intended published
Template name, and whether it is ND30, BM, or VB.

Source corpus on Drive: `CS300 Materials/PA02 — Kho văn bản mẫu (22 tài liệu)`.

Committed files:

- `BM-01` … `BM-06`
- `NĐ30-01` … `NĐ30-10`
- `VB-01`, `VB-04`, `VB-05`, `VB-06`

Not committed: `VB-02` (`.gdoc` shortcut), `VB-03` (legacy `.doc`).

## Commands

From `apps/api`:

```bash
python -m app.core.seed
python -m app.core.demo_seed
python -m app.core.reset_dev
```

`demo_seed` requires the baseline seed first. Re-running `demo_seed` is idempotent: existing
catalog rows are left in place. `reset_dev` is the way to clear leftover local data.

Optional helper: `.local/dev-up.ps1 -Seed` continues to run the baseline seed. A later
`-DemoSeed` switch may call `demo_seed` after baseline; reset stays a separate explicit
command.

## Architecture

- Keep `apps/api/app/core/seed.py` as the thin baseline.
- Add `apps/api/app/core/demo_seed.py` for presets, Templates, Drafts, Workspaces, Tasks,
  Subtasks, Submissions, reviews, Discussion comments, and Inbox events.
- Add `apps/api/app/core/reset_dev.py` for the guarded local wipe.
- Load `doan-tncs-hcm` through the existing sample-preset resolver, not by copying YAML
  blocks by hand.
- Create uploaded-DOCX Templates through the real template lifecycle (`FormGenerationStore`,
  reviewed Fields, `publish_template`) so preview/export still have a source artifact.
- Group B rows follow `COMMUNICATION_DOMAIN.md` and `DEC-010`: independent Assignment +
  Draft per recipient, append-only Submissions, latest-Submission review rule, Subtask
  `task_field_scopes`, no auto-Apply.
- Tests and E2E keep using `tests/fixtures/workspace_workflow.py`. Demo seed may reuse
  scenario ideas from that fixture, but it writes through application services where those
  services already exist, and it uses the four `dev-user-*` identities.

## Error handling

- Missing committed `.docx` → fail with the filename.
- Baseline preset or users missing → tell the operator to run `python -m app.core.seed`.
- Reset against a non-local database or non-development env → exit non-zero, change nothing.
- Detector output is not trusted as the published Field list.

## Verification

- Pytest: demo seed is idempotent; reset refuses production and remote DB URLs; demo
  library lists exactly the two presets; twenty Templates are published with source
  artifacts; Group B personas see the expected Tasks; Outsider cannot see Workspace Tasks.
- Existing CI seed job still passes with the thin baseline.
- Manual: reset local DB, open `/app/forms`, switch `dev-user-001` / `002` / `003` / `004`,
  and walk Template fill, Task submit/review, Subtask, Discussion, Apply, and Inbox.

## Out of scope

- Seeding production or staging Firebase accounts.
- Loading the four test-only sample presets into the demo library.
- Changing Alembic history.
- Auto-reset on every `dev-up`.
- Committing runtime files from `apps/api/storage/`.
