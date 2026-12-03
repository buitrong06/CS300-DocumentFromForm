# Workspace Workflow Contract

**Status** — Frozen (all 7 business decisions resolved under `DEC-024`–`DEC-026`; shared foundation merged in PR #14). **Baseline** — `origin/main` at `906c001`.

This contract maps `UC-B01`–`UC-B08` to UI routes, contextual permissions, API endpoints, post-action state transitions, and acceptance criteria. Scope covers Workspace & membership management, Task assignment, Subtask delegation, Submit, Review, manual Apply, two-channel Task discussions, progress tracking, and in-app notifications. Exporting a Submission belongs to `UC-A09 A4`. Scheduled deadline reminders are deferred post-MVP per `DEC-003`.

All resolved decisions are summarized under **Frozen Decisions** below. [Use Case Specification](../requirements/use-case-specification.md) · [Communication Domain](COMMUNICATION_DOMAIN.md) · [Database Overview](database-overview.md) · [Decisions](../management/DECISIONS.md) · [Parallel Handoff Guide](../management/GROUP_B_PARALLEL_HANDOFF.md)

## Baseline Alignment with `main`

| Area | Current State & Integration Points |
|---|---|
| **Auth, data & shared schemas** | Uses `CurrentUserId`, multi-user dev bypass (`Bearer dev:<uid>`), and existing models/migrations (`0001`–`0005`) for Workspace, Task, Assignment, Submission, Review, Apply, two-channel `task_comments` (`assignment_id` nullable with composite FK `(assignment_id, task_id)` per `DEC-026`), and `activity_events`. Reuses frozen `SubmissionCreateRequest`, `SubmissionSnapshot`, `ApplyRequest`, and the Group B wire models in `app/contracts/workspace_workflow.py` & `shared/api/contracts.ts`. Firebase verification currently returns `501` and will be enabled in a dedicated auth slice. |
| **Template library & Personal Drafts** | Uses `GET /api/templates` filtered to `status=published` owned by the Assigner, re-verified server-side. Keeps `POST /api/templates/{template_id}/drafts` for Personal Drafts. Task creation creates one isolated Draft per Assignment within the assignment transaction. |
| **Assigned Drafts** | Extends the existing `/app/drafts/:draftId` route and Draft Editor. Currently the server authorizes Drafts by owner only and returns all template fields. Workspace workflows add Assignment + membership authorization and filter fields, values, and validation results to Subtask scope before returning or saving a Subtask Draft. |
| **PDF preview & file downloads** | Reuses the authoritative DOCX/PDF engine and `GET /api/render-snapshots/{snapshot_id}/content`. Currently snapshot lookup joins `DocumentDraft` only; add the `Submission` branch and re-verify permissions for assigned Drafts. The UI fetches PDF bytes via `apiDownload` so `Authorization` headers are sent for the active persona. |
| **Workspaces & collaboration** | Schema, shared helpers (`errors.py`, `pagination.py`, `events.py`), per-owner routers, feature folders, and shared pytest fixtures (`workflow_scenario`) are ready on `main`. The UI screens and API implementations below are split across `TV1`–`TV5`. Existing prototype screens on `main` serve as visual references only. |

[Auth dependency](../../apps/api/app/modules/auth/dependencies.py) · [Draft service](../../apps/api/app/modules/drafts/service.py) · [Rendering service](../../apps/api/app/modules/rendering/service.py) · [HTTP client](../../apps/web/src/shared/api/http.ts)

## Shared Conventions

- APIs use `snake_case`, positive integer IDs (`EntityId`), integer `version >= 1`, and timezone-aware ISO 8601 timestamps. The server returns UTC timestamps; the UI renders local time. `due_at` is `null` when unset. Fields suffixed with `?` are optional; all others are required unless a default is noted.
- The backend always derives the actor from `CurrentUserId`. Every ID from URLs and payloads is cross-checked against the owning Workspace, Task, Assignment, and template version. The UI uses `capabilities` to show/hide controls, while the backend enforces authorization on every request and artifact.
- Paginated endpoints return `{items, next_cursor}`. Common query parameters: `limit` (default `25`, max `100`) and `cursor?` (URL-safe base64 JSON via `app/shared/pagination.py`; invalid cursors return `422 INVALID_CURSOR`). Pagination runs **after** authorization filtering. Every list uses `id` as a deterministic tie-breaker. Cursors are bound to the filter parameters used to create them.
- HTTP status codes: `201` on resource creation, `200` on read/update returning data, `204` on successful membership deletion (`DELETE`). File download responses return binary bytes with existing `Content-Disposition`, `X-Render-Snapshot-Id`, and `X-Artifact-SHA256` headers.
- Business errors on new endpoints use `raise_api_error(...)` returning `{detail: {code, message, field_errors?, validation?}}`. `field_errors` is an array of `{field, code, message}` using field names or indexed paths such as `assignee_ids.1`. `validation` carries `ValidationResult` when blocked by deterministic rules. `ApiError` in `apps/web/src/shared/api/http.ts` preserves `detail`, `code`, `fieldErrors`, and `validation` while keeping compatibility with legacy string, FastAPI array, and PA04 validation-findings errors. Use `apiVoid` for `204 No Content` `DELETE` requests.

| HTTP | Meaning | UI Behavior |
|---|---|---|
| `401` | Missing or invalid credentials. When dev bypass is enabled, requests without a token default to `dev-user-001`. | Redirect to login while preserving return target. |
| `403` | Resource is visible, but actor lacks permission for the action, or account is inactive. | Display permission error and refresh screen capabilities. |
| `404` | Resource does not exist or lies outside the caller's read scope. | Show not-found state and navigate back to an appropriate list. |
| `409` | Stale version, terminal/changed state, or conflict with current server data. | Reload server data while preserving unsent user input; ask user to re-confirm if needed. |
| `422` | Invalid payload or business validation failure. | Attach errors to the relevant fields or action; preserve entered values. |
| `5xx` or network error | Operation outcome is unconfirmed. | Show error and allow retry. For Task creation, Submit, Apply, or comment posting, re-check server state before retrying to avoid duplicates. |

Mutation buttons show a pending state and prevent duplicate clicks while in flight. The UI confirms success only after server acknowledgment. When a successful response includes `warnings`, the UI displays all warnings alongside the success state.

## Routes & Contextual Permissions

| UI Entry Point | Route | Owner |
|---|---|---|
| **Workspaces** in sidebar | `/app/workspaces` | TV1 |
| Open a Workspace or creation result | `/app/workspaces/:workspaceId` (tabs: **Tasks** and **Members**) | TV1 owns page; TV2 provides `WorkspaceTasksList` |
| **Assign Task** inside a Workspace | `/app/workspaces/:workspaceId/tasks/new` | TV2 |
| **My Tasks** in sidebar | `/app/tasks` | TV2 |
| Open a Task from Workspace, My Tasks, or Inbox | `/app/tasks/:taskId` (default tab **Overview**; other tabs via `?tab=submissions`, `?tab=subtasks`, `?tab=apply`, `?tab=discussion`) | TV2 owns page shell & tab navigation |
| **Fill Form** from Task Detail | `/app/drafts/:draftId` (existing Draft Editor receiving `assignment_context`) | TV2 wires editor; TV3 embeds `SubmitAssignmentAction`; TV4 provides scope helper |
| Open a specific Submission | `/app/tasks/:taskId/submissions/:submissionId` | TV3 |
| **Inbox** in sidebar | `/app/inbox` (each item deep-links to an authorized Task, tab, or Submission) | TV5 |

| Context | Allowed Actions |
|---|---|
| Active user | Create a Workspace and become its initial `admin` (`can_assign = true`). |
| Workspace `admin` | Manage members and `can_assign`, assign Tasks, view Workspace Task listings & progress aggregates, and cancel or reassign Tasks/Assignments in that Workspace. |
| Member with `can_assign` | Assign Tasks to active members in the same Workspace. `can_assign` is checked per Workspace independently. |
| Task Assigner | Track progress across Assignments of Tasks they assigned, view/review/export Submissions on those Tasks, and participate in Task discussions. |
| Assignee | View the Task and their own Assignment, Draft, and Submission history; participate in the shared channel and their private Assignment discussion channel. |
| Parent Assignee | Create Subtasks from their Assignment if they also hold `can_assign` (or `admin`) in the target Workspace; review Subtask Submissions and manually Apply approved values into their editable Parent Draft. |

**Workspace Admin Isolation (`DEC-026`):** A Workspace `admin` who is neither the Assigner nor an Assignee of a Task may view the Workspace Task list, open `TaskDetail`, inspect progress (`GET /api/tasks/{id}/progress` with `draft_id: null` and `latest_submission_id: null`), and execute lifecycle actions (cancel/reassign). Their `TaskDetail.capabilities` enables only `can_cancel` and `can_view_progress` (all Draft, Submission, and Discussion capabilities are `false`); direct calls to Draft, Submission, Discussion, or mention-options endpoints for that Task return `404`, and the admin does not receive Submission or Comment notifications for that Task. Subtask Assignees only receive data within the target Workspace and delegated field scope; Parent Task IDs, links, and sibling Assignment data are never exposed without permission.

## Shared Wire Data Models

The models below are frozen in [`apps/api/app/contracts/workspace_workflow.py`](../../apps/api/app/contracts/workspace_workflow.py) and mirrored in [`apps/web/src/shared/api/contracts.ts`](../../apps/web/src/shared/api/contracts.ts). `SubmissionCreateRequest`, `SubmissionSnapshot`, `ApplyRequest`, and `ValidationResult` are reused from the existing v1 contracts. Whenever a shared contract changes, update both Pydantic and TypeScript mirrors in the same PR ([Contract Rules](../management/PHASE0_SHARED_FOUNDATION.md#3-frozen-v1-handoff-contracts)).

| Type | Required Fields |
|---|---|
| `WorkspaceView` | `id, slug, name, created_at, membership: {role, can_assign}, capabilities: {can_manage_members, can_assign}` |
| `WorkspaceMemberView` | `user_id, display_name, role, can_assign, is_active` |
| `TaskSummary` | `id, workspace_id, workspace_name, template_id, template_name, title, kind: task \| subtask, status: active \| cancelled, due_at, created_at` |
| `AssignmentView` | `id, task_id, assignee_id, assignee_display_name, status, overdue, updated_at, draft_id: EntityId \| null, latest_submission_id: EntityId \| null` (`draft_id` / `latest_submission_id` are non-null only if the caller may access the target) |
| `TaskDetail` | `task: TaskSummary, instructions: string \| null, assigner_id, assigner_display_name, my_assignment: AssignmentView \| null, capabilities` (`can_cancel, can_view_progress, can_view_submissions, can_create_subtask, can_apply, can_view_discussion, can_comment`) |
| `AssignmentEditorContext` | `task_id, assignment_id, workspace_id, can_submit, field_access` (`field_access`: `{template_field_id, field_key, access_mode: editable \| readonly}` for visible fields) |
| `ReviewView` | `id, submission_id, reviewer_id, decision: approved \| revision_requested, feedback: string \| null, created_at` |
| `SubmissionDetail` | `submission: SubmissionSnapshot, review: ReviewView \| null, is_latest, capabilities: {can_review, can_export}` |
| `TaskCommentView` | `id, task_id, assignment_id: EntityId \| null, author_id, author_display_name, body, mentions, created_at` |
| `WarningView` | `code, message, template_field_ids?: EntityId[], task_ids?: EntityId[]` (only includes Task IDs readable by the caller) |
| `NotificationView` | `id, event_type, task_id: EntityId \| null, submission_id: EntityId \| null, title, occurred_at, href` |

`template_field_id` identifies fields for scopes, Bindings, and Apply. `field_key` keys values inside `DocumentDraft.field_values` and `SubmissionSnapshot.field_values_snapshot`. `draft_id` points to an Assignment's live working copy; `submission_id` points to a specific immutable snapshot. When opening a Submission route, the UI verifies `submission.task_id` matches `:taskId`.

## Workspaces & Membership (`TV1`)

From **Workspaces**, any active user can create a Workspace and is navigated directly to it upon creation. Inside the **Members** tab, Workspace admins add existing active accounts by email, toggle `can_assign`, or confirm member removal, then reload the member list and capabilities.

| API | Request | Success |
|---|---|---|
| `GET /api/workspaces` | Pagination query. | `200 Page<WorkspaceView>` for Workspaces the user belongs to. |
| `POST /api/workspaces` | `{name}` | `201 WorkspaceView`. Creates slug and initial `admin` (`can_assign=true`) membership in the same transaction. |
| `GET /api/workspaces/{workspace_id}` | Path ID. | `200 WorkspaceView`. |
| `GET /api/workspaces/{workspace_id}/members` | Pagination query, `active?`. | `200 Page<WorkspaceMemberView>`. |
| `POST /api/workspaces/{workspace_id}/members` | `{email, can_assign?}` (defaults: `can_assign=false`, `role="member"`). | `201 WorkspaceMemberView`. |
| `PATCH /api/workspaces/{workspace_id}/members/{user_id}` | `{can_assign}` | `200 WorkspaceMemberView`. |
| `DELETE /api/workspaces/{workspace_id}/members/{user_id}` | Path IDs. | `204` (empty body). Revokes workspace membership rights while preserving historical Tasks, Drafts, and Submissions. |

Active members may list names and roles within their Workspace. Only `admin`s may add, remove, or update member permissions. Invalid email or inactive user returns `422 MEMBER_NOT_ELIGIBLE`. Duplicate membership returns `409 MEMBER_ALREADY_EXISTS`. Removing the last `admin` of a Workspace is rejected with `409 LAST_WORKSPACE_ADMIN`. Removing a member revokes access to that Workspace only; account-wide deactivation (`users.is_active = false`) is separate.

**Acceptance** — Creator retains `admin` role after reload. Regular members receive `403` on membership mutations. Removed members can no longer open the Workspace or its Tasks via direct URLs (`404`).

## Task Assignment, Assigned Drafts & Progress (`TV2`)

### `UC-B01` Create and Assign Task

TV2 opens **Assign Task** from the Workspace Tasks tab. The UI fetches published templates owned by the Assigner via `GET /api/templates` and active Workspace members via TV1's API. The Assigner selects **one** published template (`DEC-024`), enters a title, selects one or more recipients, optionally adds instructions and a deadline, and submits.

- `POST /api/workspaces/{workspace_id}/tasks` accepts `{template_id, title, assignee_ids, instructions?, due_at?}`. `assignee_ids` must be non-empty with unique IDs.
- The server verifies `can_assign` (or `admin`), confirms the template is `published` and owned by the Assigner, and verifies every recipient is an active member of `workspace_id`. In one transaction, it creates the `Task`, one `TaskAssignment` + one isolated `DocumentDraft` (`is_personal=false`, owned by the Assignee) per recipient, and emits `TaskAssigned` + `AssignmentCreated` events.
- `201` returns `{task: TaskSummary, assignments: AssignmentView[]}`. The UI navigates to `/app/tasks/:taskId`. Recipients see the Task under **My Tasks**. The Assigner's response does not grant access to recipients' Drafts (`draft_id: null`).
- `422 INVALID_ASSIGNEE`, `TEMPLATE_NOT_ELIGIBLE`, or `INVALID_DEADLINE` attach `field_errors` to the corresponding inputs and roll back the entire transaction so no partial Task/Assignment/Draft/event is left behind.

Example request to `POST /api/workspaces/12/tasks`:

```json
{
  "template_id": 30,
  "title": "Lập tờ trình kinh phí",
  "assignee_ids": [21, 22],
  "instructions": "Điền phần kinh phí dự kiến.",
  "due_at": "2026-12-15T10:00:00Z"
}
```

**Acceptance** — Assigning to two members creates 1 Task, 2 Assignments, and 2 distinct Draft IDs. Assignee A cannot read Assignee B's Draft or Submission. If any recipient is invalid, the entire transaction rolls back cleanly.

### `UC-B02` My Tasks & Assigned Drafts

| API | Query or Request | Success |
|---|---|---|
| `GET /api/me/assignments` | `workspace_id?, status?, overdue?` and pagination. | `200 Page<{task: TaskSummary, assignment: AssignmentView}>`, newest updated first. |
| `GET /api/tasks/{task_id}` | Path ID. | `200 TaskDetail`. Unreadable Tasks return `404`. |
| `GET /api/drafts/{draft_id}` | Existing route. | `200 DraftEditorView` extended with `assignment_context?: AssignmentEditorContext` when the Draft belongs to an Assignment. |
| `PUT /api/drafts/{draft_id}` | Existing route `{expected_version, field_values}` with string values matching the editor. For Subtasks, payload contains only `editable` field keys. | `200 DraftEditorView` with incremented version. Server rejects `readonly` or out-of-scope keys with `422 FIELD_OUT_OF_SCOPE` and **merges while preserving** stored frozen `readonly` values in `draft.field_values`. |

Empty lists show an empty state. If membership/access is revoked between screens, the UI displays the error and reloads the list. On `409`, the Draft Editor preserves local edits and prompts the user to review before saving.

TV2 applies the same assigned-Draft authorization policy across `GET`, `PUT`, preview, export, and `RenderSnapshot` content download. For Subtasks, `GET` and `PUT` return only `editable` and `readonly` field definitions/values; `required_complete`, `required_total`, `checked_field_keys`, and `validation.findings` are computed strictly over `editable` fields. The UI displays `readonly` fields as locked context and sends autosave payloads containing only `editable` fields. Personal Drafts retain existing payload and behavior unchanged.

Keep `POST /api/drafts/{draft_id}/renders/preview` and `POST /api/drafts/{draft_id}/exports` with `expected_version`. Subtask renders use the full template skeleton while populating only visible (`editable` + `readonly`) Bindings and leaving unscoped fields blank (`DEC-016`). Required rules on unscoped and `readonly` fields **must never block Subtask Final Export** (`DEC-026`); apply scope filtering at both the validation gate and DOCX fill step.

### `UC-B08` Progress, Cancellation & Reassignment

| API | Query or Request | Success |
|---|---|---|
| `GET /api/workspaces/{workspace_id}/tasks` | `status?, assignment_status?, overdue?` and pagination. Ordered by nearest `due_at` first, `null` deadlines last. | `200 Page<TaskSummary>` filtered by read access. Assignment filters apply only to Assignments whose progress the caller may view. |
| `GET /api/tasks/{task_id}/progress` | Path ID. | `200 {assignments: AssignmentView[], counts_by_status, overdue_count, subtasks: [{task_id, counts_by_status, overdue_count}]}` (includes only Subtasks visible to the caller). |
| `POST /api/tasks/{task_id}/cancel` | `{}` after UI confirmation. | `200 TaskSummary` with `status="cancelled"`. |
| `POST /api/assignments/{assignment_id}/cancel` | `{}` after UI confirmation for one recipient. | `200 AssignmentView` with `status="cancelled"`. |
| `POST /api/assignments/{assignment_id}/reassign` | `{assignee_id}` from recipient row action. | `200 {cancelled_assignment: AssignmentView, new_assignment: AssignmentView}`. |

`counts_by_status` always includes all 6 keys (`assigned`, `in_progress`, `submitted`, `approved`, `revision_needed`, `cancelled`) with integer counts. Active denominator excludes `cancelled` Assignments. `overdue` is computed dynamically at read time: `task.status == "active" and due_at is not None and due_at < now and assignment.status not in ("approved", "cancelled")`. Overdue Assignments may still Submit.

Cancellation updates all non-terminal Assignments to `cancelled`, cascades `status="cancelled"` down to active Child Subtasks under those cancelled Assignments, and emits `TaskCancelled` / `AssignmentCancelled` events (`DEC-012`, `DEC-026`). Reassignment cancels the old Assignment and creates a new Assignment + fresh Draft in the same transaction; for a Subtask reassignment, the new Draft copies the frozen `readonly` context values from the old Draft and starts with empty `editable` fields. Return `409 ASSIGNMENT_NOT_REASSIGNABLE` if the Assignment is already `approved` or `cancelled`, or `409 ASSIGNEE_ALREADY_ASSIGNED` if the replacement user already has an Assignment on the same Task (`UNIQUE(task_id, assignee_id)`). All historical Drafts and Submissions remain intact.

Status transitions on Draft save: first mutating save transitions `assigned → in_progress`; saving after revision request transitions `revision_needed → in_progress`; saving while `submitted` or `approved` preserves the current Assignment status.

**Acceptance** — With 1 of 2 assignees approved, progress shows `1/2`. Cancelling one Assignment leaves sibling Assignments untouched. Cancelling a Parent Assignment blocks Subtask Submit. Reassigning preserves the former assignee's history and creates an isolated Draft for the new assignee.

## `UC-B03` Subtask Delegation (`TV4`)

From the **Subtasks** tab, a Parent Assignee clicks **Create Subtask**. The UI fetches delegable scope options from `parent_assignment_id`, lets the user pick a target Workspace, active recipients, `editable` fields, optional `readonly` context fields, title, instructions, and deadline, and previews overlap or deadline warnings before confirmation.

| API | Request | Success |
|---|---|---|
| `GET /api/assignments/{parent_assignment_id}/subtasks` | `status?` and pagination. | `200 Page<TaskSummary>` of Subtasks visible to the caller. |
| `GET /api/assignments/{parent_assignment_id}/subtask-options` | Path ID. | `200 {fields: [{template_field_id, field_key, label, allowed_access_modes}], workspaces: [{id, name}], sibling_subtasks: [{task_id, workspace_id, title, editable_template_field_ids}], parent_due_at}` (active visible sibling Subtasks only). |
| `POST /api/assignments/{parent_assignment_id}/subtasks` | `{workspace_id, title, assignee_ids, editable_template_field_ids, readonly_template_field_ids?, instructions?, due_at?}` | `201 {task: TaskSummary, assignments: AssignmentView[], warnings: WarningView[]}`. UI opens the new Subtask detail page. |

The server derives `template_id` from `parent_assignment_id`. **Monotonic Permission Narrowing (`DEC-026`):** permissions can never escalate down a delegation tier — an `editable` field on the parent may be passed as `editable`, `readonly`, or omitted (hidden); a `readonly` field on the parent may only be passed as `readonly` or omitted (hidden); unscoped fields on the parent cannot be passed at all. `editable_template_field_ids` must be non-empty, disjoint from `readonly_template_field_ids`, and authorized on the parent. Every recipient must be an active member of `workspace_id`, and the actor must hold `can_assign` (or `admin`) in `workspace_id`. Re-check that `parent_assignment_id` is not cancelled before committing. Return `422 INVALID_FIELD_SCOPE` or `INVALID_ASSIGNEE` with `field_errors`, or `409 PARENT_ASSIGNMENT_CANCELLED` if cancelled.

The server emits non-blocking `FIELD_OVERLAP` warnings (comparing **only** `active` sibling Subtasks sharing the same `parent_assignment_id` that the caller may read) and `DUE_AFTER_PARENT` warnings. In one transaction, it creates the Subtask, `task_field_scopes` rows, per-recipient Assignments/Drafts, and `TaskAssigned` + `AssignmentCreated` events. **Frozen `readonly` Context (`DEC-026`):** values of fields chosen as `readonly` are copied from the Parent Draft into each `child_draft.field_values` at creation time (later Parent Draft edits do not mutate child Drafts; Subtask reassignment carries forward the frozen `readonly` values). `editable` fields start empty; omitted fields (even if `readonly` on the parent) are not copied, are hidden from the left Guided Form, and remain blank on Subtask Preview/Export. Creating a Subtask never mutates the Parent Draft.

**Acceptance** — A Parent Assignee belonging to two Workspaces creates a cross-workspace Subtask. Target Workspace members open their Subtask but are denied access (`404`) to the Parent Task or unscoped fields. Two sibling Subtasks sharing an `editable` field succeed with a `FIELD_OVERLAP` warning and separate Drafts.

## `UC-B04` Submit (`TV3`)

Inside an assigned Draft, the editor displays **Submit** when `assignment_context.can_submit` is `true` (`false` when the Task is `cancelled` or the Assignment has reached a terminal state `approved` or `cancelled`, per `DEC-025`). Clicking Submit flushes pending autosave edits, checks `validation.gate.submit_allowed`, shows the submission scope, and asks for confirmation.

- `POST /api/submissions` accepts `SubmissionCreateRequest` (`{assignment_id, expected_draft_version}`). The server always reads field values from the persisted Draft.
- In one transaction, the server verifies authorization, state, version, and deterministic rules. For Subtasks, validation checks only `editable` fields, and `field_values_snapshot` **captures only `editable` fields** (excluding `readonly` context values per `COMMUNICATION_DOMAIN.md §5.3` and `DEC-026`). LLM findings are warnings only. The server inserts an immutable `Submission`, updates `task_assignments.latest_submission_id`, transitions the Assignment to `submitted`, and emits `SubmissionCreated`.
- `201` returns `{submission: SubmissionSnapshot, assignment: AssignmentView}`. The Draft remains unlocked and historical Submissions remain accessible per authorization.
- `409 DRAFT_VERSION_CONFLICT` prompts reload before retrying. `409 ASSIGNMENT_CANCELLED` or `409 ASSIGNMENT_ALREADY_APPROVED` halts submission (`DEC-025`: once `approved`, the Draft stays unlocked for viewing/editing/export, but no further Submit is allowed on that Assignment; create a new Task/Subtask per `DEC-007` if another round is needed). `422 SUBMISSION_BLOCKED` returns `detail.validation: ValidationResult`.

**Lock Ordering:** Whenever a transaction acquires multiple row locks, lock in strict order **`Task → Assignment → Draft`** (used by Submit, autosave, Apply, and Review) to prevent deadlocks, then re-validate state and version after acquiring locks.

**Acceptance** — Editing a Draft after Submit never alters existing snapshots. Re-submitting while `submitted` or `revision_needed` creates a new Submission ID and updates `latest_submission_id`. Submitting after `approved` returns `409 ASSIGNMENT_ALREADY_APPROVED` while keeping the Draft open for editing/export. Required fields outside a Subtask's `editable` scope (and `readonly` fields) never block Submit and never appear in `field_values_snapshot`.

## `UC-B05` Review & `UC-A09 A4` Submission Export (`TV3`)

From the **Submissions** tab, the Assigner selects an Assignment from Task progress and opens a snapshot; an Assignee uses `my_assignment.id` to view their own history. The detail page shows `public_code`, `source_draft_version`, snapshot values, and any recorded Review. The Assigner selects **Approve** or **Request Revision** with feedback. Direct links always open the exact `submission_id`.

| API | Request | Success |
|---|---|---|
| `GET /api/assignments/{assignment_id}/submissions` | Pagination query. | `200 Page<{id, public_code, assignment_id, source_draft_version, created_at, is_latest, review: ReviewView \| null}>`, newest first. |
| `GET /api/submissions/{submission_id}` | Path ID. | `200 SubmissionDetail`. |
| `POST /api/submissions/{submission_id}/review` | `{decision: approved \| revision_requested, feedback?}` (`feedback` must be non-blank when `decision="revision_requested"`). | `201 {review: ReviewView, assignment: AssignmentView}`. |
| `POST /api/submissions/{submission_id}/renders/preview` | `{}` when opening Submission PDF preview. | `200 {id, submission_id, format, purpose, content_url}` (`format="pdf"`, `purpose="preview"`). Reuses `GET /api/render-snapshots/{id}/content` with Submission authorization. |
| `POST /api/submissions/{submission_id}/exports` | `{format: docx \| pdf}` from Download DOCX/PDF button. | `200` binary file with `Content-Disposition`, `X-Render-Snapshot-Id`, and `X-Artifact-SHA256`. |

Review locks the `TaskAssignment` row before verifying `submission_id == latest_submission_id` and inserting the unique `SubmissionReview`. `409 SUBMISSION_NOT_LATEST` or `409 REVIEW_ALREADY_EXISTS` reloads the list while preserving drafted feedback. Older snapshots remain readable by authorized viewers. Review transitions the Assignment to `approved` or `revision_needed` and emits `SubmissionApproved` or `RevisionRequested`.

The Task Assigner may export Submissions (`UC-A09 A4`). Preview and export reuse the rendering engine with the template and `field_values_snapshot` stored on the Submission, persisting a `RenderSnapshot` with `submission_id` set and `draft_id = NULL, source_draft_version = NULL`. Rendering runs **outside DB transactions**. Re-verify access before returning rendered bytes if membership could change mid-render. Both TV2 and TV3 load preview PDFs via `apiDownload(content_url)` into a Blob object URL attached to `<iframe>` (since raw `<iframe>` URLs omit `Authorization`), revoking the object URL on change or unmount.

**Acceptance** — If an Assignee submits a newer snapshot before the Assigner reviews the older one across two tabs, Review returns `409 SUBMISSION_NOT_LATEST`. Reviewing or exporting a Submission always reflects its immutable snapshot even after later Draft edits. Approving a Subtask never mutates the Parent Draft or Parent Assignment status.

## `UC-B06` Manual Apply (`TV5`)

From the **Apply** tab, a Parent Assignee reviews approved Subtask contributions grouped by target field and chooses `direct`, `combine`, or `rewrite`. A Root Assigner uses the same tab to select an existing Personal Draft with the same `template_id` (or create one via `POST /api/templates/{template_id}/drafts`).

| API | Request | Success |
|---|---|---|
| `GET /api/tasks/{task_id}/apply-options` | `target_draft_id?`, `source_task_ids?` (Root Assigner mode). | `200 {target_draft: {id, template_id, version} \| null, targets: [{id, title, version}], fields: [{template_field_id, field_key, label, current_value, contributions: [{submission_id, source_task_id, public_code, value}]}]}`. |
| `POST /api/apply` | `ApplyRequest` (`parent_draft_id, expected_parent_draft_version, target_template_field_id, value_after, apply_mode, source_submission_ids`). | `200 {draft_id, draft_version, field_key, value_after, apply_log_id}`. |

The backend accepts only `approved` source Submissions belonging to the caller's valid scope (delegated Subtasks under `parent_assignment_id` for a Parent Assignee, or Root Tasks created by the Root Assigner on the same `template_id` per `DEC-017`) that contain the target field. The target field must be editable by the caller. `direct` requires exactly one source and copies its value; `combine` / `rewrite` accept the coordinator's edited value and all contributing `source_submission_ids`. Although `ApplyRequest.value_after` is `JsonValue` in the shared schema, values stored for the current Draft Editor must validate as string representations (including serialized rich-text JSON strings for `long_text`). When overwriting a non-empty value, the UI shows current vs. proposed values and requires confirmation against the viewed `version`.

In one transaction, the server updates the single target field, increments `document_drafts.version`, and appends `field_apply_logs` + `field_apply_sources`. `409 DRAFT_VERSION_CONFLICT` reloads the target field and asks for re-confirmation; `422 INVALID_APPLY_SOURCE` keeps the user's draft text so they can adjust sources.

**Acceptance** — Applying from two sources creates 1 `field_apply_logs` row and 2 `field_apply_sources` rows. Stale versions or out-of-scope sources leave the Draft unchanged. Approving a Subtask never auto-applies, never auto-submits the Parent, and never mutates source snapshots.

## `UC-B07` Two-Channel Task Discussion (`TV1`)

Both Assigner and Assignee reach discussions at `/app/tasks/:taskId?tab=discussion` (Shared channel) or `/app/tasks/:taskId?tab=discussion&assignmentId=:assignmentId` (Private Assignment channel). TV2 mounts the tab and passes props into TV1's `TaskDiscussion`. Discussions follow the **two-channel model (`DEC-026`)**: `task_comments` keeps `task_id NOT NULL` and adds nullable `assignment_id` with composite FK `(assignment_id, task_id) → task_assignments(id, task_id)` (`ON DELETE RESTRICT`, migration `20261203_0005`).

- **Shared Channel (`assignment_id = null`):** Assigner and all Assignees on the Task share one consistent timeline; **only `field` mentions are allowed** (`submission` mentions are rejected with `422 INVALID_MENTION`).
- **Private Channel (`assignment_id = <id>`):** Accessible only to the Task Assigner and the specific Assignee of that Assignment; allows both `field` and `submission` mentions belonging to that `assignment_id`. All other users (including sibling Assignees on the same Task and non-participating Workspace admins) receive `404`.

| API | Request | Success |
|---|---|---|
| `GET /api/tasks/{task_id}/comments` | `assignment_id?` (omitted = Shared channel, set = Private channel) and pagination. | `200 Page<TaskCommentView>`, oldest first by `(created_at ASC, id ASC)`. |
| `POST /api/tasks/{task_id}/comments` | `{body, assignment_id?, mentions?}` (defaults: `assignment_id=null`, `mentions=[]`). Each mention: `{offset, length, type: field \| submission, id}`. | `201 TaskCommentView`. |
| `GET /api/tasks/{task_id}/mention-options` | `type: field \| submission`, `assignment_id?` (required when `type="submission"`), `q?`, and pagination. | `200 Page<{type, id, label}>` filtered by channel and permissions. |

`TaskCommentView` contains `id, task_id, assignment_id, author_id, author_display_name, body, mentions, created_at`. The server enriches each mention with `field_key` + `label` (for `field`) or `public_code` (for `submission`). `offset` is 0-based and counted in **Unicode code points** of the submitted `body`. The server validates non-overlapping bounds and scope: Subtask field mentions must lie in the visible scope; Submission mentions are valid only when `assignment_id != null` and must belong to that `assignment_id`. Clicking a Submission mention opens the snapshot page; clicking a Field mention opens `/app/drafts/:draftId?field=:fieldKey` if the viewer has Draft access to that field, otherwise renders as plain text.

Example request to `POST /api/tasks/50/comments` (shared Python + TypeScript Unicode code-point test vector):

```json
{
  "body": "😀 Hỏi @Kinh phí",
  "assignment_id": null,
  "mentions": [
    {"offset": 6, "length": 9, "type": "field", "id": 60}
  ]
}
```

`422 INVALID_COMMENT` or `INVALID_MENTION` preserves drafted text. `404` applies when the caller lacks read access to the Task or private channel (including non-participating Workspace admins); `403` applies when the caller may read the channel but cannot post (e.g. cancelled Task). Assigner and Assignees may post while `task.status == "active"` and retain read-only history after cancellation. Posting a comment never mutates Drafts, Submissions, or Reviews.

**Acceptance** — Authorized participants view the same channel from both entry points; comments persist across reload. Outsiders and non-participating Workspace admins receive `404`. Assignee A receives `404` on Assignee B's private channel. Mentioning a `submission` in the shared channel (`assignment_id = null`) returns `422 INVALID_MENTION`. Plain-text `@...` substrings remain plain text.

## In-App Notifications & Activity Events (`TV5`)

TV5 builds `/app/inbox` from `activity_events`. Producers emit events inside the same DB transaction using the typed helpers in [`apps/api/app/modules/notifications/events.py`](../../apps/api/app/modules/notifications/events.py).

| Event | Producer | Recipients & Deep-Link Target (`actor_id != me` + active membership) |
|---|---|---|
| `AssignmentCreated` | TV2, or TV4 for Subtask Assignments | Solely `payload.assignee_id` → `/app/tasks/:taskId` (one item per new Assignment, including reassigned recipients). `TaskAssigned` is audit-only and does not duplicate Inbox entries. |
| `TaskCancelled` / `AssignmentCancelled` | TV2 (Task cancel, Subtask cascade cancel, single Assignment cancel, or old Assignment cancel on `reassign`) | Each affected `assignee_id` whose Assignment transitioned to `cancelled` → `/app/tasks/:taskId` (`DEC-026`). |
| `SubmissionCreated` | TV3 | Solely `task.assigner_id` → `/app/tasks/:taskId/submissions/:submissionId`. Non-assigner Workspace admins do not receive this. |
| `SubmissionApproved` / `RevisionRequested` | TV3 | Solely `assignment.assignee_id` → `/app/tasks/:taskId/submissions/:submissionId`. |
| `TaskCommentCreated` | TV1 | Shared channel (`assignment_id=null`): Task Assigner + active Assignees (`!= actor_id`) → `/app/tasks/:taskId?tab=discussion`. Private channel (`assignment_id!=null`): solely the single counterparty (Assigner or that Assignee) → `/app/tasks/:taskId?tab=discussion&assignmentId=:assignmentId`. Non-participating Workspace admins do not receive this. |

`GET /api/me/notifications` accepts pagination parameters and returns `200 Page<NotificationView>` newest-first. The server filters strictly to events targeting `CurrentUserId` (`actor_id != CurrentUserId`), re-verifies permissions at read time, and emits at most one notification per business change. **MVP Scope (`DEC-026`):** reloadable in-app feed only — **`read/unread` state, unread dots/badges, and `notification_reads` tables are out of scope for MVP**. Events never grant content access by themselves.

**Acceptance** — Each user sees only notifications intended for them. Task/Assignment cancellation and `reassign` notify the cancelled Assignee and the newly assigned recipient respectively. Private channel comments for Assignee B never appear in Assignee A's Inbox. Revoking membership immediately hides old notifications from the feed and blocks direct deep links (`404`).

## Handoff Order & Integration Milestones

See [`docs/management/GROUP_B_PARALLEL_HANDOFF.md`](../management/GROUP_B_PARALLEL_HANDOFF.md) for the exact file-ownership matrix, stub signatures, shared pytest fixture (`workflow_scenario`), and per-member playbooks (`TV1`–`TV5`).

1. **Milestone 1 (Root Task E2E)** — Create Workspace → add members → assign 1 Task to 2 recipients → each fills, submits, and gets reviewed independently → wire two-channel discussions, progress dashboard, and Inbox notifications.
2. **Milestone 2 (Subtasks, Apply & Lifecycle)** — Delegate cross-workspace Subtask from Parent Assignment → frozen `readonly` context → scoped fill, Final Export, and Submit → Review → manual Apply → Submission export → cascading cancel & reassign with cancellation notifications.

Every PR includes API + UI or end-to-end tests tagged with UC IDs, covering happy paths, `403`/`404` authorization, `409` version/state conflicts, and concurrent submission/review races on PostgreSQL. Run the verification commands in [`AGENTS.md`](../../AGENTS.md#3-verification-commands--workflow) before opening a PR.

## Frozen Decisions

| # | Decision | Resolution | References |
|---|---|---|---|
| **1** | **Templates per Task (`UC-B01`)** | Exactly one published `template_id` per Task (assigned to one or more recipients). | [ISS-012](../management/ISSUES.md) · [DEC-024](../management/DECISIONS.md) |
| **2** | **Submit after `approved` (`UC-B04`)** | `approved` (along with `cancelled`) is a terminal Assignment state: `can_submit = false` and `POST /api/submissions` returns `409 ASSIGNMENT_ALREADY_APPROVED`. Draft remains unlocked for viewing, editing, or export; further work uses a new Task/Subtask per `DEC-007`. | [ISS-013](../management/ISSUES.md) · [DEC-025](../management/DECISIONS.md) |
| **3** | **Frozen `readonly` Subtask context** | Monotonic scope narrowing (`editable → editable \| readonly \| hidden`, `readonly → readonly \| hidden`). Freeze `readonly` values into `child_draft.field_values` at Subtask creation and reassignment; omitted fields are not copied and stay hidden/blank. `PUT /api/drafts/{id}` accepts `editable` only (`422 FIELD_OUT_OF_SCOPE` otherwise) while preserving stored `readonly` values; `Submit` snapshots `editable` fields only. | [DEC-026](../management/DECISIONS.md) |
| **4** | **Workspace Admin visibility** | Non-participating Workspace admins view Task listings, `TaskDetail`, and progress (`draft_id = null`, `latest_submission_id = null`), and may cancel/reassign; direct access to Drafts, Submissions, Discussions, and mention-options returns `404`, and no Submission/Comment notifications are delivered. | [DEC-026](../management/DECISIONS.md) |
| **5** | **Subtask Draft Final Export** | Uses the same `editable`-only validation gate as Submit (at both validation and DOCX fill steps); renders full template layout with `editable` + `readonly` values and blank unscoped placeholders. | [DEC-026](../management/DECISIONS.md) |
| **6** | **Two-channel Task Discussion (`UC-B07`)** | Keep `task_comments.task_id NOT NULL` and add nullable `assignment_id` with composite FK `(assignment_id, task_id)` (migration `0005`): shared channel (`assignment_id = null`) allows `field` mentions only; private channel (`assignment_id = <id>`, Assigner ↔ Assignee) allows `field` and `submission` mentions for that Assignment. | [DEC-018](../management/DECISIONS.md) · [DEC-026](../management/DECISIONS.md) |
| **7** | **`FIELD_OVERLAP` scope & Inbox MVP** | Overlap compares only `active` sibling Subtasks under the same `parent_assignment_id` readable by the caller. Inbox filters strictly to target recipients with read-time auth, includes `TaskCancelled` / `AssignmentCancelled` notifications for cancelled Assignees, and omits `read/unread` state in MVP. | [DEC-026](../management/DECISIONS.md) |
