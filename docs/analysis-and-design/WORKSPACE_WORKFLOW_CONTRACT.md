# Contract Workspace Workflow

**Trạng thái** — Đã chốt 7 quyết định nghiệp vụ chính (`DEC-024`–`DEC-026`). **Baseline** — `origin/main` tại `7550589`.

Contract này ghép UC-B01–B08 với route UI, quyền, API, trạng thái sau thao tác và tiêu chí nghiệm thu. Phạm vi gồm quản lý Workspace, giao việc, Subtask, Submit, Review, Apply, thảo luận, tiến độ và thông báo trong ứng dụng. Xuất một Submission thuộc UC-A09 A4. Nhắc hạn theo lịch thuộc giai đoạn sau MVP theo DEC-003.

Các quyết định đã chốt được tổng hợp ở mục **Quyết định đã chốt**. [Use Case Specification](../requirements/use-case-specification.md) · [Communication Domain](COMMUNICATION_DOMAIN.md) · [Database Overview](database-overview.md) · [Decisions](../management/DECISIONS.md)

## Đối chiếu với main

| Phần | Hiện trạng và điểm tích hợp |
|---|---|
| **Auth, dữ liệu và schema dùng chung** | Dùng `CurrentUserId`, cơ chế đổi tài khoản dev, model và migration sẵn có cho Workspace, Task, Assignment, Submission, Review, Apply, comment và activity event. Dùng lại `SubmissionCreateRequest`, `SubmissionSnapshot` và `ApplyRequest`. Cần thêm **1 migration nhỏ** bổ sung `task_comments.assignment_id` (nullable) kèm Composite FK `(assignment_id, task_id)` tới `task_assignments(id, task_id)` cho thảo luận 2 kênh theo `DEC-026`. Xác thực Firebase trong code hiện trả `501` và cần được hoàn thiện để dùng tài khoản thật. |
| **Thư viện và Draft cá nhân** | Dùng `GET /api/templates` và lọc `status=published` trên danh sách mẫu của người giao, rồi kiểm tra lại ở server. Giữ `POST /api/templates/{template_id}/drafts` cho Draft cá nhân. Giao Task tạo Draft của từng Assignment trong transaction riêng của luồng giao việc. |
| **Draft được giao** | Mở rộng route và editor hiện có. Hiện server đọc Draft theo owner và trả toàn bộ Field của mẫu. Luồng Workspace cần thêm quyền trên Assignment và membership, lọc Field, giá trị và kết quả validation trước khi trả Draft của Subtask. |
| **PDF và tải tệp** | Dùng lại engine DOCX/PDF và URL tải RenderSnapshot. Hiện lookup nội dung RenderSnapshot chỉ tra qua Draft. Cần bổ sung nhánh tra theo Submission và kiểm tra lại quyền đối với Draft được giao. UI tải PDF qua `apiDownload` để dùng token của tài khoản đang chọn. |
| **Workspace và cộng tác** | Schema đã có. Các route UI và API Workspace, Task, Submit/Review, Apply, Thảo luận và Thông báo bên dưới là phần cần triển khai. Các màn prototype trên `main` là tham chiếu giao diện. |

[Auth dependency](../../apps/api/app/modules/auth/dependencies.py) · [Draft service](../../apps/api/app/modules/drafts/service.py) · [Rendering service](../../apps/api/app/modules/rendering/service.py) · [HTTP client](../../apps/web/src/shared/api/http.ts)

## Quy ước dùng chung

- API dùng `snake_case`, ID số nguyên dương theo `EntityId`, version số nguyên từ 1 và timestamp ISO 8601 có múi giờ. Server trả timestamp theo UTC. UI hiển thị giờ địa phương. `due_at` là `null` nếu không đặt hạn. Giá trị có hậu tố `?` trong đặc tả có thể bỏ qua. Các thuộc tính khác bắt buộc trừ trường hợp đã ghi giá trị mặc định.
- Backend lấy người thao tác từ `CurrentUserId`. Mọi ID từ URL và payload đều được đối chiếu lại với Task, Workspace, Assignment và phiên bản mẫu tương ứng. UI dùng `capabilities` để hiển thị thao tác. Backend vẫn kiểm tra quyền cho từng request và từng artifact.
- Danh sách mới trả `{items, next_cursor}`. Query chung có `limit` mặc định 25, tối đa 100, và `cursor?`. Phân trang sau khi lọc quyền. Mỗi danh sách dùng ID làm khóa phụ khi các giá trị sắp xếp bằng nhau. Cursor đi cùng bộ lọc đã dùng khi tạo nó.
- HTTP `201` cho tạo mới, `200` cho đọc hoặc cập nhật có dữ liệu, `204` cho xóa membership thành công. Response tải tệp trả dữ liệu nhị phân và tên tệp, dùng các header tải xuống hiện có.
- Với endpoint mới, lỗi nghiệp vụ trả `{detail: {code, message, field_errors?, validation?}}`. `field_errors` là mảng `{field, code, message}`, dùng tên trường hoặc đường dẫn như `assignee_ids.1`. `validation` dùng `ValidationResult` khi bị chặn bởi quy tắc nội dung. Để UI dùng được các trường này, mở rộng `ApiError` trong `shared/api/http.ts` để giữ `detail` và đọc `message` từ object. Giữ cách xử lý `detail` dạng chuỗi, danh sách lỗi FastAPI và validation export hiện nay. Với DELETE trả `204`, dùng request có xác thực và xử lý response body rỗng.

| HTTP | Ý nghĩa | Phản ứng của UI |
|---|---|---|
| `401` | Thiếu hoặc sai thông tin đăng nhập. Khi bật dev bypass, request thiếu token dùng tài khoản dev mặc định theo auth hiện có. | Điều hướng tới đăng nhập khi nhận `401` và giữ đích quay lại. |
| `403` | Đã thấy tài nguyên nhưng thiếu quyền thực hiện thao tác, hoặc tài khoản không hoạt động. | Báo thiếu quyền và làm mới quyền của màn hình. |
| `404` | Tài nguyên không tồn tại hoặc nằm ngoài phạm vi được phép đọc. | Báo không tìm thấy và quay về danh sách phù hợp. |
| `409` | Version cũ, trạng thái đã đổi hoặc xung đột với dữ liệu hiện tại. | Làm mới dữ liệu server và giữ nội dung người dùng chưa gửi. Người dùng xác nhận lại nếu cần. |
| `422` | Payload hoặc dữ liệu nghiệp vụ không hợp lệ. | Hiển thị lỗi theo trường hoặc ngay tại thao tác, giữ dữ liệu đã nhập. |
| `5xx` hoặc lỗi mạng | Thao tác chưa được xác nhận. | Hiển thị lỗi và cho tải lại. Với tạo Task, Submit, Apply hoặc gửi bình luận, đối chiếu kết quả trước khi gửi lại để tránh tạo bản ghi trùng. |

Nút ghi dữ liệu hiển thị trạng thái đang gửi và khóa thao tác lặp trong thời gian chờ. UI chỉ báo thành công sau khi nhận phản hồi xác nhận từ server. Với kết quả trả về kèm warning, UI hiển thị warning ngay cả khi thao tác thành công.

## Route và quyền theo ngữ cảnh

| Điểm vào UI | Route đề xuất | Owner |
|---|---|---|
| **Không gian làm việc** trên thanh điều hướng | `/app/workspaces` | TV1 |
| Chọn Workspace hoặc mở kết quả tạo Workspace | `/app/workspaces/:workspaceId`. Có tab **Công việc** và **Thành viên**. | TV1 sở hữu trang, TV2 cung cấp danh sách Task. |
| **Giao việc** trong Workspace | `/app/workspaces/:workspaceId/tasks/new` | TV2 |
| **Việc của tôi** | `/app/tasks` | TV2 |
| Chọn Task từ Workspace, Việc của tôi hoặc thông báo | `/app/tasks/:taskId`. Tab mặc định **Tổng quan**. Các tab khác dùng `?tab=submissions`, `?tab=subtasks`, `?tab=apply` và `?tab=discussion`. | TV2 sở hữu trang và điều hướng. |
| **Điền biểu mẫu** trên Chi tiết công việc | `/app/drafts/:draftId` đã có. Editor nhận ngữ cảnh Assignment từ API Draft. | TV2 nối editor, TV3 nối nút Nộp, TV4 nối phạm vi Field. |
| Chọn một bài nộp để xem | `/app/tasks/:taskId/submissions/:submissionId` | TV3 |
| **Thông báo** | `/app/inbox`. Mỗi mục dẫn tới chính Task, tab hoặc Submission được phép xem. | TV5 |

| Ngữ cảnh | Quyền thao tác |
|---|---|
| Tài khoản hoạt động | Có thể tạo Workspace và trở thành admin của Workspace đó. |
| Workspace admin | Quản lý membership và `can_assign`, giao Task, theo dõi tiến độ và hủy hoặc giao lại việc trong Workspace. |
| Thành viên có `can_assign` | Giao Task cho thành viên đang hoạt động trong cùng Workspace. Quyền giao việc trên một Workspace được kiểm tra độc lập với Workspace khác. |
| Task Assigner | Xem tiến độ các Assignment của Task mình giao, xem và duyệt các Submission thuộc Task đó, thảo luận trên Task. |
| Assignee | Xem Task và chính Assignment, Draft, lịch sử Submission của mình. Có thể gửi bình luận nếu còn quyền thao tác trên Task. |
| Parent Assignee | Tạo Subtask từ Assignment của mình nếu đồng thời có quyền giao việc tại Workspace đích. Xem kết quả của các Subtask mình giao và Apply vào Draft được phép chỉnh sửa. |

Quyền quản trị Workspace cho phép xem danh sách Task, xem `TaskDetail`, theo dõi tiến độ (`GET /api/tasks/{id}/progress` với `draft_id: null` và `latest_submission_id: null`), hủy và giao lại Task/Assignment trong Workspace. Nếu Workspace admin không đồng thời là Assigner hoặc Assignee của Task đó, `TaskDetail.capabilities` chỉ bật `can_cancel` và `can_view_progress` (các quyền xem/thao tác Draft, Submission, Thảo luận đều `false`), mọi truy cập trực tiếp vào Draft, Submission, Discussion hoặc mention-options của Task đó trả `404`, và admin không nhận thông báo bài nộp/bình luận của Task đó (`DEC-026`). Trang Subtask của Assignee chỉ nhận dữ liệu trong Workspace đích và phạm vi được chia sẻ. Các ID, link và số liệu của Parent Task hoặc Assignment khác không xuất hiện nếu người xem thiếu quyền.

## Dữ liệu bàn giao

Các kiểu sau mô tả wire format dùng chung. Kiểu `SubmissionCreateRequest`, `SubmissionSnapshot`, `ApplyRequest` và `ValidationResult` lấy từ contract hiện có. Khi phần dùng chung đổi, cập nhật Pydantic và TypeScript mirror trong cùng PR. [Quy ước hợp đồng](../management/PHASE0_SHARED_FOUNDATION.md#3-frozen-v1-handoff-contracts)

| Kiểu | Trường cần có |
|---|---|
| `WorkspaceView` | `id, slug, name, created_at, membership: {role, can_assign}, capabilities: {can_manage_members, can_assign}` |
| `WorkspaceMemberView` | `user_id, display_name, role, can_assign, is_active` |
| `TaskSummary` | `id, workspace_id, template_id, title, kind: task \| subtask, status: active \| cancelled, due_at, created_at` |
| `AssignmentView` | `id, task_id, assignee_id, assignee_display_name, status, overdue, updated_at, draft_id: EntityId \| null, latest_submission_id: EntityId \| null`. ID trỏ tới Draft hoặc Submission chỉ hiện nếu người dùng được truy cập đích. |
| `TaskDetail` | `task: TaskSummary, instructions: string \| null, assigner_id, my_assignment: AssignmentView \| null, capabilities`. `capabilities` gồm `can_cancel, can_view_progress, can_view_submissions, can_create_subtask, can_apply, can_view_discussion, can_comment`. |
| `AssignmentEditorContext` | `task_id, assignment_id, workspace_id, can_submit, field_access`. `field_access` gồm `{template_field_id, field_key, access_mode: editable \| readonly}` cho các Field được xem. |
| `ReviewView` | `id, submission_id, reviewer_id, decision: approved \| revision_requested, feedback: string \| null, created_at` |
| `SubmissionDetail` | `submission: SubmissionSnapshot, review: ReviewView \| null, is_latest, capabilities: {can_review, can_export}` |
| `Warning` | `code, message, template_field_ids?: EntityId[], task_ids?: EntityId[]`. Chỉ trả ID của các Task mà người gọi được xem. |

`template_field_id` dùng để chọn phạm vi, Bindings và Apply. `field_key` dùng cho giá trị trong `DocumentDraft.field_values` và `SubmissionSnapshot.field_values_snapshot`. `draft_id` trỏ đến bản nháp hiện tại của một Assignment. `submission_id` trỏ đến một lần nộp cụ thể. Khi mở link Submission, UI đối chiếu `submission.task_id` với Task trên route.

## Workspace và thành viên

Từ **Không gian làm việc**, người dùng có thể tạo Workspace. Sau khi thành công, UI mở ngay Workspace mới. Trong tab **Thành viên**, admin nhập email của tài khoản đã tồn tại, đổi quyền giao việc hoặc xác nhận gỡ thành viên. Sau thao tác, UI tải lại danh sách và quyền hiện tại.

| API | Request | Thành công |
|---|---|---|
| `GET /api/workspaces` | Query phân trang. | `200 Page<WorkspaceView>` cho các Workspace người dùng đang tham gia. |
| `POST /api/workspaces` | `{name}` | `201 WorkspaceView`. Server tạo slug và membership admin cùng transaction. |
| `GET /api/workspaces/{workspace_id}` | ID trên route. | `200 WorkspaceView`. |
| `GET /api/workspaces/{workspace_id}/members` | Query phân trang, `active?`. | `200 Page<WorkspaceMemberView>`. |
| `POST /api/workspaces/{workspace_id}/members` | `{email, can_assign?}`. Mặc định `can_assign=false` và role `member`. | `201 WorkspaceMemberView`. |
| `PATCH /api/workspaces/{workspace_id}/members/{user_id}` | `{can_assign}` | `200 WorkspaceMemberView`. |
| `DELETE /api/workspaces/{workspace_id}/members/{user_id}` | ID trên route. | `204`. Thu hồi quyền phát sinh từ membership, giữ lịch sử Task, Draft và Submission. |

Thành viên đang hoạt động được xem danh sách tên và vai trò trong Workspace. Chỉ admin được thêm, gỡ hoặc sửa quyền. Email không hợp lệ hoặc tài khoản không hoạt động trả `422 MEMBER_NOT_ELIGIBLE` cho admin. Membership trùng trả `409 MEMBER_ALREADY_EXISTS`. Đề xuất chặn việc gỡ admin cuối cùng với `409 LAST_WORKSPACE_ADMIN`. Tài khoản đã bị gỡ chỉ mất quyền ở Workspace tương ứng. Vô hiệu hóa tài khoản toàn hệ thống được xử lý ở luồng quản trị riêng.

**Nghiệm thu** — Người tạo thấy quyền admin sau khi tải lại. Thành viên thường nhận `403` nếu gọi API quản lý thành viên. Sau khi bị gỡ, tài khoản không còn mở được Workspace hoặc Task qua đường dẫn cũ.

## Giao việc, nhận việc và tiến độ

### UC-B01 Giao Task

TV2 mở màn **Giao việc** từ tab Công việc. UI lấy mẫu đã xuất bản do người giao sở hữu qua `GET /api/templates` và lấy thành viên hoạt động qua API của TV1. Người giao chọn mẫu, nhập tiêu đề, chọn một hoặc nhiều người nhận, nhập hướng dẫn và hạn nộp rồi xác nhận.

- `POST /api/workspaces/{workspace_id}/tasks` nhận `{template_id, title, assignee_ids, instructions?, due_at?}`. `assignee_ids` phải có ít nhất một ID và mỗi ID chỉ xuất hiện một lần.
- Server kiểm tra quyền giao việc, phiên bản mẫu published thuộc người giao và từng thành viên. Tạo Task, mỗi Assignment kèm một Draft riêng do Assignee sở hữu với `is_personal=false`, và sự kiện giao việc trong cùng transaction.
- `201` trả `{task: TaskSummary, assignments: AssignmentView[]}`. UI mở `/app/tasks/:taskId`. Mỗi người nhận thấy Task trong **Việc của tôi**. Với người giao, response không cấp quyền mở Draft của người nhận.
- `422 INVALID_ASSIGNEE`, `TEMPLATE_NOT_ELIGIBLE` hoặc `INVALID_DEADLINE` gắn lỗi vào lựa chọn tương ứng. Toàn bộ thao tác được rollback nếu một người nhận không hợp lệ. UI giữ bản nhập để sửa và gửi lại.

Ví dụ request tới `POST /api/workspaces/12/tasks`

```json
{
  "template_id": 30,
  "title": "Lập tờ trình kinh phí",
  "assignee_ids": [21, 22],
  "instructions": "Điền phần kinh phí dự kiến.",
  "due_at": "2026-12-15T10:00:00Z"
}
```

**Nghiệm thu** — Giao cho hai thành viên tạo đúng một Task, hai Assignment và hai Draft khác ID. Người nhận A không đọc được Draft hoặc Submission của B. Khi một người nhận không hợp lệ, không có Task, Assignment, Draft hoặc sự kiện giao việc dang dở.

### UC-B02 Việc của tôi và Draft được giao

| API | Query hoặc request | Thành công |
|---|---|---|
| `GET /api/me/assignments` | `workspace_id?, status?, overdue?` và phân trang. | `200 Page<{task: TaskSummary, assignment: AssignmentView}>`, mới cập nhật trước. |
| `GET /api/tasks/{task_id}` | ID trên route. | `200 TaskDetail`. Task ngoài quyền đọc trả `404`. |
| `GET /api/drafts/{draft_id}` | Route đang có. | `200 DraftEditorView` như hiện tại, mở rộng bằng `assignment_context?: AssignmentEditorContext` cho Draft thuộc Assignment. |
| `PUT /api/drafts/{draft_id}` | Route đang có. Giữ `{expected_version, field_values}` với giá trị chuỗi phù hợp editor hiện tại. Với Subtask, gửi map thay thế cho tập Field `editable`. | `200 DraftEditorView` với version mới. Server từ chối khóa `readonly` hoặc ngoài scope trong payload với `422 FIELD_OUT_OF_SCOPE` và **merge giữ nguyên** các giá trị `readonly` đã đóng băng trong `draft.field_values`. |

Nếu không có việc, UI hiện trạng thái trống. Khi quyền bị thu hồi giữa hai màn hình, UI hiện lỗi tại Chi tiết công việc hoặc Draft rồi tải lại danh sách. Khi Draft trả `409`, editor giữ thay đổi cục bộ và yêu cầu người dùng xem lại trước khi lưu.

TV2 dùng cùng policy Draft được giao cho GET, PUT, preview, export và tải RenderSnapshot. Với Subtask, GET và PUT chỉ trả định nghĩa và giá trị của Field `editable` hoặc `readonly`. Server tính `required_complete`, `required_total`, `checked_field_keys` và findings theo Field `editable`. UI giữ giá trị chỉ đọc để hiển thị và chỉ so sánh, gửi autosave cho Field `editable`. Với Draft cá nhân, giữ payload và hành vi hiện có.

Giữ `POST /api/drafts/{draft_id}/renders/preview` và `POST /api/drafts/{draft_id}/exports` cùng `expected_version`. Subtask dựng trên toàn bộ mẫu nhưng chỉ điền Binding thuộc phạm vi nhìn thấy. Rule bắt buộc của Field ngoài phạm vi và Field `readonly` không được chặn Final Export của Subtask. Bộ kiểm tra scope phải áp dụng cả tại gate lẫn bước điền DOCX, vì engine hiện cũng kiểm tra Field bắt buộc khi tạo file cuối.

### UC-B08 Tiến độ, hủy và giao lại

| API | Query hoặc request | Thành công |
|---|---|---|
| `GET /api/workspaces/{workspace_id}/tasks` | `status?, assignment_status?, overdue?` và phân trang. Sắp theo hạn gần trước, Task không có hạn ở cuối. | `200 Page<TaskSummary>`, lọc theo quyền đọc. Bộ lọc Assignment chỉ xét Assignment mà người gọi được xem tiến độ. |
| `GET /api/tasks/{task_id}/progress` | ID trên route. | `200 {assignments: AssignmentView[], counts_by_status, overdue_count, subtasks: [{task_id, counts_by_status, overdue_count}]}`. Chỉ có Subtask mà người gọi được xem tiến độ. |
| `POST /api/tasks/{task_id}/cancel` | `{}` sau khi người dùng xác nhận hủy trong Chi tiết công việc. | `200 TaskSummary` với `status=cancelled`. |
| `POST /api/assignments/{assignment_id}/cancel` | `{}` sau khi xác nhận hủy cho một người nhận. | `200 AssignmentView` đã hủy. |
| `POST /api/assignments/{assignment_id}/reassign` | `{assignee_id}` từ thao tác **Giao lại** trên dòng người nhận. | `200 {cancelled_assignment: AssignmentView, new_assignment: AssignmentView}`. |

`counts_by_status` có đủ khóa `assigned`, `in_progress`, `submitted`, `approved`, `revision_needed`, `cancelled` với giá trị số. Tổng số người đang thực hiện loại trừ Assignment đã hủy. Quá hạn là cờ tính tại thời điểm đọc nếu Task còn hoạt động, có `due_at < now` và Assignment chưa `approved` hoặc `cancelled`. UI hiển thị cờ riêng bên cạnh trạng thái. Quá hạn vẫn được Submit.

Hủy cập nhật các Assignment chưa kết thúc và lan xuống Subtask đang hoạt động dưới Assignment bị hủy. Giao lại tạo Assignment và Draft mới trong cùng transaction với việc hủy Assignment cũ. Nếu giao lại một Subtask, Draft mới giữ ngữ cảnh `readonly` đã chia sẻ và bắt đầu với các Field `editable` trống. Trả `409 ASSIGNMENT_NOT_REASSIGNABLE` khi Assignment đã `approved` hoặc `cancelled`, hoặc `409 ASSIGNEE_ALREADY_ASSIGNED` khi người thay thế đã có một Assignment trong cùng Task. Ràng buộc hiện tại là duy nhất theo `(task_id, assignee_id)`. Mọi Draft và Submission lịch sử vẫn tồn tại.

Lần lưu đầu có thay đổi chuyển `assigned → in_progress`. Lưu sau yêu cầu sửa chuyển `revision_needed → in_progress`. Lưu khi đang `submitted` hoặc `approved` giữ trạng thái của lần nộp gần nhất. Submit và Review cập nhật trạng thái theo phần bên dưới.

**Nghiệm thu** — Khi một trong hai người được duyệt, tiến độ Task hiển thị `1/2`. Hủy một Assignment không thay đổi trạng thái người nhận khác. Hủy Parent Assignment chặn Submit của Subtask liên quan. Giao lại bảo toàn lịch sử của người cũ và tạo Draft riêng cho người mới.

## UC-B03 Giao Subtask

Từ tab **Việc con**, Parent Assignee chọn **Tạo việc con**. UI lấy phạm vi có thể giao từ Parent Assignment. Người dùng chọn Workspace đích, người nhận, Field để sửa, Field chia sẻ chỉ đọc, tiêu đề, hướng dẫn và hạn. UI hiển thị cảnh báo trước nút xác nhận nếu Field đã được giao hoặc hạn Subtask muộn hơn hạn cha.

| API | Request | Thành công |
|---|---|---|
| `GET /api/assignments/{parent_assignment_id}/subtasks` | `status?` và query phân trang. | `200 Page<TaskSummary>` cho tab Việc con, gồm các Subtask người gọi được xem theo trạng thái đã chọn. |
| `GET /api/assignments/{parent_assignment_id}/subtask-options` | ID trên route. | `200 {fields: [{template_field_id, field_key, label, allowed_access_modes}], workspaces: [{id, name}], sibling_subtasks: [{task_id, workspace_id, title, editable_template_field_ids}], parent_due_at}`. Chỉ trả Subtask đang hoạt động mà người gọi được xem. |
| `POST /api/assignments/{parent_assignment_id}/subtasks` | `{workspace_id, title, assignee_ids, editable_template_field_ids, readonly_template_field_ids?, instructions?, due_at?}` | `201 {task: TaskSummary, assignments: AssignmentView[], warnings: Warning[]}`. UI mở chi tiết Subtask. |

Server suy ra `template_id` từ Parent Assignment. Quyền Field khi truyền xuống Subtask **không được phép tăng** (`DEC-026`): Field `editable` ở cha có thể giao xuống làm `editable`, `readonly` hoặc bỏ chọn (ẩn); Field `readonly` ở cha chỉ có thể giao xuống làm `readonly` hoặc bỏ chọn (ẩn); Field ngoài scope ở cha không thể truyền xuống. Field `editable` phải khác rỗng, thuộc mẫu và nằm trong phạm vi người giao có quyền sửa. Hai danh sách Field phải rời nhau. Mỗi người nhận là thành viên hoạt động ở Workspace đích. Parent Assignment bị hủy hoặc quyền đã đổi giữa lúc chọn và xác nhận phải được kiểm tra lại trước khi ghi. `422 INVALID_FIELD_SCOPE` hoặc `INVALID_ASSIGNEE` gắn lỗi đúng lựa chọn. `409 PARENT_ASSIGNMENT_CANCELLED` yêu cầu tải lại.

Server kiểm tra lại và trả `FIELD_OVERLAP` (chỉ so với các Subtask đang `active` cùng `parent_assignment_id` mà người gọi được xem) hoặc `DUE_AFTER_PARENT` dưới dạng warning. Tạo Subtask, scope và các Draft riêng trong cùng transaction. Các Field được chọn làm `readonly` được **đóng băng giá trị hiện tại từ Parent Draft vào `child_draft.field_values`** lúc tạo Subtask (cha sửa sau đó không đổi Draft con; khi `reassign` Subtask, Draft mới giữ lại phần `readonly` này). Field `editable` bắt đầu trống. Field không được chọn (kể cả đang là `readonly` ở cha) không được copy giá trị, bị ẩn khỏi Form bên trái và để trống trên Preview/Export của Subtask. Tạo Subtask không ghi vào Draft cha.

**Nghiệm thu** — Parent Assignee thuộc hai Workspace giao được một Subtask hợp lệ. Thành viên của Workspace đích mở được Subtask của họ. Truy cập link Parent Task hoặc Field ngoài phạm vi bị từ chối. Hai Subtask được giao cùng một Field vẫn tạo thành công với warning, mỗi nhóm có bản nháp riêng.

## UC-B04 Submit

Trong Draft thuộc Assignment, editor hiển thị **Nộp bài** theo quyền `assignment_context.can_submit` (`false` khi Task đã hủy hoặc Assignment đã ở trạng thái kết thúc `approved` / `cancelled`, theo `DEC-025`). Khi bấm, UI lưu thay đổi còn treo, đọc kết quả `validation.gate.submit_allowed` của Draft vừa lưu, hiển thị phạm vi sẽ nộp và yêu cầu xác nhận nếu đủ điều kiện. Nếu lưu thất bại hoặc còn lỗi validation, UI giữ nội dung hiện tại để sửa hoặc thử lại.

- `POST /api/submissions` dùng `SubmissionCreateRequest` với `assignment_id` và `expected_draft_version`. Server tự đọc giá trị từ Draft.
- Trong một transaction, server kiểm tra quyền, trạng thái, version và quy tắc deterministic. Với Subtask, chỉ xét Field `editable` và `field_values_snapshot` **chỉ chụp các Field `editable`** (loại bỏ `readonly`, khớp `COMMUNICATION_DOMAIN.md §5.3` và `DEC-026`). Kết quả LLM là cảnh báo. Server tạo `SubmissionSnapshot` bất biến, cập nhật `latest_submission_id`, chuyển Assignment sang `submitted` và ghi sự kiện.
- `201` trả `{submission: SubmissionSnapshot, assignment: AssignmentView}`. UI hiện mã bài nộp và link xem bản vừa nộp. Draft tiếp tục sửa được và các lần nộp trước vẫn truy cập được theo quyền.
- `409 DRAFT_VERSION_CONFLICT` yêu cầu nạp lại version trước khi gửi lại. `409 ASSIGNMENT_CANCELLED` hoặc `409 ASSIGNMENT_ALREADY_APPROVED` dừng thao tác (khi Assignment đã `approved`, Draft vẫn xem/lưu/export được bình thường nhưng không thể Submit thêm; muốn giao đợt bổ sung thì tạo Task/Subtask mới theo `DEC-007` và `DEC-025`). `422 SUBMISSION_BLOCKED` trả kèm `detail.validation: ValidationResult` để UI hiển thị lỗi theo Field.

Khi một thao tác cần nhiều khóa, thứ tự là Task, Assignment rồi Draft. Submit, autosave và Apply dùng thứ tự này cho các dòng cần khóa trong cùng transaction. Sau khi lấy khóa, kiểm tra lại trạng thái và version trước khi ghi. Review dùng cùng khóa Assignment để xác định bản nộp mới nhất.

**Nghiệm thu** — Sửa Draft sau Submit không đổi snapshot cũ. Nộp lần nữa khi Assignment chưa kết thúc (`submitted` hoặc `revision_needed`) tạo ID mới và chỉ cập nhật con trỏ bản nộp mới nhất. Nộp sau khi Assignment đã `approved` bị chặn `409 ASSIGNMENT_ALREADY_APPROVED` nhưng Draft vẫn mở sửa/export bình thường. Field bắt buộc ngoài phạm vi Subtask và Field `readonly` không chặn Submit và không xuất hiện trong `field_values_snapshot`.

## UC-B05 Review và UC-A09 A4 Export Submission

Từ tab **Bài nộp**, Assigner chọn Assignment từ tiến độ Task rồi chọn lần nộp. Assignee dùng `my_assignment.id` để xem lịch sử của mình. Màn chi tiết hiển thị mã, version, dữ liệu của snapshot và quyết định đã có. Assigner chọn **Duyệt** hoặc **Yêu cầu sửa** và nhập phản hồi. Link trực tiếp luôn mở đúng `submission_id`.

| API | Request | Thành công |
|---|---|---|
| `GET /api/assignments/{assignment_id}/submissions` | Query phân trang. | `200 Page<{id, public_code, assignment_id, source_draft_version, created_at, is_latest, review: ReviewView \| null}>`, mới nhất trước. |
| `GET /api/submissions/{submission_id}` | ID trên route. | `200 SubmissionDetail`. |
| `POST /api/submissions/{submission_id}/review` | `{decision: approved \| revision_requested, feedback?}`. Khi yêu cầu sửa, phản hồi phải có nội dung để Assignee biết cần sửa gì. | `201 {review: ReviewView, assignment: AssignmentView}`. |
| `POST /api/submissions/{submission_id}/renders/preview` | `{}` khi mở PDF preview của bài nộp. | `200 {id, submission_id, format, purpose, content_url}` với `format=pdf` và `purpose=preview`. Dùng route tải nội dung RenderSnapshot hiện có và kiểm tra quyền trên Submission nguồn. |
| `POST /api/submissions/{submission_id}/exports` | `{format: docx \| pdf}` từ nút **Tải DOCX/PDF** trên chi tiết Submission. | `200` kèm tệp, `Content-Disposition`, `X-Render-Snapshot-Id` và `X-Artifact-SHA256`. |

Review khóa dòng Assignment trước khi kiểm tra `latest_submission_id` và ghi quyết định. Một snapshot có tối đa một Review. `409 SUBMISSION_NOT_LATEST` hoặc `REVIEW_ALREADY_EXISTS` tải lại danh sách bài nộp và giữ phản hồi đang soạn. User được quyền xem snapshot cũ vẫn mở được snapshot đó để đọc. Review gắn với snapshot, cập nhật trạng thái Assignment thành `approved` hoặc `revision_needed` và tạo thông báo cho Assignee.

Assigner của Task được export Submission theo UC-A09 A4. Preview và export dùng engine hiện có với mẫu và giá trị đã lưu trong snapshot. Lưu RenderSnapshot có `submission_id`, với `draft_id` và `source_draft_version` đều `null` theo DB. Version hiển thị trên màn Review lấy từ `SubmissionSnapshot.source_draft_version`. Bản xuất Subtask dùng Field trong snapshot và bố cục mẫu. `readonly` là ngữ cảnh của Draft preview. Apply, Review và Export đều lấy dữ liệu từ snapshot đã nộp. Renderer chạy ngoài transaction. Nếu lỗi, UI giữ đúng snapshot đang xem để thử lại.

Khi tải nội dung, server phân quyền theo nguồn Draft hoặc Submission của RenderSnapshot. Với request tạo tệp, kiểm tra lại quyền trước khi trả kết quả nếu trong lúc render có thể thay đổi membership hoặc Assignment. UI dùng `apiDownload(content_url)` rồi gắn object URL của blob vào iframe, vì iframe mở URL API trực tiếp không nhận Authorization từ client dùng chung. Giải phóng object URL khi đổi preview hoặc rời màn hình. TV2 và TV3 dùng cùng cách tải cho Draft và Submission.

**Nghiệm thu** — Với hai tab, khi Assignee nộp bản mới trước lúc Assigner duyệt bản cũ, API Review trả `409`. Review và file xuất của một Submission đã chọn vẫn dùng nguyên dữ liệu kể cả khi Draft đã đổi. Duyệt Subtask không đổi Draft hoặc trạng thái Parent Assignment.

## UC-B06 Apply

Từ tab **Tích hợp kết quả**, Parent Assignee mở các đóng góp đã duyệt theo từng Field. Nếu có nhiều giá trị, UI để người dùng chọn, kết hợp hoặc tự chỉnh. Root Assigner dùng cùng tab để chọn Draft cá nhân có cùng `template_id`, hoặc tạo Draft mới qua API đang có `POST /api/templates/{template_id}/drafts`.

| API | Request | Thành công |
|---|---|---|
| `GET /api/tasks/{task_id}/apply-options` | `target_draft_id?`, `source_task_ids?` cho chế độ Root Assigner. | `200 {target_draft: {id, template_id, version} \| null, targets: [{id, title, version}], fields: [{template_field_id, field_key, label, current_value, contributions: [{submission_id, source_task_id, public_code, value}]}]}`. Khi chưa chọn target, Root Assigner nhận danh sách Draft hợp lệ để chọn. |
| `POST /api/apply` | Dùng `ApplyRequest`. Gửi `parent_draft_id, expected_parent_draft_version, target_template_field_id, value_after, apply_mode, source_submission_ids`. | `200 {draft_id, draft_version, field_key, value_after, apply_log_id}`. |

Backend chỉ nhận các nguồn đã duyệt thuộc đúng ngữ cảnh và có Field đích. Với Parent Assignee, nguồn đến từ các Subtask dưới Parent Assignment của họ và target là Draft của Assignment đó. Với Root Assigner, nguồn đến từ các Task gốc do họ giao trên cùng mẫu và target là Draft cá nhân thuộc họ. Tập Field đích phải nằm trong quyền chỉnh sửa của người dùng. Với `direct`, gửi đúng một nguồn và sao chép giá trị của Field. Với `combine` hoặc `rewrite`, người dùng cung cấp giá trị sau khi chỉnh và chọn toàn bộ Submission đã dùng. `ApplyRequest.value_after` giữ kiểu `JsonValue` trong schema dùng chung. Với Draft Editor hiện tại, gửi và lưu giá trị theo biểu diễn chuỗi của Field, gồm chuỗi JSON rich text của `long_text`. Server kiểm tra kiểu và giá trị của Field đích trước khi ghi. Khi trường đích có giá trị, UI hiện giá trị hiện tại, giá trị sẽ ghi và nút xác nhận. Version trong `ApplyRequest` phải là version vừa được người dùng xem và xác nhận.

Server ghi đúng Field, tăng version, ghi log giá trị trước/sau và toàn bộ nguồn trong cùng transaction. `409 DRAFT_VERSION_CONFLICT` tải lại giá trị đích và yêu cầu xác nhận lại. `422 INVALID_APPLY_SOURCE` giữ phần đang chỉnh để chọn nguồn hợp lệ. Khi chưa có nguồn phù hợp, tab hiện trạng thái trống và người dùng vẫn có thể sửa Draft bằng editor.

**Nghiệm thu** — Apply từ hai nguồn tạo một log với hai source. Gửi version cũ hoặc nguồn ngoài phạm vi không đổi Draft. Duyệt một Subtask không tự động Apply, không Submit hộ Parent và không sửa snapshot nguồn.

## UC-B07 Thảo luận trên Task

Assigner vào **Workspace → Công việc → chọn Task → Thảo luận**. Assignee vào **Việc của tôi → chọn Task → Thảo luận**. Hai đường dẫn mở `/app/tasks/:taskId?tab=discussion` (kênh Chung) hoặc `/app/tasks/:taskId?tab=discussion&assignmentId=:assignmentId` (kênh Riêng theo Assignment). TV2 gắn tab và truyền `taskId` vào `TaskDiscussion` của TV1. Thảo luận áp dụng **mô hình 2 kênh (`DEC-026`)**: bảng `task_comments` giữ `task_id NOT NULL` và bổ sung cột `assignment_id` (nullable) kèm Composite FK `(assignment_id, task_id)` tới `task_assignments(id, task_id)` (`ON DELETE RESTRICT`, thêm `UNIQUE(id, task_id)` trên `task_assignments`).

- **Kênh Chung (`assignment_id = null`):** Assigner và mọi Assignee của Task đọc/gửi chung một lịch sử thống nhất; **chỉ được `@mention` `field`** (chặn mention `submission` với `422 INVALID_MENTION`).
- **Kênh Riêng (`assignment_id = <id>`):** Chỉ Assigner và đúng Assignee của Assignment đó đọc/gửi; được `@mention` cả `field` lẫn `submission` thuộc đúng `assignment_id` đó. Mọi người khác (kể cả Assignee khác cùng Task và Workspace admin không tham gia Task) nhận `404`.

| API | Request | Thành công |
|---|---|---|
| `GET /api/tasks/{task_id}/comments` | `assignment_id?` (bỏ trống = kênh Chung, truyền ID = kênh Riêng) và query phân trang. | `200 Page<TaskCommentView>`, cũ nhất trước theo `created_at, id`. |
| `POST /api/tasks/{task_id}/comments` | `{body, assignment_id?, mentions?}`. Mặc định `assignment_id=null`, `mentions=[]`. Mỗi mention gửi `{offset, length, type: field \| submission, id}`. | `201 TaskCommentView`. |
| `GET /api/tasks/{task_id}/mention-options` | `type: field \| submission`, `assignment_id?` (bắt buộc khi `type=submission`), `q?` và phân trang. | `200 Page<{type, id, label}>` sau khi lọc theo kênh và quyền. |

`TaskCommentView` gồm `id, task_id, assignment_id: EntityId | null, author_id, author_display_name, body, mentions, created_at`. Server bổ sung `field_key` và `label` cho mention Field, hoặc `public_code` cho mention Submission. `offset` bắt đầu từ 0, tính theo Unicode code point của chính chuỗi `body` đã gửi. Server kiểm tra span hợp lệ, không chồng lấn và đối tượng được nhắc thuộc đúng Task/kênh/phạm vi: Field của Subtask phải thuộc scope được xem; Submission chỉ hợp lệ trong kênh Riêng (`assignment_id != null`) và phải thuộc đúng `assignment_id` đó. Mention Submission mở trang xem snapshot. Mention Field mở Draft của người xem ở `/app/drafts/:draftId?field=:fieldKey` nếu người xem có quyền trên Draft và Field đó; nếu không, UI hiển thị nhãn dưới dạng văn bản.

Ví dụ request tới `POST /api/tasks/50/comments`. Dùng cùng mẫu này trong test TypeScript và Python để kiểm tra cách đếm span.

```json
{
  "body": "😀 Hỏi @Kinh phí",
  "assignment_id": null,
  "mentions": [
    {"offset": 6, "length": 9, "type": "field", "id": 60}
  ]
}
```

`422 INVALID_COMMENT` hoặc `INVALID_MENTION` giữ nguyên nội dung đang soạn. `404` khi không có quyền đọc Task hoặc kênh Riêng (bao gồm Workspace admin không phải Assigner/Assignee), `403` khi được đọc kênh nhưng không được gửi (ví dụ Task đã hủy). Sau `201`, UI thêm comment đã lưu. Người khác nhận cập nhật khi mở lại hoặc làm mới tab. Assigner và Assignee được gửi trong Task đang hoạt động và vẫn xem được lịch sử sau khi Task bị hủy. Inbox dẫn tới đúng kênh qua thông báo, và việc gửi bình luận không ghi vào Draft, Submission hoặc Review.

**Nghiệm thu** — Hai người được phép mở cùng kênh từ hai điểm vào. Gửi rồi tải lại vẫn thấy comment. Outsider và Workspace admin không tham gia Task nhận `404` khi gọi trực tiếp API comment. Assignee A nhận `404` khi mở/gửi vào kênh Riêng của Assignee B. Gửi mention `submission` trong kênh Chung (`assignment_id = null`) bị chặn `422 INVALID_MENTION`. Chuỗi gõ tay có dấu `@` vẫn là văn bản thường.

## Thông báo và dữ liệu sự kiện

TV5 dùng `activity_events` trên `main` để dựng feed trong ứng dụng. Producer ghi sự kiện cùng transaction với thay đổi nghiệp vụ. Dữ liệu nội bộ bàn giao gồm `id, event_type, actor_id, occurred_at, workspace_id, task_id, entity_type, entity_id` và `payload`. Payload mang `assignment_id` hoặc `submission_id` khi áp dụng. Producer điền ID từ dữ liệu server.

| Sự kiện | Producer | Người thấy và đích mở |
|---|---|---|
| `AssignmentCreated` | TV2, hoặc TV4 cho Assignment của Subtask. | Duy nhất `assignee_id` mới (`!= actor_id`), mở `/app/tasks/:taskId`. Một thông báo trên mỗi Assignment mới (kể cả khi `reassign` cho người mới). `TaskAssigned` chỉ dùng cho lịch sử audit của Task. |
| `TaskCancelled` / `AssignmentCancelled` | TV2 (khi hủy Task, hủy lan sang Subtask, hủy 1 Assignment hoặc hủy Assignment cũ lúc `reassign`). | Mỗi `assignee_id` có Assignment chuyển sang `cancelled` (`!= actor_id` và còn membership), mở `/app/tasks/:taskId`. |
| `SubmissionCreated` | TV3 | Duy nhất `task.assigner_id` mở `/app/tasks/:taskId/submissions/:submissionId`. Workspace admin không phải Assigner không nhận. |
| `SubmissionApproved` / `RevisionRequested` | TV3 | Duy nhất `assignment.assignee_id` của lần nộp mở `/app/tasks/:taskId/submissions/:submissionId`. |
| `TaskCommentCreated` | TV1 | Kênh Chung (`assignment_id = null`): Assigner và các Assignee đang hoạt động trên Task (trừ `actor_id`), mở `/app/tasks/:taskId?tab=discussion`. Kênh Riêng (`assignment_id = <id>`): chỉ 1 người đối diện (Assigner hoặc đúng Assignee đó), mở `/app/tasks/:taskId?tab=discussion&assignmentId=:assignmentId`. Workspace admin không tham gia Task không nhận. |

`GET /api/me/notifications` dùng query phân trang, trả `200 Page<{id, event_type, task_id, submission_id: EntityId | null, title, occurred_at, href}>`, mới nhất trước. Server chỉ trả các sự kiện nhắm tới `CurrentUserId` (`actor_id != CurrentUserId`), kiểm tra lại quyền ở thời điểm đọc và phát tối đa một thông báo cho cùng thay đổi nghiệp vụ. **Scope MVP (`DEC-026`)**: feed trong ứng dụng có thể tải lại, **không làm trạng thái `read/unread`** (không chấm chưa đọc, không badge đếm, không thêm bảng `notification_reads`). Sự kiện không tự cấp quyền truy cập nội dung.

**Nghiệm thu** — Mỗi người nhận chỉ thấy thông báo nhắm tới chính họ. Hủy Task/Assignment hoặc `reassign` phát thông báo hủy cho Assignee bị hủy và thông báo giao việc cho người mới. Bình luận ở kênh Riêng của Assignee B không xuất hiện trên Inbox của Assignee A. Nếu quyền đã bị thu hồi, feed và đường dẫn trực tiếp đều không tiết lộ Task hoặc Submission.

## Điểm bàn giao và thứ tự ghép

| Owner | Công việc độc lập ban đầu | Bàn giao trước lúc ghép |
|---|---|---|
| **TV1** | Workspace và membership với người dùng seed. Thảo luận với Task có sẵn trong test. | API Workspace và `TaskDiscussion({taskId})`. Nhận kiểm tra quyền từ TV2 và lookup mention từ TV3/TV4. |
| **TV2** | Task, Assignment, tiến độ và editor với Workspace/membership có sẵn trong test. | `TaskDetail`, điểm gắn tab, `AssignmentEditorContext`, policy đọc Task/Assignment và sự kiện giao việc. TV2 giữ phần nối route Task và Draft Editor. |
| **TV3** | Submit/Review/Export với Assignment và Draft có sẵn. | API Submission, lookup Submission theo quyền cho TV1 và lookup nguồn đã duyệt cho TV5. Dùng phạm vi Field của TV4. |
| **TV4** | Subtask với hai Workspace và Parent Assignment có sẵn. | Hàm scope gồm Field ID, key và access mode. TV2 dùng để đọc/lưu/render Draft, TV3 dùng để xác thực Submit, TV1 dùng để lọc mention. |
| **TV5** | Apply với approved Submission có sẵn. Notifications với activity events có sẵn. | API và tab Apply, Inbox có deep link về route chuẩn của TV2. |

Tạo fixture chung gồm hai Workspace, một Assigner, hai Assignee, một Outsider, một Parent Assignment, một Subtask có Field được sửa và chỉ đọc, hai bản nộp trên cùng Assignment với một bản đã duyệt, và một Draft đích có giá trị cần xác nhận ghi đè. Dùng cơ chế nhiều danh tính dev và `CurrentUserId` đã có trên `main`. Kiểm thử quyền gọi API độc lập với việc UI ẩn nút.

1. **Mốc 1** — Tạo Workspace → thêm thành viên → giao một Task cho hai người → mỗi người điền, nộp và được duyệt độc lập. Ghép bình luận thường, tiến độ và thông báo giao việc.
2. **Mốc 2** — Từ Parent Assignment giao Subtask ở Workspace khác → điền và nộp đúng phạm vi → duyệt → Apply thủ công. Ghép `@mention`, export snapshot, hủy lan xuống Subtask và giao lại.

Mỗi PR có test API và UI hoặc test luồng đi qua màn hình thật, gắn UC ID. Hai mốc có test tích hợp trên PostgreSQL. Test chạy qua cả trường hợp hợp lệ, mất quyền, conflict version và trường hợp gửi đồng thời có thể làm đổi bản nộp mới nhất. Dùng các lệnh kiểm tra trong [AGENTS.md](../../AGENTS.md#3-verification-commands--workflow). Cập nhật trạng thái triển khai sau khi dữ liệu và luồng thật đã được kiểm chứng.

## Quyết định đã chốt

| Điểm | Quyết định chính thức | Tham chiếu |
|---|---|---|
| **1. Một mẫu trên mỗi Task (`UC-B01`)** | Một Task gắn đúng một phiên bản `template_id` đã publish (chọn 1 mẫu và 1 hoặc nhiều người nhận). | [ISS-012](../management/ISSUES.md) · [DEC-024](../management/DECISIONS.md) |
| **2. Submit sau khi đã `approved` (`UC-B04`)** | `approved` (cùng `cancelled`) là trạng thái kết thúc: `can_submit = false` và `POST /api/submissions` trả `409 ASSIGNMENT_ALREADY_APPROVED`. Draft vẫn mở xem/lưu/export; muốn giao đợt bổ sung thì tạo Task/Subtask mới. | [ISS-013](../management/ISSUES.md) · [DEC-025](../management/DECISIONS.md) |
| **3. Đóng băng ngữ cảnh `readonly` lúc tạo Subtask** | Truyền quyền không tăng (`editable → editable \| readonly \| ẩn`, `readonly → readonly \| ẩn`). Copy đóng băng giá trị `readonly` vào `child_draft.field_values` lúc tạo Subtask và khi `reassign`; Field không chọn thì không copy và bị ẩn. `PUT /api/drafts/{id}` chỉ nhận `editable` (`422 FIELD_OUT_OF_SCOPE` cho khóa ngoài `editable`) và merge giữ `readonly`; `Submit` chỉ chụp `editable`. | [DEC-026](../management/DECISIONS.md) |
| **4. Quyền Workspace Admin (`Admin visibility`)** | Admin (không phải Assigner/Assignee) xem được danh sách Task, `TaskDetail`, tiến độ (`draft_id = null`, `latest_submission_id = null`), hủy và giao lại; không đọc Draft, Submission, Discussion (`404`) và không nhận thông báo bài nộp/bình luận của Task đó. | [DEC-026](../management/DECISIONS.md) |
| **5. Final Export Draft của Subtask** | Áp dụng cùng validation gate `editable` như Submit (cả ở validation lẫn bước điền DOCX); dựng toàn bộ bố cục mẫu với `editable` + `readonly`, để trống ngoài scope. | [DEC-026](../management/DECISIONS.md) |
| **6. Thảo luận 2 kênh (`UC-B07`)** | Giữ `task_comments.task_id NOT NULL` và thêm migration cột `assignment_id NULL` kèm Composite FK `(assignment_id, task_id)`: kênh Chung (`assignment_id = null`) chỉ mention `field`; kênh Riêng (`assignment_id = <id>`, Assigner ↔ đúng Assignee đó) mention được cả `field` và `submission`. | [DEC-018](../management/DECISIONS.md) · [DEC-026](../management/DECISIONS.md) |
| **7. Phạm vi `FIELD_OVERLAP` & Inbox MVP** | Overlap chỉ so sánh các Subtask `active` cùng `parent_assignment_id` mà người gọi được xem. Inbox lọc đúng người nhận + kiểm tra quyền lúc đọc, **có thông báo hủy việc (`TaskCancelled` / `AssignmentCancelled`) cho Assignee bị hủy**, và **không làm `read/unread` ở MVP**. | [DEC-026](../management/DECISIONS.md) |
