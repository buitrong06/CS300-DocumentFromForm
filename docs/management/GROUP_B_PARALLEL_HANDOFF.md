# Group B Parallel Implementation Handoff (PR Phase 0)

> **Purpose:** Practical developer playbook for 5 team members (`TV1`–`TV5`) implementing Group B (`UC-B01`–`UC-B08`, `UC-A09 A4`) in parallel after PR #14 (`chore/group-b-shared-foundation`, merged on `main` at `906c001`).
> **Authoritative Spec:** [`WORKSPACE_WORKFLOW_CONTRACT.md`](../analysis-and-design/WORKSPACE_WORKFLOW_CONTRACT.md) · [`DECISIONS.md`](DECISIONS.md) (`DEC-024`–`DEC-026`) · [`AGENTS.md`](../../AGENTS.md).

---

## 1. What PR Phase 0 Already Provides

| Layer | File Paths | What Is Ready to Use |
|---|---|---|
| **DB Migration `0005` (`DEC-026`)** | `apps/api/alembic/versions/20261203_0005_task_comments_assignment_channel.py`<br>`apps/api/app/core/models/{tasks,submissions}.py` | Adds `UNIQUE(id, task_id)` on `task_assignments`, nullable `task_comments.assignment_id`, composite FK `(assignment_id, task_id) → task_assignments(id, task_id)` (`ON DELETE RESTRICT`), and two-channel discussion indexes. |
| **BE Error & Pagination Helpers** | `apps/api/app/shared/errors.py`<br>`apps/api/app/shared/pagination.py` | `raise_api_error(...)` returning `{detail: {code, message, field_errors?, validation?}}`; `Page[T]`, `encode_cursor`, `decode_cursor` (`422 INVALID_CURSOR`), `build_page`. |
| **BE Frozen Wire Contracts** | `apps/api/app/contracts/workspace_workflow.py` | Frozen Pydantic models: `WorkspaceView`, `WorkspaceMemberView`, `TaskSummary`, `AssignmentView`, `TaskDetail`, `AssignmentEditorContext`, `ReviewView`, `SubmissionDetail`, `TaskCommentView`, `WarningView`, `NotificationView`. |
| **BE Typed Event Emitters** | `apps/api/app/modules/notifications/events.py` | 7 typed `emit_*` functions writing standardized `activity_events` rows consumed by TV5. |
| **BE Interface Stubs & Routers** | `apps/api/app/modules/{workspaces,tasks,submissions,notifications}/`<br>`apps/api/app/main.py` | 4 cross-module stub modules and 7 per-owner FastAPI routers already wired into `main.py`. |
| **FE Shared Client & TS Types** | `apps/web/src/shared/api/http.ts`<br>`apps/web/src/shared/api/contracts.ts` | Extended `ApiError` (`code`, `fieldErrors`, `validation`), `apiVoid` for `204 No Content`, and 1:1 TypeScript mirrors for all Group B contracts. |
| **FE Route Shell (5 Feature Folders)** | `apps/web/src/figma-app/{FigmaApp.tsx,navigation.ts}`<br>`apps/web/src/features/{workspaces,tasks,submissions,subtasks,apply-inbox}/` | All Group B routes (`/app/workspaces`, `/app/workspaces/:workspaceId`, `/app/workspaces/:workspaceId/tasks/new`, `/app/tasks`, `/app/tasks/:taskId`, `/app/tasks/:taskId/submissions/:submissionId`, `/app/inbox`) pre-registered to 5 isolated feature folders. |
| **Shared Pytest Fixture** | `apps/api/tests/fixtures/workspace_workflow.py` | Isolated PostgreSQL fixtures (`workflow_sessions`, `workflow_scenario`, `workflow_client`, `auth_headers(user)`) covering 2 Workspaces, 6 personas, Root Task, cross-workspace Subtask, 2 Submissions, and Apply target Draft. |

---

## 2. Task Split & File Ownership Matrix (`TV1`–`TV5`)

> **Merge-Conflict Rule:** Edit only the files under your owned BE/FE columns. Do not modify `apps/api/app/contracts/`, `apps/web/src/shared/api/`, `apps/api/app/main.py`, or `FigmaApp.tsx` without team review.

| Owner & Branch | UCs & Scope | Owned Backend Files | Owned Frontend Files | Stubs Implemented vs. Consumed |
|---|---|---|---|---|
| **TV1**<br>`feat/b-workspaces-discussion` | **Workspaces & Members:** `GET/POST /api/workspaces`, `GET /api/workspaces/{id}`, `GET/POST/PATCH/DELETE /api/workspaces/{id}/members`<br>**Two-Channel Discussion (`UC-B07`, `DEC-026`):** `GET/POST /api/tasks/{id}/comments`, `GET /api/tasks/{id}/mention-options` | `modules/workspaces/` (`router.py`, `policy.py`, services)<br>`modules/tasks/comments_router.py` (+ comments service) | `features/workspaces/` (`WorkspacesPage`, `WorkspaceDetailPage`, `TaskDiscussion`) | **Implement:** `workspaces.policy.{require_workspace_member, require_can_assign}`<br>**Consume:** `tasks.access.get_task_access`, `tasks.scope.resolve_task_field_scope`, `submissions.queries.get_visible_submission`, `emit_task_comment_created` |
| **TV2**<br>`feat/b-tasks-progress-draft` | **Root Task (`UC-B01`, `DEC-024`):** `POST /api/workspaces/{id}/tasks`<br>**My Tasks & Assigned Drafts (`UC-B02`):** `GET /api/me/assignments`, `GET /api/tasks/{id}`, scoped `GET/PUT /api/drafts/{id}` + Draft preview/export<br>**Progress / Cancel / Reassign (`UC-B08`):** `GET /api/workspaces/{id}/tasks`, `GET /api/tasks/{id}/progress`, `POST .../cancel`, `POST .../reassign` | `modules/tasks/` (`router.py`, `access.py`, services)<br>Extend `modules/drafts/` & Draft branch of `modules/rendering/` | `features/tasks/` (`CreateTaskPage`, `MyTasksPage`, `WorkspaceTasksList`, `TaskDetailPage`)<br>Extend `features/document-filling/` (embed TV3's `<SubmitAssignmentAction />`) | **Implement:** `tasks.access.{get_task_access, get_assignment_access}`<br>**Consume:** `workspaces.policy.*`, `tasks.scope.resolve_task_field_scope`, `emit_task_assigned`, `emit_assignment_created`, `emit_task_cancelled`, `emit_assignment_cancelled` |
| **TV3**<br>`feat/b-submit-review-export` | **Submit (`UC-B04`, `DEC-025`):** `POST /api/submissions`<br>**Review (`UC-B05`):** `GET /api/assignments/{id}/submissions`, `GET /api/submissions/{id}`, `POST /api/submissions/{id}/review`<br>**Submission Export (`UC-A09 A4`):** `POST /api/submissions/{id}/renders/preview`, `POST /api/submissions/{id}/exports` + Submission branch of `GET /api/render-snapshots/{id}/content` | `modules/submissions/` (`router.py`, `queries.py`, services)<br>Add Submission branch in `modules/rendering/` | `features/submissions/` (`SubmissionDetailPage`, `SubmissionsTab`, `SubmitAssignmentAction`) | **Implement:** `submissions.queries.{get_visible_submission, list_approved_apply_sources}`<br>**Consume:** `tasks.access.get_assignment_access`, `tasks.scope.resolve_task_field_scope`, `emit_submission_created`, `emit_submission_reviewed` |
| **TV4**<br>`feat/b-subtasks-scope` | **Subtasks (`UC-B03`, `DEC-026`):** `GET/POST /api/assignments/{id}/subtasks`, `GET /api/assignments/{id}/subtask-options` | `modules/tasks/` (`subtasks_router.py`, `scope.py`, subtasks service) | `features/subtasks/` (`SubtasksTab` + Create Subtask form/modal) | **Implement:** `tasks.scope.resolve_task_field_scope`<br>**Consume:** `workspaces.policy.require_can_assign`, `tasks.access.get_assignment_access`, `emit_task_assigned`, `emit_assignment_created` |
| **TV5**<br>`feat/b-apply-inbox` | **Manual Apply (`UC-B06`):** `GET /api/tasks/{id}/apply-options`, `POST /api/apply`<br>**Inbox MVP (`DEC-026`):** `GET /api/me/notifications` | `modules/submissions/apply_router.py` (+ apply service)<br>`modules/notifications/router.py` (+ query service) | `features/apply-inbox/` (`ApplyTab`, `InboxPage`) | **Consume:** `tasks.access.get_task_access`, `tasks.scope.resolve_task_field_scope`, `submissions.queries.list_approved_apply_sources` |

---

## 3. Standardized `activity_events` Payload Reference (`events.py`)

| `event_type` | Emitter Helper | Inbox Audience (`actor_id != me` + active membership) |
|---|---|---|
| `TaskAssigned` | `emit_task_assigned(...)` | Audit trail only (not surfaced as a duplicate Inbox row). |
| `AssignmentCreated` | `emit_assignment_created(...)` | `payload.assignee_id` → `/app/tasks/:taskId` |
| `TaskCancelled` | `emit_task_cancelled(...)` | Every ID in `payload.affected_assignee_ids` → `/app/tasks/:taskId` |
| `AssignmentCancelled` | `emit_assignment_cancelled(...)` | `payload.assignee_id` → `/app/tasks/:taskId` |
| `SubmissionCreated` | `emit_submission_created(...)` | `payload.assigner_id` → `/app/tasks/:taskId/submissions/:submissionId` |
| `SubmissionApproved` / `RevisionRequested` | `emit_submission_reviewed(...)` | `payload.assignee_id` → `/app/tasks/:taskId/submissions/:submissionId` |
| `TaskCommentCreated` | `emit_task_comment_created(...)` | Shared (`assignment_id=None`): Assigner + active Assignees → `?tab=discussion`. Private (`assignment_id!=None`): sole counterparty → `?tab=discussion&assignmentId=:aid`. |

---

## 4. Local Setup, Shared Fixture Usage & Verification Gates

1. **Sync `main` and apply migration `0005`:**
   ```bash
   git checkout main && git pull origin main
   cd apps/api && alembic upgrade head
   ```
2. **Use `workflow_scenario` in PostgreSQL tests:**
   ```python
   from tests.fixtures.workspace_workflow import (
       WorkflowScenario,
       auth_headers,
       workflow_client,
       workflow_scenario,
       workflow_sessions,
   )

   def test_example(workflow_client, workflow_scenario: WorkflowScenario) -> None:
       res = workflow_client.get("/api/workspaces", headers=auth_headers(workflow_scenario.assigner))
       assert res.status_code == 200
   ```
   Available personas in `workflow_scenario`: `admin` (WS A admin, non-participant on `root_task`), `assigner` (WS A `can_assign`), `assignee_a` (Parent Assignee in WS A & admin in WS B), `assignee_b` (2nd Assignee on `root_task`), `subtask_assignee` (WS B member only), `outsider` (outside both Workspaces).
3. **Integration order:**
   - **Milestone 1:** TV1 (Workspaces + Discussions) + TV2 (Root Task + Progress + Assigned Draft) + TV3 (Submit + Review) + TV5 (basic Inbox).
   - **Milestone 2:** TV4 (Subtasks + Scope) + TV5 (Manual Apply + Cancel notifications) + TV3 (Submission Export) + TV2 (Cascading Cancel + Reassign).
4. **Mandatory checks before opening a PR:**
   ```bash
   # Backend (inside apps/api):
   ruff check . && mypy . && pytest

   # Frontend (inside apps/web):
   npm run typecheck && npm run lint && npm test && npm run build
   ```

---

## 5. Per-Member Implementation Playbooks & Technical Guardrails (`TV1`–`TV5`)

### TV1 — Workspaces, Memberships & Two-Channel Discussions (`feat/b-workspaces-discussion`)

**Implementation Order**
1. **Milestone 1 (deliver first to unblock TV2 & TV4):** Implement `modules/workspaces/policy.py` (`require_workspace_member`, `require_can_assign`) and Workspace + Membership CRUD in `modules/workspaces/router.py` + UI (`WorkspacesPage`, `WorkspaceDetailPage`).
2. **Milestone 1/2:** Implement two-channel Task discussions in `modules/tasks/comments_router.py` (`GET/POST /api/tasks/{id}/comments`, `GET /api/tasks/{id}/mention-options`) and UI component `TaskDiscussion.tsx`.

**Critical Technical Guardrails**
- **Workspace admin guards:** Only Workspace `admin` may call `POST/PATCH/DELETE /members` (regular members receive `403`; outsiders receive `404`). Block removing the last `admin` with `409 LAST_WORKSPACE_ADMIN`. Duplicate member returns `409 MEMBER_ALREADY_EXISTS`; unknown email or inactive user returns `422 MEMBER_NOT_ELIGIBLE`.
- **DELETE `204` on FE:** Use `apiVoid(...)` from `shared/api/http.ts` (never `apiJson` which expects a JSON body).
- **Two-channel isolation (`DEC-026`):**
  - `assignment_id = None` (Shared channel): Assigner and all Assignees on the Task may read/post while `task.status == "active"`; **reject any `type="submission"` mention with `422 INVALID_MENTION`**.
  - `assignment_id = <id>` (Private channel): Verify `(assignment_id, task_id)` belongs to this Task and actor is **either `task.assigner_id` or `assignment.assignee_id`** — return **`404`** for sibling Assignees and non-participating Workspace admins! Allow `type="submission"` mentions **only** for Submissions belonging to that exact `assignment_id`.
- **Unicode code-point mention spans:** Validate `offset` and `length` against Python `len(body)` (code points, matching JS `[...body].length`, **NOT** UTF-16 `body.length`). Test both BE & FE against the contract vector `{"body": "😀 Hỏi @Kinh phí", "mentions": [{"offset": 6, "length": 9, ...}]}`.
- **Events:** Call `emit_task_comment_created(..., assignment_id=comment.assignment_id)` inside the same transaction as comment insert.

**Developing Independently Before Merge**
- Mock `get_task_access`, `resolve_task_field_scope`, and `get_visible_submission` (or provide minimal local test doubles via `monkeypatch`) until TV2/TV3/TV4 merge their implementations.

**Required PR Tests**
- Workspace creation (creator is `admin` + `can_assign=true`), member add/patch/delete (`204`), `403` for non-admin, `409 LAST_WORKSPACE_ADMIN`, `409 MEMBER_ALREADY_EXISTS`, `422 MEMBER_NOT_ELIGIBLE`, and `404` after removal.
- Shared vs. Private comment channels: `404` for outsider, `404` for non-participating Workspace `admin`, `404` for Assignee A accessing Assignee B's private channel, `422 INVALID_MENTION` for submission mention in shared channel, `403` posting on cancelled Task, and emoji code-point span test.

---

### TV2 — Root Tasks, My Tasks, Assigned Drafts & Progress/Cancel/Reassign (`feat/b-tasks-progress-draft`)

**Implementation Order**
1. **Milestone 1 (deliver first to unblock TV1, TV3, TV4, TV5):** Implement `modules/tasks/access.py` (`get_task_access`, `get_assignment_access`), `POST /api/workspaces/{id}/tasks`, `GET /api/me/assignments`, `GET /api/tasks/{id}`, `GET /api/workspaces/{id}/tasks`, `GET /api/tasks/{id}/progress`, and FE pages (`CreateTaskPage`, `MyTasksPage`, `WorkspaceTasksList`, `TaskDetailPage`).
2. **Milestone 1/2:** Extend `modules/drafts/` (`GET/PUT /api/drafts/{id}` with `assignment_context`) + Draft branch of `modules/rendering/` (scoped preview/export) + wire `DraftEditorPage` (embedding TV3's `<SubmitAssignmentAction />`).
3. **Milestone 2:** Implement `POST /api/tasks/{id}/cancel`, `POST /api/assignments/{id}/cancel`, and `POST /api/assignments/{id}/reassign`.

**Critical Technical Guardrails**
- **Admin Visibility (`DEC-026`):** In `get_task_access`, if actor is Workspace `admin` and neither Assigner nor Assignee, set `capabilities = TaskCapabilities(can_cancel=True, can_view_progress=True, can_view_submissions=False, can_create_subtask=False, can_apply=False, can_view_discussion=False, can_comment=False)`, and null out `draft_id` and `latest_submission_id` on every `AssignmentView` returned in `/progress`!
- **Atomic Task Creation (`DEC-024`):** One published `template_id` owned by the Assigner; unique non-empty `assignee_ids`; all recipients must be active members of `workspace_id`. Create Task + Assignments + isolated Drafts (`is_personal=false`) + `emit_task_assigned` + `emit_assignment_created` in one transaction; any invalid recipient rolls back everything with `422 INVALID_ASSIGNEE`.
- **Subtask Draft `PUT` & Frozen `readonly` (`DEC-026`):**
  - Reject any key in `PUT /api/drafts/{id}` outside `scope.editable_field_keys` with `422 FIELD_OUT_OF_SCOPE`.
  - When updating `draft.field_values`, **merge and preserve** existing `readonly` keys stored in the DB so frozen context is never wiped out!
  - Compute `required_complete`, `required_total`, `checked_field_keys`, and validation findings strictly on `editable` fields.
- **Subtask Draft Preview & Final Export (`DEC-016`, `DEC-026`):** Render the full template skeleton using `editable` + `readonly` values (leaving unscoped placeholders blank), and enforce the `editable`-only required-field gate at **both** `validation/service.py` and `docx_filler.py` so unscoped/readonly required fields never block Subtask Final Export.
- **Lock Order & Transitions:** Always acquire locks in order **`Task → Assignment → Draft`**. Draft save transitions: `assigned → in_progress`, `revision_needed → in_progress`, while `submitted`/`approved` keep their status. Set `can_submit = False` when `task.status == "cancelled"` or `assignment.status in ("approved", "cancelled")` (`DEC-025`).
- **Cascading Cancel & Reassign (`DEC-012`, `DEC-026`):** Cancelling a Task or Assignment updates non-terminal Assignments to `cancelled`, cascades `status="cancelled"` recursively to active Child Subtasks under those cancelled Assignments, and calls `emit_task_cancelled` / `emit_assignment_cancelled`. Reassigning a Subtask copies frozen `readonly` values from the old Draft to the new Draft with empty `editable` fields; reject `approved`/`cancelled` with `409 ASSIGNMENT_NOT_REASSIGNABLE` and duplicate `(task_id, assignee_id)` with `409 ASSIGNEE_ALREADY_ASSIGNED`.
- **PDF Preview Auth:** Load Draft PDF preview via `apiDownload(content_url)` + Blob URL (revoke on change/unmount).

**Required PR Tests**
- Multi-recipient Task creation (1 Task, 2 Assignments, 2 Drafts; rollback on invalid assignee).
- Admin visibility (`can_cancel` & `can_view_progress` only; `draft_id=null`, `latest_submission_id=null`; `404` on Assignee Draft).
- Subtask Draft `GET`/`PUT` (`422 FIELD_OUT_OF_SCOPE` on `readonly`/hidden keys, `readonly` values preserved after save, Subtask Final Export allowed when hidden required field is blank).
- Progress counts & `overdue` computation, cascading cancel to active Subtasks + event emission, and `reassign` (preserving history & `readonly` context, `409 ASSIGNMENT_NOT_REASSIGNABLE`, `409 ASSIGNEE_ALREADY_ASSIGNED`).

---

### TV3 — Submit, Review, Submission History & Submission Export (`feat/b-submit-review-export`)

**Implementation Order**
1. **Milestone 1 (deliver `queries.py` early for TV1 & TV5):** Implement `modules/submissions/queries.py` (`get_visible_submission`, `list_approved_apply_sources`), `POST /api/submissions`, `GET /api/assignments/{id}/submissions`, `GET /api/submissions/{id}`, `POST /api/submissions/{id}/review`, and FE components (`SubmitAssignmentAction`, `SubmissionsTab`, `SubmissionDetailPage`).
2. **Milestone 2:** Implement `POST /api/submissions/{id}/renders/preview`, `POST /api/submissions/{id}/exports`, and add the `Submission` lookup + authorization branch to `GET /api/render-snapshots/{id}/content` in `modules/rendering/`.

**Critical Technical Guardrails**
- **Terminal `approved` Guard (`DEC-025`):** Under `Task → Assignment → Draft` row locks, reject Submit with `409 ASSIGNMENT_CANCELLED` if cancelled, or `409 ASSIGNMENT_ALREADY_APPROVED` if already `approved`! Never lock the Draft after Submit.
- **Scoped Snapshot (`DEC-026`):** For a Subtask, run deterministic validation strictly on `scope.editable_field_keys` (return `422 SUBMISSION_BLOCKED` with `detail.validation` on failure; LLM findings never block), and build `field_values_snapshot` containing **ONLY `editable` field keys** (explicitly exclude `readonly` keys from `draft.field_values`).
- **Latest-Submission Review Lock (`DEC-010`):** Lock `TaskAssignment` (`FOR UPDATE`) before checking `submission.id == assignment.latest_submission_id` and uniqueness in `submission_reviews`. Return `409 SUBMISSION_NOT_LATEST` if a newer snapshot exists, `409 REVIEW_ALREADY_EXISTS` if already reviewed, and `422` if `decision == "revision_requested"` with empty/whitespace-only `feedback`.
- **Rendering Outside Transactions (`AGENTS.md #10`):** Close the DB transaction before invoking LibreOffice / Gotenberg; re-verify caller authorization before returning rendered bytes. Persist `RenderSnapshot` with `submission_id = submission.id`, `draft_id = None`, `source_draft_version = None`.
- **PDF Preview Auth:** Fetch preview via `apiDownload(content_url)` into a Blob object URL for `<iframe>` and call `URL.revokeObjectURL(...)` on change/unmount.
- **Events:** Emit `emit_submission_created` on Submit and `emit_submission_reviewed` on Review inside the same transaction.
- **Note on DOCX Render Tests:** `workflow_scenario.template` has `source_artifact_id = None` for fast non-render tests; for real PDF/DOCX export tests, seed a renderable template using `build_supported_preset_docx` (as in `tests/pa04/`).

**Required PR Tests**
- Submit creates immutable snapshot (later Draft edits do not mutate snapshot), re-submit while `submitted`/`revision_needed` updates `latest_submission_id`, Submit after `approved` returns `409 ASSIGNMENT_ALREADY_APPROVED`, Subtask snapshot excludes `readonly` & unscoped fields, `409 DRAFT_VERSION_CONFLICT`, `422 SUBMISSION_BLOCKED`.
- Review happy paths (`approved`, `revision_requested`), `409 SUBMISSION_NOT_LATEST` race, `409 REVIEW_ALREADY_EXISTS`, `404` for non-participating Workspace `admin` and sibling Assignee.
- Submission preview & DOCX/PDF export (`RenderSnapshot` XOR columns valid, `Content-Disposition` / `X-Render-Snapshot-Id` / `X-Artifact-SHA256` headers present, `404` for unauthorized download).

---

### TV4 — Cross-Workspace Subtasks & Field-Scope Policy (`feat/b-subtasks-scope`)

**Implementation Order**
1. **Milestone 1 (deliver `scope.py` first to unblock TV1, TV2, TV3):** Implement `modules/tasks/scope.py` (`resolve_task_field_scope`) with unit/PostgreSQL tests for both Root Tasks (`is_scoped=False`, all template fields editable) and Subtasks (`is_scoped=True`, partitioned `editable` & `readonly`).
2. **Milestone 2:** Implement `GET /api/assignments/{id}/subtask-options`, `GET /api/assignments/{id}/subtasks`, `POST /api/assignments/{id}/subtasks` in `modules/tasks/subtasks_router.py`, plus `SubtasksTab.tsx` and Subtask creation UI.

**Critical Technical Guardrails**
- **Cross-Workspace Authorization Bridge (`DEC-011`):** Actor must be the active `assignee_id` on `parent_assignment_id` (and `parent_assignment` + parent `Task` must not be `cancelled`, else `409 PARENT_ASSIGNMENT_CANCELLED`) **AND** hold `can_assign` (or `admin`) in the target `workspace_id`, where every `assignee_id` in `assignee_ids` is an active member. Never expose Parent Task metadata or superior Workspace details to Subtask Assignees.
- **Monotonic Scope Narrowing (`DEC-026`):** Compute parent scope via `resolve_task_field_scope(db, parent_task.id, parent_task.template_id)`:
  - Parent `editable` → `allowed_access_modes = ["editable", "readonly"]` (or omitted = hidden).
  - Parent `readonly` → `allowed_access_modes = ["readonly"]` (never `editable`!).
  - Parent hidden → excluded from `subtask-options` and rejected with `422 INVALID_FIELD_SCOPE` if submitted.
  - `editable_template_field_ids` must be non-empty and disjoint from `readonly_template_field_ids`.
- **Frozen `readonly` Copy (`DEC-026`):** Inside the creation transaction, read `parent_draft.field_values` and initialize every new child Draft's `field_values` with **only** the `readonly` field keys present in `parent_draft.field_values`. Leave `editable` fields empty and **never** copy omitted/hidden fields. Never mutate `parent_draft`.
- **Warnings (`DEC-026`):**
  - `FIELD_OVERLAP`: compare `editable_template_field_ids` **only** against `active` sibling Subtasks with the same `parent_assignment_id` readable by the caller (never against cancelled Subtasks or another Parent Assignee's Subtasks).
  - `DUE_AFTER_PARENT`: emit when both `due_at` and `parent_task.due_at` are set and `due_at > parent_task.due_at`.
  - Warnings are non-blocking (`201` still succeeds).
- **Events:** Emit `emit_task_assigned(..., kind="subtask")` and one `emit_assignment_created(...)` per Subtask Assignment in the same transaction.

**Required PR Tests**
- `resolve_task_field_scope` for Root Task vs. 2nd-tier Subtask vs. 3rd-tier nested Subtask.
- Cross-workspace Subtask creation succeeds, freezes `readonly` values into child Drafts, omits unselected parent `readonly` fields, and rejects permission escalation (`readonly → editable` returns `422 INVALID_FIELD_SCOPE`).
- `FIELD_OVERLAP` emitted for active sibling under same `parent_assignment_id`, omitted for cancelled sibling and other Parent Assignment's Subtasks; `DUE_AFTER_PARENT` emitted when later than parent; `409 PARENT_ASSIGNMENT_CANCELLED` when parent is cancelled.

---

### TV5 — Manual Apply & In-App Inbox Notifications (`feat/b-apply-inbox`)

**Implementation Order**
1. **Milestone 1:** Implement `GET /api/me/notifications` in `modules/notifications/router.py` and `InboxPage.tsx` (consuming all 7 event types written by `events.py`).
2. **Milestone 2:** Implement `GET /api/tasks/{id}/apply-options` and `POST /api/apply` in `modules/submissions/apply_router.py`, plus `ApplyTab.tsx`.

**Critical Technical Guardrails**
- **Manual Apply Provenance & Optimistic Locking (`DEC-010`, `DEC-017`):**
  - Lock in strict order **`Task → Assignment → Draft`** (`parent_draft_id`). Verify `parent_draft.version == expected_parent_draft_version` (else `409 DRAFT_VERSION_CONFLICT`).
  - Support both modes: **Parent Assignee** (target = `parent_assignment.draft_id`; sources = approved Subtask Submissions under `parent_assignment_id`) and **Root Assigner** (target = selected Personal Draft owned by Root Assigner with same `template_id`; sources = approved Submissions on Root Tasks created by Root Assigner on that `template_id`).
  - Validate every `source_submission_id` is `approved`, belongs to the authorized source set, and contains `target_template_field_id`'s `field_key` in `field_values_snapshot` (else `422 INVALID_APPLY_SOURCE`). Verify `target_template_field_id` is `editable` on the target Draft.
  - `direct` requires `len(source_submission_ids) == 1` and copies the source field value; `combine`/`rewrite` require at least 1 source and validate `value_after` as a string matching the target field's editor format (including rich-text JSON string for `long_text`).
  - Update only the single target `field_key` in `parent_draft.field_values`, increment `parent_draft.version`, and insert 1 `FieldApplyLog` (`parent_draft_version_before`, `parent_draft_version_after`, `value_before`, `value_after`, `apply_mode`) + N `FieldApplySource` rows in the same transaction.
  - UI must display current value vs. incoming value and require explicit confirmation whenever `current_value` is non-empty.
- **Inbox Read-Time Authorization (`DEC-026`):**
  - Always exclude `actor_id == CurrentUserId` and `event_type == "TaskAssigned"`.
  - Match each `event_type` strictly to its target recipient (see Section 3 table) — **never** show Submission or Comment events to non-participating Workspace admins, and **never** leak Private channel (`assignment_id != None`) comments to sibling Assignees!
  - Re-verify active Workspace membership at read time so removed members immediately see 0 notifications from that Workspace.
  - Include `TaskCancelled` / `AssignmentCancelled` notifications for affected Assignees (`href = "/app/tasks/:taskId"`).
  - Do **not** add `read/unread` columns or tables in MVP.

**Required PR Tests**
- Apply `direct` (1 source) and `combine`/`rewrite` (2 sources → 1 `FieldApplyLog` + 2 `FieldApplySource` rows), Root Assigner mode with Personal Draft, `409 DRAFT_VERSION_CONFLICT`, `422 INVALID_APPLY_SOURCE` (unapproved or out-of-scope source), and assertion that source Submissions & Parent Assignment status remain unchanged.
- Inbox returns only targeted events per persona (`AssignmentCreated`, `TaskCancelled`, `AssignmentCancelled`, `SubmissionCreated`, `SubmissionApproved`, `RevisionRequested`, `TaskCommentCreated` shared vs. private), excludes self-actions (`actor_id == me`), excludes non-participating Workspace `admin` from Submission/Comment items, hides all items after Workspace membership removal, and paginates deterministically with `cursor`.
