# Group B Parallel Implementation Handoff (PR Nhịp 0)

> **Mục đích:** Hướng dẫn nhanh cho 5 thành viên (`TV1`–`TV5`) tách nhánh code song song sau khi PR **Nhịp 0** (`chore/group-b-shared-foundation`) được merge vào `main`.
> **Đặc tả nghiệp vụ đầy đủ:** [`WORKSPACE_WORKFLOW_CONTRACT.md`](../analysis-and-design/WORKSPACE_WORKFLOW_CONTRACT.md) · [`DECISIONS.md`](DECISIONS.md) (`DEC-024`–`DEC-026`).

---

## 1. PR Nhịp 0 đã cung cấp sẵn những gì?

| Nhóm | Đường dẫn | Nội dung đã dựng sẵn |
|---|---|---|
| **DB Migration `0005` (`DEC-026`)** | `apps/api/alembic/versions/20261203_0005_task_comments_assignment_channel.py`<br>`apps/api/app/core/models/{tasks,submissions}.py` | Thêm `UNIQUE(id, task_id)` trên `task_assignments`, cột `task_comments.assignment_id BIGINT NULL`, Composite FK `(assignment_id, task_id)` và index 2 kênh. |
| **BE Error & Pagination** | `apps/api/app/shared/errors.py`<br>`apps/api/app/shared/pagination.py` | `raise_api_error(...)` chuẩn `{detail: {code, message, field_errors?, validation?}}`; `Page[T]`, `encode_cursor`, `decode_cursor` (`422 INVALID_CURSOR`), `build_page`. |
| **BE Frozen Wire Contracts** | `apps/api/app/contracts/workspace_workflow.py` | Toàn bộ Pydantic models: `WorkspaceView`, `WorkspaceMemberView`, `TaskSummary`, `AssignmentView`, `TaskDetail`, `AssignmentEditorContext`, `ReviewView`, `SubmissionDetail`, `TaskCommentView`, `WarningView`, `NotificationView`. |
| **BE Typed Event Emitters** | `apps/api/app/modules/notifications/events.py` | 7 hàm `emit_*` ghi `activity_events` với payload chuẩn hóa cho TV5 tiêu thụ. |
| **BE Interface Stubs & Routers** | `apps/api/app/modules/{workspaces,tasks,submissions,notifications}/`<br>`apps/api/app/main.py` | 4 file stub giao tiếp liên-module và 7 router riêng theo owner đã gắn sẵn vào `main.py`. |
| **FE Shared Client & Types** | `apps/web/src/shared/api/http.ts`<br>`apps/web/src/shared/api/contracts.ts` | `ApiError` mở rộng (`code`, `fieldErrors`, `validation`), `apiVoid` cho `204 No Content`, và TypeScript mirror 1:1 cho mọi contract Group B. |
| **FE Route Shell (5 Folders)** | `apps/web/src/figma-app/{FigmaApp.tsx,navigation.ts}`<br>`apps/web/src/features/{workspaces,tasks,submissions,subtasks,apply-inbox}/` | Đăng ký sẵn toàn bộ route mới (`/app/workspaces`, `/app/workspaces/:workspaceId`, `/app/workspaces/:workspaceId/tasks/new`, `/app/tasks`, `/app/tasks/:taskId`, `/app/tasks/:taskId/submissions/:submissionId`, `/app/inbox`) trỏ về 5 feature folder riêng. |
| **Shared Pytest Fixture** | `apps/api/tests/fixtures/workspace_workflow.py` | Fixture PostgreSQL `workflow_scenario`, `workflow_sessions`, `workflow_client`, `auth_headers(user)` dùng được ngay cho cả 5 TV. |

---

## 2. Phân chia Task & Ranh giới sở hữu File (TV1–TV5)

> **Quy tắc chống conflict:** Mỗi TV chỉ sửa các file thuộc cột **BE/FE sở hữu** của mình. Không tự ý đổi chữ ký trong `apps/api/app/contracts/`, `apps/web/src/shared/api/`, `apps/api/app/main.py` hay `FigmaApp.tsx` nếu chưa thống nhất với team.

| Owner & Nhánh đề xuất | UC & Phạm vi API / UI | File BE sở hữu | File FE sở hữu | Stub phải triển khai & Stub được gọi |
|---|---|---|---|---|
| **TV1**<br>`feat/b-workspaces-discussion` | **Workspaces & Members:** `GET/POST /api/workspaces`, `GET /api/workspaces/{id}`, `GET/POST/PATCH/DELETE /api/workspaces/{id}/members`<br>**Thảo luận 2 kênh (`UC-B07`, `DEC-026`):** `GET/POST /api/tasks/{id}/comments`, `GET /api/tasks/{id}/mention-options` | `modules/workspaces/` (`router.py`, `policy.py`, services)<br>`modules/tasks/comments_router.py` (+ comments service) | `features/workspaces/` (`WorkspacesPage`, `WorkspaceDetailPage`, `TaskDiscussion`) | **Triển khai:** `workspaces.policy.{require_workspace_member, require_can_assign}`<br>**Gọi:** `tasks.access.get_task_access`, `tasks.scope.resolve_task_field_scope`, `submissions.queries.get_visible_submission`, `emit_task_comment_created` |
| **TV2**<br>`feat/b-tasks-progress-draft` | **Root Task (`UC-B01`, `DEC-024`):** `POST /api/workspaces/{id}/tasks`<br>**Việc của tôi & Draft (`UC-B02`):** `GET /api/me/assignments`, `GET /api/tasks/{id}`, mở rộng `GET/PUT /api/drafts/{id}` + Draft preview/export theo scope (`422 FIELD_OUT_OF_SCOPE`, merge giữ `readonly`)<br>**Tiến độ/Hủy/Giao lại (`UC-B08`):** `GET /api/workspaces/{id}/tasks`, `GET /api/tasks/{id}/progress`, `POST .../cancel`, `POST .../reassign` | `modules/tasks/` (`router.py`, `access.py`, services)<br>Mở rộng `modules/drafts/` & nhánh Draft trong `modules/rendering/` | `features/tasks/` (`CreateTaskPage`, `MyTasksPage`, `WorkspaceTasksList`, `TaskDetailPage`)<br>Mở rộng `features/document-filling/` (nhúng `<SubmitAssignmentAction />` của TV3) | **Triển khai:** `tasks.access.{get_task_access, get_assignment_access}`<br>**Gọi:** `workspaces.policy.*`, `tasks.scope.resolve_task_field_scope`, `emit_task_assigned`, `emit_assignment_created`, `emit_task_cancelled`, `emit_assignment_cancelled` |
| **TV3**<br>`feat/b-submit-review-export` | **Submit (`UC-B04`, `DEC-025`):** `POST /api/submissions` (chỉ chụp `editable`, chặn `409 ASSIGNMENT_ALREADY_APPROVED`)<br>**Review (`UC-B05`):** `GET /api/assignments/{id}/submissions`, `GET /api/submissions/{id}`, `POST /api/submissions/{id}/review`<br>**Export Submission (`UC-A09 A4`):** `POST /api/submissions/{id}/renders/preview`, `POST /api/submissions/{id}/exports` + nhánh Submission trong `GET /api/render-snapshots/{id}/content` | `modules/submissions/` (`router.py`, `queries.py`, services)<br>Bổ sung nhánh Submission trong `modules/rendering/` | `features/submissions/` (`SubmissionDetailPage`, `SubmissionsTab`, `SubmitAssignmentAction`) | **Triển khai:** `submissions.queries.{get_visible_submission, list_approved_apply_sources}`<br>**Gọi:** `tasks.access.get_assignment_access`, `tasks.scope.resolve_task_field_scope`, `emit_submission_created`, `emit_submission_reviewed` |
| **TV4**<br>`feat/b-subtasks-scope` | **Subtasks (`UC-B03`, `DEC-026`):** `GET/POST /api/assignments/{id}/subtasks`, `GET /api/assignments/{id}/subtask-options` (cross-workspace, quyền không tăng, đóng băng `readonly`, cảnh báo `FIELD_OVERLAP` & `DUE_AFTER_PARENT`) | `modules/tasks/` (`subtasks_router.py`, `scope.py`, subtasks service) | `features/subtasks/` (`SubtasksTab` + form/modal tạo Subtask) | **Triển khai:** `tasks.scope.resolve_task_field_scope`<br>**Gọi:** `workspaces.policy.require_can_assign`, `tasks.access.get_assignment_access`, `emit_task_assigned`, `emit_assignment_created` |
| **TV5**<br>`feat/b-apply-inbox` | **Manual Apply (`UC-B06`):** `GET /api/tasks/{id}/apply-options`, `POST /api/apply` (optimistic locking `409`, `field_apply_logs` + `field_apply_sources`)<br>**Inbox MVP (`DEC-026`):** `GET /api/me/notifications` (lọc đúng người nhận, kiểm tra quyền lúc đọc, có hủy việc, không `read/unread`) | `modules/submissions/apply_router.py` (+ apply service)<br>`modules/notifications/router.py` (+ query service) | `features/apply-inbox/` (`ApplyTab`, `InboxPage`) | **Gọi:** `tasks.access.get_task_access`, `tasks.scope.resolve_task_field_scope`, `submissions.queries.list_approved_apply_sources` |

---

## 3. Schema cố định cho `activity_events` (đã cài sẵn trong `events.py`)

| `event_type` | Hàm gọi trong `modules/notifications/events.py` | Người thấy ở `GET /api/me/notifications` (`actor_id != me` + còn membership) |
|---|---|---|
| `TaskAssigned` | `emit_task_assigned(...)` | Audit log (không phát trùng lên Inbox) |
| `AssignmentCreated` | `emit_assignment_created(...)` | `payload.assignee_id` → `/app/tasks/:taskId` |
| `TaskCancelled` | `emit_task_cancelled(...)` | Mỗi ID trong `payload.affected_assignee_ids` → `/app/tasks/:taskId` |
| `AssignmentCancelled` | `emit_assignment_cancelled(...)` | `payload.assignee_id` → `/app/tasks/:taskId` |
| `SubmissionCreated` | `emit_submission_created(...)` | `payload.assigner_id` → `/app/tasks/:taskId/submissions/:submissionId` |
| `SubmissionApproved` / `RevisionRequested` | `emit_submission_reviewed(...)` | `payload.assignee_id` → `/app/tasks/:taskId/submissions/:submissionId` |
| `TaskCommentCreated` | `emit_task_comment_created(...)` | `assignment_id=None`: Assigner + Assignee active của Task → `?tab=discussion`; `assignment_id!=None`: đúng 1 người đối diện → `?tab=discussion&assignmentId=:aid` |

---

## 4. Cách chạy test với Fixture dùng chung & Verification bắt buộc

1. **Chạy migration trước khi dev:**
   ```bash
   cd apps/api && alembic upgrade head
   ```
2. **Dùng `workflow_scenario` trong test mới:**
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
   Các danh tính có sẵn trong `workflow_scenario`: `admin` (Admin WS A, không tham gia Task), `assigner` (`can_assign` WS A), `assignee_a` (Parent Assignee WS A & Admin WS B), `assignee_b` (Assignee 2 trên cùng Task), `subtask_assignee` (Thành viên WS B), `outsider` (ngoài cả 2 WS).
3. **Thứ tự ghép:**
   - **Mốc 1:** TV1 (Workspaces + Discussion) + TV2 (Root Task + Progress + Draft) + TV3 (Submit + Review) + TV5 (Inbox cơ bản).
   - **Mốc 2:** TV4 (Subtask + Scope) + TV5 (Apply + Cancel notifications) + TV3 (Submission Export) + TV2 (Cancel cascade + Reassign).
4. **Lệnh kiểm tra bắt buộc trước khi mở PR:**
   ```bash
   # Backend (trong apps/api):
   ruff check . && mypy . && pytest

   # Frontend (trong apps/web):
   npm run typecheck && npm run lint && npm test && npm run build
   ```
