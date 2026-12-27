# Audit UX và kế hoạch cải tiến DocFill

**Plan hợp nhất** · Mốc audit `main` tại `6ab0eda`, ngày 26/12/2026. Báo cáo giữ mã `UX-01`–`UX-14` để tra cứu. Các mục `UX-15`–`UX-18` bổ sung phát hiện từ [audit độc lập](../test/ux-audit-independent.md) và [bản đối chiếu](../test/ux-audit-comparison.md).

**Tiến độ.** Đã triển khai Đợt 1–4 trên branch `trong-update-ux`. Commit `cfcf2fc` chứa Đợt 1–2, commit `4fe5f19` chứa Đợt 3. Kết quả kiểm thử theo từng đợt nằm trong nhật ký triển khai. [Đợt 1](IMPLEMENTATION_STATUS.md#ux-stabilization-phase-1) · [Đợt 2](IMPLEMENTATION_STATUS.md#ux-workflow-connections-phase-2) · [Đợt 3](IMPLEMENTATION_STATUS.md#ux-screen-refinements-phase-3) · [Đợt 4](IMPLEMENTATION_STATUS.md#ux-overview-entry-and-route-cleanup-phase-4)

## 1. Quyết định ưu tiên

1. **Bảo vệ nội dung Bản nháp trước.** `UX-15` là **P0** vì người dùng có thể mất phần vừa gõ khi rời editor. `UX-16` là **P1** vì thao tác xử lý `409` có thể ghi đè trường người dùng chưa sửa. Hai lỗi cùng ảnh hưởng tính toàn vẹn của nội dung, kể cả khi người dùng đang làm đúng theo các nút trên giao diện.
2. **Khôi phục đường vào công việc trong cùng đợt ổn định.** Sửa ô ưu tiên dẫn sai bộ lọc và trạng thái Tổng quan báo hết việc khi tải Assignment lỗi (`UX-03`, `UX-17`). Sửa nút quay lại trên trang tạo Mẫu biểu cùng đợt vì phạm vi nhỏ. Hạ `UX-01` từ P0 xuống **P2** vì người dùng vẫn có đường về Thư viện qua sidebar.
3. **Nối các bước nghiệp vụ đang đứt.** Ưu tiên đường đọc phản hồi khi sửa bài, lối tạo mẫu từ form giao việc, khả năng tiếp tục rà soát DOCX cá nhân và lối mở đúng đối tượng sau Submit/Apply (`UX-04`, `UX-07`, `UX-18`, `UX-08`).
4. **Sau đó cải thiện bố cục, ngôn ngữ và bàn phím.** Đặt `UX-02`, `UX-05` và `UX-06` ở **P2** trong phạm vi đã thu hẹp. Kiểm chứng riêng trước khi cân nhắc duyệt Field hàng loạt, tự bỏ bước chọn Workspace, chia sẻ hàng loạt trường chỉ đọc hoặc thay điều hướng mobile bằng drawer.

## 2. Tác vụ và bất biến nghiệp vụ

| Tác vụ chính | Người dùng và điểm hoàn thành | Truy vết |
| --- | --- | --- |
| Nhận việc, điền hoặc sửa rồi nộp | Assignee tìm đúng Assignment, hiểu yêu cầu, lưu phần được giao và tạo Submission của phiên bản vừa nộp | A8–A11, B2, B5 · UC-A06–UC-A09, UC-B02, UC-B04 |
| Làm tài liệu cá nhân | Người dùng nhập DOCX cá nhân hoặc dùng Mẫu biểu đã xuất bản, tiếp tục qua nhiều phiên và xuất văn bản đúng thể thức | A4–A5, A8–A12 · UC-A06, UC-A09, UC-C01–UC-C03 |
| Chuẩn bị Mẫu biểu và giao việc | Người soạn rà soát Field và Binding, xuất bản Mẫu biểu dùng lại. Người có quyền chọn Workspace, Mẫu biểu và người nhận | A1–A7, B1 · UC-A01–UC-A05, UC-B01 |
| Phối hợp, duyệt và tích hợp | Các vai trò theo Task chia Subtask có phạm vi rõ, duyệt Submission đủ điều kiện và chủ động đưa kết quả vào Draft đích | B4–B10 · UC-B03, UC-B05–UC-B08 |

- **Tài liệu và thể thức.** `FormattingPreset` mô tả quy cách. `DocumentTemplate` là Mẫu biểu với cấu trúc, Field và Binding. `DocumentDraft` chứa giá trị đang điền. Hai nguồn Mẫu biểu là Preset và DOCX. Tài liệu cá nhân dùng một lần có quy trình rà soát Field riêng về mục đích, dùng chung editor, và nằm ngoài danh sách Mẫu biểu đủ điều kiện giao việc. Backend kết xuất DOCX/PDF theo dữ liệu và quy tắc xác định. [Glossary](../../GLOSSARY.md) · [Miền Preset và Template](../analysis-and-design/PRESET_DOMAIN.md)
- **Lưu, kiểm tra và nộp.** Mỗi Assignment có một Draft riêng. Submit tạo Submission bất biến và Draft vẫn sửa được sau khi nộp. Quy tắc xác định và trường bắt buộc quyết định điều kiện Submit và Final Export. Subtask chỉ kiểm tra trường `editable` trong phạm vi được giao. Draft Export vẫn khả dụng khi chưa đủ chuẩn xuất bản cuối. AI đưa cảnh báo có căn cứ và không quyết định điều kiện nộp hoặc xuất bản cuối. [Yêu cầu nghiệp vụ](../requirements/use-case-specification.md#2-use-case-specifications) · [Quy tắc dự án](../../AGENTS.md)
- **Quyền, review và Apply.** Vai trò gắn với Workspace và quan hệ Task. Backend kiểm tra quyền khi đọc hoặc ghi đối tượng, kể cả từ deep link. Review chỉ áp dụng một lần cho Submission mới nhất còn đủ điều kiện. Apply là thao tác thủ công, có kiểm tra phiên bản, xác nhận ghi đè và ghi nguồn. Duyệt hoặc Apply kết quả của Việc con không tự nộp hay tự duyệt Việc cha. [Miền phối hợp](../analysis-and-design/COMMUNICATION_DOMAIN.md) · [Hợp đồng phối hợp](../analysis-and-design/WORKSPACE_WORKFLOW_CONTRACT.md) · [Các quyết định](DECISIONS.md)

## 3. Hiện trạng và bằng chứng

| Khu vực | Đường dẫn và hành vi hiện có | Bằng chứng |
| --- | --- | --- |
| Đăng nhập và shell | Firebase đưa người đã đăng nhập về Tổng quan hoặc đích được bảo vệ trước đó. Route gốc ở chế độ dev đưa tới `/app/forms/new`. Sidebar có Tổng quan, Việc của tôi, Không gian làm việc, Thư viện tài liệu và Preset. Chuông mở Thông báo. Editor có header riêng | [routes.tsx](../../apps/web/src/app/routes.tsx#L18) · [AppShell.tsx](../../apps/web/src/app/AppShell.tsx#L167) |
| Tổng quan và tìm việc | `/app/overview` tổng hợp việc được giao, thông báo, Workspace và Draft cá nhân. `/app/tasks` có hai chế độ nhận việc và điều phối. Đường “Quá hạn / Cần sửa” hiện chuyển sang `?overdue=1` | [OverviewScreen.tsx](../../apps/web/src/app/screens/OverviewScreen.tsx#L95) · [MyTasksPage.tsx](../../apps/web/src/features/tasks/MyTasksPage.tsx#L76) |
| Thư viện và tạo Mẫu biểu | `/app/forms` có khu vực cá nhân và Mẫu biểu. “Thêm tài liệu” mở chọn DOCX cá nhân, sau đó vào `/app/forms/:id` để rà soát trước khi tạo Draft. “Thêm mẫu biểu” mở `/app/forms/new` với hai nguồn. Thẻ mẫu đã xuất bản mở chi tiết mẫu trước bước đặt tên Draft | [LibraryPage.tsx](../../apps/web/src/features/library/LibraryPage.tsx#L149) · [TemplateImportPage.tsx](../../apps/web/src/features/template-authoring/TemplateImportPage.tsx#L1204) |
| Soạn, kiểm tra và xuất | `/app/drafts/:id` hiển thị form, autosave, PDF preview và thanh kiểm tra/xuất. Hiện nút Submit theo ngữ cảnh Assignment và khả năng thao tác | [DraftEditorPage.tsx](../../apps/web/src/features/document-filling/DraftEditorPage.tsx#L431) |
| Giao việc và phối hợp | `/app/tasks/assign` chọn Workspace đủ quyền, hoặc mở thẳng form từ Workspace. `/app/workspaces/:id/tasks/new` chọn Mẫu biểu đã xuất bản. `/app/tasks/:id` có các tab theo capabilities. Bài nộp có URL riêng `/app/tasks/:id/submissions/:sid` | [AssignTaskScreen.tsx](../../apps/web/src/app/screens/AssignTaskScreen.tsx#L18) · [CreateTaskPage.tsx](../../apps/web/src/features/tasks/CreateTaskPage.tsx#L60) · [TaskDetailPage.tsx](../../apps/web/src/features/tasks/TaskDetailPage.tsx#L87) |
| Thể thức và thông báo | `/app/presets`, `/app/presets/import`, `/app/presets/:id` phục vụ đọc, nhập và tạo mẫu từ FormattingPreset. `/app/inbox` mở đích theo thông báo. `/app/profile` là lối vào hồ sơ | [AppShell.tsx](../../apps/web/src/app/AppShell.tsx#L238) · [InboxPage.tsx](../../apps/web/src/features/apply-inbox/InboxPage.tsx#L73) |

### Bằng chứng và độ tin cậy

- **Chromium với API giả lập.** Đã tái hiện mất chỉnh sửa khi rời Draft trước autosave. Khi chờ “Đã tự động lưu”, trình duyệt gửi request lưu. Ca `409` hai trường xác nhận request lưu lại mang giá trị cũ của Field B dù chỉ sửa A, dùng phiên bản mới. Phần ghi DB được truy vết trong service, cần E2E với PostgreSQL để xác minh toàn bộ luồng. [Bằng chứng lưu và xung đột](../test/ux-audit-independent.md#kiểm-chứng-và-giới-hạn)
- **Chromium với API giả lập.** Đã tái hiện KPI bỏ sót việc cần sửa chưa quá hạn, Assignment tải lỗi riêng nhưng UI báo không tồn đọng, thư viện thiếu mục mở lại DOCX đang rà soát, nút Back của trang tạo mẫu vô tác dụng, màn chọn Workspace đã có đường quản lý, form giao việc thiếu lối tạo mẫu và `Esc` chưa đóng xác nhận Submit. [Bản đối chiếu](../test/ux-audit-comparison.md)
- **Quan sát ở 1360 × 900 và 390 × 844.** Trên desktop, hàng chờ Tổng quan vẫn đưa tên, trạng thái và nút điền vào cùng hàng. Tiêu đề của thẻ Mẫu biểu có thể nằm dưới vùng nhìn đầu trong fixture Thư viện. Chi tiết Task trên mobile 390 px vừa chiều rộng tài liệu, nhưng các lớp điều hướng đẩy tiêu đề Task xuống thấp. Tab Task chưa chuyển focus bằng phím mũi tên. [Quan sát desktop và mobile](../test/ux-audit-independent.md#quan-sát-bố-cục)
- **Bằng chứng đường cơ sở.** 56 kiểm thử frontend trong 7 bộ đã chạy thành công, Vite build thành công. Audit dựa trên walkthrough chuyên gia, mã nguồn và dữ liệu giả lập. Tần suất tác vụ, mức dễ hiểu của nhãn mới, hiệu quả của khối khởi đầu và mức hữu ích của duyệt nhanh cần thử với người dùng. [Phạm vi kiểm chứng](../test/ux-audit-independent.md#kiểm-chứng-và-giới-hạn)

## 4. Hành trình hiện tại và đích cải tiến

| Hành trình | Luồng hiện tại | Đích sau cải tiến |
| --- | --- | --- |
| Assignee quay lại sửa | Tổng quan → ô ưu tiên hoặc hàng chờ → Task/Draft. Lối điền nhanh bỏ qua nhận xét, KPI có thể dẫn sang danh sách thiếu việc. Người dùng tự tìm Bài nộp để đọc phản hồi | Hai bộ lọc đúng định nghĩa → “Xem yêu cầu sửa” dẫn đúng Submission theo quyền hoặc hiển thị ngữ cảnh ngắn → tiếp tục Draft → lưu → Submit → mở bài nộp vừa tạo |
| Người dùng cá nhân lần đầu và quay lại | Thư viện → “Thêm tài liệu” → chọn DOCX → rà soát → “Tạo bản nháp & Điền ngay”. Nếu về Thư viện trước bước tạo Draft, chưa có lối mở lại. Dùng mẫu có sẵn phải mở trang mẫu để tìm nút tạo Draft | “Nhập DOCX cá nhân” hoặc “Dùng mẫu” trên thẻ đủ điều kiện. Tài liệu đã tải có mục “Tiếp tục rà soát” cho đến khi tạo Draft. Luồng dùng mẫu có bước đặt tên ngắn trước khi mở editor |
| Tạo Mẫu biểu rồi giao việc | Thư viện hoặc Preset → chọn nguồn → cấu hình → xuất bản. Sau đó tự tìm lại Workspace và mẫu trong form giao việc. Khi chưa có mẫu, form chỉ còn lựa chọn trống | Có lối “Tạo & xuất bản Mẫu biểu” từ form thiếu mẫu và lối trở lại đúng Workspace. Từ mẫu đủ điều kiện, “Giao việc từ mẫu này” mang `templateId` sang form, xác minh quyền rõ trước khi giao |
| Chia việc, review và Apply | Chi tiết Task → tab Việc con hoặc Bài nộp → review → tab Tích hợp kết quả → chọn nguồn và Apply. Sau khi cập nhật, người dùng tự tìm Draft đích | Tab và nút chính theo trạng thái → review đúng Submission → Apply có ý thức và xác nhận → mở Draft đích đúng ID → quay lại tab Tích hợp kết quả |

## 5. Phase 4 — Danh mục Phát hiện Ưu tiên (Prioritized Audit Findings)

**P0** dành cho nguy cơ mất nội dung trực tiếp. **P1** là trở ngại lớn trên tác vụ chính hoặc nguy cơ ghi đè dữ liệu có điều kiện. **P2** là ma sát có đường phục hồi hoặc cải thiện khả năng sử dụng. **P3** dành cho công việc bảo trì. Cột đợt thực hiện phản ánh phụ thuộc và chi phí sửa, vì vậy `UX-01` ở P2 vẫn được làm sớm.

| Mã | Mức | Đợt | Quyết định triển khai và căn cứ |
| --- | --- | --- | --- |
| **UX-15** | **P0** | 1 | **Mất phần vừa gõ khi rời Draft.** Chuyển sang Data Router để dùng `useBlocker` khi link quay lại, sidebar hoặc Back/Forward trong app rời Draft trước debounce hoặc trong lúc lưu. Giữ đích ban đầu và cho người dùng lưu, ở lại hoặc xác nhận bỏ thay đổi. [Autosave](../../apps/web/src/features/document-filling/DraftEditorPage.tsx#L201) |
| **UX-16** | **P1** | 1 | **Lưu sau `409` có thể ghi đè Field chưa sửa.** So sánh phiên bản gốc, thay đổi cục bộ và phiên bản mới trên server. Giữ giá trị mới cho trường chưa sửa. Nếu hai phía sửa cùng trường, hiển thị hai giá trị và yêu cầu chọn trước khi lưu với phiên bản mới. Với hợp đồng lưu toàn bộ giá trị, xây payload từ dữ liệu server mới cộng các chỉnh sửa được chọn, theo phạm vi được phép. [Lưu Draft](../../apps/web/src/features/document-filling/DraftEditorPage.tsx#L109) · [Draft service](../../apps/api/app/modules/drafts/service.py#L320) |
| **UX-03** | **P1** | 1 | **KPI đếm sai tập so với đích.** Tách “Quá hạn” và “Cần sửa” dùng `?overdue=1` và `?status=revision_needed`. Tính mỗi số theo cùng định nghĩa với danh sách đích. Khi `next_cursor !== null`, ghi rõ các số tính trên trang đã tải. Hai nhóm có thể giao nhau. [KPI](../../apps/web/src/app/screens/OverviewScreen.tsx#L211) · [Bộ lọc Assignment](../../apps/api/app/modules/tasks/service.py#L449) |
| **UX-17** | **P1** | 1 | **Tổng quan coi lỗi tải như không có việc.** Thể hiện riêng trạng thái tải, lỗi, dữ liệu cũ và không có việc của nguồn Assignment. Thêm “Thử lại” tại hàng chờ, tiếp tục hiển thị khối tải thành công. [Logic tải Tổng quan](../../apps/web/src/app/screens/OverviewScreen.tsx#L95) |
| **UX-01** | **P2** | 1 | **Nút Back tại `/app/forms/new` không điều hướng.** Đổi thành “← Thư viện tài liệu” dẫn về `/app/forms` khi chưa có Template. Nếu người dùng vào từ luồng giao việc, áp dụng đích quay lại nội bộ hợp lệ. Màn hình đã có Template tiếp tục dùng thao tác lưu và quay lại. [Xử lý quay lại](../../apps/web/src/features/template-authoring/TemplateImportPage.tsx#L791) |
| **UX-04** | **P1** | 2 | **Thiếu ngữ cảnh khi cần sửa.** Hiện lối “Xem yêu cầu sửa” ở Assignment `revision_needed` khi có Submission tương ứng và quyền xem. Thêm phản hồi ngắn, hạn và hướng dẫn ở Draft nếu dữ liệu được cấp quyền. Dùng nhãn “Bài nộp” khi người dùng có quyền xem, dùng “Duyệt” ở nơi tác vụ review khả dụng. Hiện phạm vi trường `editable` trong xác nhận Submit của Subtask. [Draft context](../../apps/api/app/contracts/workspace_workflow.py#L104) · [Xác nhận Submit](../../apps/web/src/features/submissions/SubmitAssignmentAction.tsx#L92) |
| **UX-07** | **P1** | 2 | **Thiếu mẫu để giao việc.** Ở Workspace đủ quyền nhưng thiếu Mẫu biểu đã xuất bản, hiện lý do và đường tạo mẫu có khả năng quay lại form với đúng Workspace. Đi từ mẫu đã xuất bản, mang `templateId` tới màn chọn Workspace và form, kiểm tra mẫu còn hợp lệ. Phân biệt chưa có Workspace với có Workspace nhưng thiếu quyền. [Chọn Workspace](../../apps/web/src/app/screens/AssignTaskScreen.tsx#L65) · [Form giao việc](../../apps/web/src/features/tasks/CreateTaskPage.tsx#L190) |
| **UX-18** | **P1** | 2 | **Thiếu lối tiếp tục rà soát DOCX cá nhân.** Thêm “Đang chuẩn bị” trong khu vực cá nhân với “Tiếp tục rà soát” cho đúng chủ sở hữu. Đổi bước cuối của luồng một lần thành “Điền tài liệu”. Sau khi tạo Draft, khu vực cá nhân mở đúng Draft từ mục tương ứng. [Nhập cá nhân](../../apps/web/src/features/library/LibraryPage.tsx#L149) · [Danh sách Mẫu biểu](../../apps/api/app/modules/templates/lifecycle.py#L115) |
| **UX-08** | **P1** | 2 | **Thiếu lối tiếp sau Submit và Apply.** Sau Submit, hiện “Xem bài nộp” theo `submission.id` vừa tạo và lối về công việc. Trong tab Tích hợp kết quả, hiện “Mở bản nháp đích” theo `target.id` được cấp quyền, kèm đường quay lại tab. [Submit](../../apps/web/src/features/submissions/SubmitAssignmentAction.tsx#L47) · [Draft đích của Apply](../../apps/web/src/features/apply-inbox/ApplyTab.tsx#L115) |
| **UX-09** | **P2** | 3 | **Thư viện thiếu hành động dùng mẫu dễ thấy.** Cho “Dùng mẫu” hiện trực tiếp trên thẻ đủ điều kiện và giữ tên thẻ dẫn chi tiết. Phân biệt trạng thái Thư viện rỗng với bộ lọc không khớp. Đổi tên ngay tại thẻ hoặc trong hộp thoại có focus khi mở và đóng. [Thẻ và bộ lọc](../../apps/web/src/features/library/LibraryPage.tsx#L285) |
| **UX-10** | **P2** | 3 | **Chi tiết công việc lặp nút và tab.** Dùng một hành động chính theo trạng thái cùng một hàng tab điều hướng được bằng bàn phím. Giải thích “Được sửa / Chỉ xem tham khảo / Ẩn” ở form Subtask. Ưu tiên làm rõ chính xác trường nào sẽ được chia sẻ. [TaskDetailPage.tsx](../../apps/web/src/features/tasks/TaskDetailPage.tsx#L249) · [CreateSubtaskForm.tsx](../../apps/web/src/features/subtasks/CreateSubtaskForm.tsx#L274) |
| **UX-11** | **P2** | 3 | **Thanh Kiểm tra và xuất khó tìm lỗi.** Cho chỉ báo lỗi mở danh sách và đưa focus tới Field tương ứng. Dùng nội dung riêng cho lỗi chặn nộp, lỗi chặn xuất bản cuối và cảnh báo AI. Giải thích điều kiện kiểm tra AI khi trạng thái còn đang lưu hoặc mẫu chưa có tiêu chí. [Thanh kiểm tra và xuất](../../apps/web/src/features/document-filling/DraftEditorPage.tsx#L650) |
| **UX-12** | **P2** | 3 | **Lọc việc đã giao theo tên, vị trí Thông báo và phân cấp Workspace.** Dùng ID người giao ổn định để lọc “Chỉ việc do tôi giao”. Thể hiện vị trí ở chuông khi mở Inbox. Chọn hành động chính của Workspace dựa trên vai trò, tab và tình trạng thành viên. Rút gọn các tiêu đề trùng chức năng ở Chi tiết Task. [Bộ lọc theo tên](../../apps/web/src/features/tasks/MyTasksPage.tsx#L463) · [Hành động trong Workspace](../../apps/web/src/features/workspaces/view/WorkspaceDetailView.tsx#L45) |
| **UX-13** | **P2** | 3 | **Bàn phím và độ cao phần đầu trên mobile.** Sửa xác nhận Submit để hỗ trợ `Esc`, chuyển focus khi mở, giới hạn focus trong hộp thoại và trả focus khi đóng. Test Mode đã bắt `Esc`, cần kiểm tra focus riêng. Kiểm lại viewport sau khi bỏ điều khiển lặp ở Task. [Xác nhận Submit](../../apps/web/src/features/submissions/SubmitAssignmentAction.tsx#L92) · [Test Mode](../../apps/web/src/features/template-authoring/TemplateImportPage.tsx#L516) |
| **UX-05** | **P2** | 3 | **Preview đổi vị trí khi rà soát Field.** Giữ preview DOCX ở một vị trí ổn định khi đổi giữa danh sách và cấu hình. Đưa “Còn N trường chờ duyệt” tới gần nút bị khóa, tận dụng trạng thái đã có ở header. CTA giao việc từ mẫu được triển khai trong `UX-07`. [Bố cục hai trạng thái](../../apps/web/src/features/template-authoring/TemplateImportPage.tsx#L344) · [Trạng thái duyệt Field](../../apps/web/src/features/template-authoring/TemplateImportPage.tsx#L1218) |
| **UX-06** | **P2** | 3 | **Khóa kỹ thuật thay cho nhãn nghiệp vụ.** Ưu tiên đổi nhãn `FormattingPreset` thành “Thể thức”, lựa chọn trống thành “Chọn thể thức” ở bước 1 tạo Mẫu biểu, và sửa nhãn Field của Bài nộp. Ánh xạ theo phiên bản Template của Submission, giới hạn ở các khóa có trong snapshot và có fallback cho dữ liệu cũ. Chuẩn hóa dần cách gọi “Mẫu biểu”, “Trường”, “Vị trí trên văn bản”, “Không gian làm việc” và “Bài nộp”. [Nhãn bước chọn nguồn](../../apps/web/src/features/template-authoring/TemplateImportPage.tsx#L1017) · [Dữ liệu bản chụp](../../apps/web/src/features/submissions/SubmissionDetailView.tsx#L114) |
| **UX-02** | **P2** | 4 | **Thiếu lối bắt đầu theo mục đích.** Thử ba lối “Soạn văn bản cá nhân”, “Tạo Mẫu biểu” và “Lập Không gian làm việc”. Xác định dữ liệu đã tải thành công và tập đối tượng liên quan, gồm Mẫu biểu, trước khi nhận diện trạng thái khởi đầu. Giữ redirect dev hiện tại trong Đợt 1 và dùng `/app/overview` trực tiếp khi demo tổng thể. Quyết định đổi mặc định dev, nếu cần, thuộc Đợt 4. [Điểm vào](../../apps/web/src/app/routes.tsx#L18) · [Tổng quan](../../apps/web/src/app/screens/OverviewScreen.tsx#L95) |
| **UX-14** | **P3** | 4 | **Màn hình prototype cũ làm nhiễu bản đồ route.** Rà từng import, bài kiểm thử và redirect trước khi đề xuất dọn. Giữ URL tương thích cho bookmark hiện có. [Route và redirect](../../apps/web/src/app/AppShell.tsx#L218) |

## 6. Đích điều hướng và thay đổi chuyển tiếp

Giữ năm đích điều hướng chính, các deep link và redirect tương thích hiện hành. Các lối mới nối trực tiếp giữa những bước nghiệp vụ. Bỏ điều khiển trùng khi một tab hoặc nút đã đảm nhiệm rõ cùng chức năng.

```mermaid
flowchart LR
  OV[Tổng quan] -->|Quá hạn hoặc Cần sửa| MT[Việc của tôi đã lọc]
  MT -->|Xem yêu cầu sửa| SUB[Bài nộp và phản hồi]
  MT -->|Tiếp tục điền| D[DocumentDraft]
  SUB -->|Tiếp tục sửa| D
  D -->|Rời khi còn sửa hoặc đang lưu| GUARD[Lưu hoặc xác nhận rời]
  GUARD -->|Lưu xong hoặc xác nhận bỏ thay đổi| RET[Đích quay lại ban đầu]
  D -->|Xem bài nộp sau Submit| SUB
  LIB[Thư viện tài liệu] -->|Nhập DOCX cá nhân hoặc Tiếp tục rà soát| R[Rà soát tài liệu cá nhân]
  R -->|Tạo bản nháp và Điền ngay| D
  LIB -->|Dùng mẫu rồi đặt tên| D
  PUB[Mẫu biểu đã xuất bản] -->|Giao việc từ mẫu này| WS[Chọn Workspace đủ quyền]
  WS -->|Chọn Workspace| NEW[Form giao việc]
  NEW -->|Tạo Mẫu biểu khi thiếu| PUB
  PUB -->|Quay lại giao việc từ nguồn| NEW
  TASK[Chi tiết công việc] -->|Tab Tích hợp kết quả| APPLY[Chọn nguồn và Apply]
  APPLY -->|Mở bản nháp đích| D
```

| Từ đâu | Hành động và điều kiện | Đích và ngữ cảnh |
| --- | --- | --- |
| Draft, link quay lại, sidebar hoặc Back | Nếu còn chỉnh sửa chưa lưu hoặc đang lưu, giữ người dùng ở editor cho đến khi xử lý xong hoặc họ chọn rời | Giữ đích, query và ngữ cảnh điều hướng ban đầu. Với lỗi hoặc `409`, hiện thao tác phục hồi tại editor |
| Tổng quan, khu vực ưu tiên | Hai liên kết “Quá hạn” và “Cần sửa” | `/app/tasks?overdue=1` và `/app/tasks?status=revision_needed`. Hiện bộ lọc hiện hành và cho xóa. URL có thể mở trực tiếp hoặc reload |
| Hàng Assignment cần sửa và header Draft | “Xem yêu cầu sửa” khi có quyền với Submission tương ứng | `/app/tasks/:taskId/submissions/:submissionId`. Từ Draft, quay lại đúng Draft. Từ danh sách, giữ bộ lọc hoặc ngữ cảnh gốc |
| Thư viện, phần tài liệu cá nhân | “Nhập DOCX cá nhân” mở chọn tệp. “Tiếp tục rà soát” chỉ xuất hiện với tài liệu đang chuẩn bị của chủ sở hữu | `/app/forms/:id` vào đúng lần nhập. “Tạo bản nháp & Điền ngay” mở `/app/drafts/:id`. Tải lỗi có lối thử lại tại chỗ |
| Thẻ Mẫu biểu đã xuất bản | “Dùng mẫu” mở bước đặt tên ngắn khi có quyền tạo Draft | Tạo thành công mở `/app/drafts/:id`. Tạo lỗi giữ tên đã nhập. Đóng panel hoặc hộp thoại đưa focus về thẻ |
| Form giao việc thiếu mẫu | “Tạo & xuất bản Mẫu biểu” chuyển sang tác vụ tạo mẫu, giữ Workspace và dữ liệu đã nhập khi phù hợp | `/app/forms/new` → chi tiết mẫu → quay lại `/app/workspaces/:id/tasks/new` với mẫu mới được chọn nếu hợp lệ |
| Chi tiết mẫu đã xuất bản | “Giao việc từ mẫu này” cho Mẫu biểu dùng lại | `/app/tasks/assign?templateId=:id` → form giao việc trong Workspace. Giữ mẫu đang chọn khi đổi Workspace nếu còn đủ điều kiện. Có đường về chi tiết mẫu |
| Trạng thái Submit thành công | “Xem bài nộp” và “Về công việc” | Lần lượt mở Submission vừa tạo và Task của Assignment. Giữ khả năng quay lại Draft |
| Tab Tích hợp kết quả | “Mở bản nháp đích” khi có đích và quyền | `/app/drafts/:targetId` dựa trên ID Draft API trả về, quay lại `/app/tasks/:id?tab=apply`. Xác minh trực tiếp cả Parent Assignee và Root Assigner |

## 7. Thứ tự triển khai và phụ thuộc

| Đợt | Thứ tự trong đợt | Điều kiện nghiệm thu trước khi chuyển tiếp |
| --- | --- | --- |
| **1. Ổn định nội dung và điều hướng** | Chuyển Data Router và kiểm tra tương thích route → chặn rời Draft (`UX-15`) → hợp nhất theo trường (`UX-16`) → sửa bộ lọc và trạng thái Tổng quan (`UX-03`, `UX-17`). Đưa `UX-01` vào cùng đợt. | Route, auth và deep link giữ đúng hành vi. Test hồi quy bao phủ rời Draft, xung đột theo Field và hàng chờ phân biệt lỗi với dữ liệu rỗng hoặc chưa tải đủ |
| **2. Nối các bước nghiệp vụ** | `UX-04` → `UX-07` → `UX-18` → `UX-08`. Các lối tới Draft sau Apply thực hiện sau khi đã có xử lý xung đột ở đợt 1. | Người nhận tìm được phản hồi. Người giao quay lại đúng Workspace sau khi tạo mẫu. Người dùng cá nhân mở lại đúng lần nhập. Submit và Apply dẫn tới đúng đối tượng theo quyền |
| **3. Giảm ma sát trong các màn hình đang dùng** | `UX-09` + `UX-10` → `UX-13` + `UX-11` → `UX-12` + `UX-05` + `UX-06`. Ưu tiên nhãn “Thể thức” ở bước 1 tạo Mẫu biểu và nhãn Field của Bài nộp trước khi chuẩn hóa rộng. | Luồng chính chạy ở desktop và mobile, hoạt động bằng bàn phím, giữ focus và đường quay về. Snapshot cũ vẫn hiển thị được, các phần không có quyền vẫn bị giới hạn |
| **4. Kiểm chứng đề xuất và dọn mã** | `UX-02` sau khi đã có trạng thái tải rõ và các lối khởi đầu nêu trên. `UX-14` sau khi xác nhận tham chiếu và tương thích route. Các phương án có tác động rộng được kiểm chứng riêng. | So sánh walkthrough cùng tác vụ và điểm vào trên fixture tương đương. Quyết định theo mức tìm thấy hành động, khả năng quay lại và phạm vi quyền, kèm test tương thích trước khi dọn mã |

### Chốt kỹ thuật trước khi triển khai

#### UX-15 · Điều hướng bằng Data Router

- Repo khóa React Router `7.18.6` và `App.tsx` đang bọc `AppRoutes` trong `<BrowserRouter>`. Thử với gói đã cài xác nhận `useBlocker` ném lỗi trong `BrowserRouter` và render được với `createMemoryRouter` cùng `RouterProvider`. Đợt 1 tạo `createBrowserRouter` một lần và gắn `RouterProvider`. Giữ một nguồn khai báo route cùng các provider, auth guard, redirect, query/hash, `location.state` và lazy route hiện tại. Kiểm thử tích hợp đi qua Data Router bằng `createMemoryRouter`. [App.tsx](../../apps/web/src/app/App.tsx#L1) · [Migrate to RouterProvider](https://reactrouter.com/6.30.1/upgrading/v6-data) · [createBrowserRouter](https://reactrouter.com/api/data-routers/createBrowserRouter)
- Đặt một `useBlocker` ở Draft editor để chặn đồng bộ khi điều hướng trong SPA rời hoặc đổi Draft có thay đổi chưa lưu, đang lưu hoặc còn xung đột. Bao phủ link header, sidebar, điều hướng lập trình và Back/Forward giữa các history entry do router quản lý. Thay đổi query hoặc `location.state` vẫn thuộc cùng editor thì tiếp tục được, gồm lần `replace` gắn `navSection`. `proceed()` tới đúng đích sau khi lưu xong và hết thay đổi chưa lưu, hoặc sau khi người dùng chủ động bỏ thay đổi. `reset()` cho phép ở lại và giữ nội dung. Giữ `beforeunload` cho tải lại trang, đóng tab và điều hướng ra ngoài SPA theo khả năng của trình duyệt. [Điều hướng nội bộ của Draft](../../apps/web/src/features/document-filling/DraftEditorPage.tsx#L189) · [Phạm vi useBlocker](https://reactrouter.com/api/hooks/useBlocker)

#### UX-16 · Hợp nhất ba chiều khi gặp 409

Dùng `baseValuesRef` lưu ảnh chụp giá trị server đã xác nhận cùng phiên bản tương ứng, và `valuesRef` giữ nội dung hiện tại. Cập nhật bản gốc từ lần tải đầu hoặc phản hồi lưu thành công. Khi request lưu đang chạy, cập nhật bản gốc theo phản hồi server và giữ các chỉnh sửa phát sinh sau thời điểm gửi. Khi tải lại sau `409`, lấy `server` mới và giữ `base` cũ cho tới khi đã đối chiếu với `local`. [Vòng đời load/save Draft](../../apps/web/src/features/document-filling/DraftEditorPage.tsx#L94)

| So sánh trên từng Field `editable` | Kết quả |
| --- | --- |
| `local === base` | Dùng `server`, bao gồm thay đổi từ Apply và trường cả hai phía giữ nguyên |
| `server === base` | Dùng `local` |
| `local === server` | Dùng giá trị hai phía cùng chọn, không cần xác nhận |
| Cả hai phía sửa khác `base` và khác nhau | Hiện giá trị cục bộ và giá trị mới trên server, yêu cầu người dùng chọn riêng từng trường |

Dựng payload từ phiên bản server mới và các giá trị đã hợp nhất. Chỉ gửi trường được quyền sửa và bảo toàn hành động xóa giá trị theo ngữ nghĩa hiện hành. Sau khi hợp nhất, dùng ảnh chụp server mới làm mốc cho lần lưu với `expected_version` tương ứng. Nếu lại nhận `409`, thực hiện lại đối chiếu với server mới hơn. Chặn lưu, Submit và điều hướng rời editor theo quy tắc ở trên khi còn lựa chọn xung đột chưa giải quyết. [Phạm vi và điều kiện lưu ở backend](../../apps/api/app/modules/drafts/service.py#L320)

#### UX-03 và UX-17 · Phạm vi số liệu Tổng quan

- `listMyAssignments({ limit: 50 })` trả `items` và `next_cursor`. Lưu thông tin phân trang từ lần tải thành công cùng với danh sách. Khi `next_cursor !== null`, ghi “Số liệu từ N việc đã tải, còn trang tiếp theo” cạnh cụm KPI. Số “Quá hạn” và “Cần sửa” chỉ phản ánh từng nhóm trong N mục đã tải. Nhãn `50+`, nếu có, dùng cho tổng Assignment khi đã nhận đủ 50 mục và vẫn còn trang. [Yêu cầu tải Tổng quan](../../apps/web/src/app/screens/OverviewScreen.tsx#L95) · [Kiểu Page](../../apps/web/src/shared/api/contracts.ts#L130)
- Tách ba trường hợp đều có thể cho số đếm `0`. Tải thành công đủ dữ liệu và không có việc cần xử lý → thông báo rỗng. Còn trang → cho biết phạm vi đang xem và dẫn đến danh sách đã lọc. Tải lỗi → hiện lỗi và liên kết thử lại, hoặc đánh dấu dữ liệu cũ nếu còn giữ kết quả lần trước. Khi có nhu cầu số tổng chính xác, dùng truy vấn đếm theo đúng điều kiện của các bộ lọc.

#### UX-06 và UX-02 · Nhãn ở bước tạo mẫu và điểm vào demo

- Đợt 3 đổi nhãn `FormattingPreset` ở bước 1 thành “Thể thức”, đổi lựa chọn trống thành “Chọn thể thức” và đồng bộ thông báo khi danh sách thể thức rỗng. Giữ thuật ngữ kỹ thuật `FormattingPreset` trong mã và hợp đồng dữ liệu. [TemplateImportPage.tsx](../../apps/web/src/features/template-authoring/TemplateImportPage.tsx#L1017) · [Thông báo danh sách rỗng](../../apps/web/src/features/template-authoring/TemplateImportPage.tsx#L274)
- Đợt 4 giữ `/` và URL ngoài `/app` không khớp route ở chế độ dev trỏ tới `/app/forms/new`. Điểm vào này được dùng để thử nhanh luồng tạo mẫu. Demo toàn ứng dụng mở `/app/overview`. Với Firebase, `/` đưa người dùng đã đăng nhập tới Tổng quan và người chưa đăng nhập tới trang đăng nhập. [DefaultEntryRedirect](../../apps/web/src/app/routes.tsx#L18)

### Kết quả đối chiếu Đợt 4

| Hạng mục | Quan sát và quyết định |
| --- | --- |
| **UX-02 · Bắt đầu từ Tổng quan** | Trên cùng fixture tài khoản trống ở 390 × 844, banner cũ có “Tạo biểu mẫu mới”, “Giao việc mới” và “Thư viện mẫu”. Banner mới cho chọn theo mục đích. “Soạn văn bản cá nhân” mở Thư viện và đặt focus vào “Thêm tài liệu”. Người dùng bấm thêm một lần để mở trình chọn DOCX. “Tạo Mẫu biểu” mở bộ chọn nguồn và có đường về Tổng quan. “Lập Không gian làm việc” đặt focus vào ô nhập tên trên form đang dùng. |
| **UX-02 · Dữ liệu khởi đầu** | Hiện các lối mới sau khi xác nhận Assignment, thông báo, Không gian làm việc, bản nháp cá nhân, mẫu dùng lại và lần nhập DOCX đang chuẩn bị đều trống. Các danh sách có phân trang phải hết trang. Khi có dữ liệu, Tổng quan dùng các thao tác hàng ngày. Lỗi tải có thông báo và nút thử lại. |
| **UX-14 · Màn hình và URL tương thích** | Soát import, bài kiểm thử và route trước khi bỏ 11 màn hình prototype cùng hai mô-đun chỉ được các màn hình đó dùng. Các bookmark của Thư viện, Mẫu biểu, Bản nháp, nhóm route cấu hình và xử lý công việc cũ, `team` và `workspace` vẫn tới màn hình hiện hành. Chuyển hướng giữ query và fragment. |
| **Các đề xuất có tác động rộng** | Giữ bước chọn Không gian làm việc vì quyền giao việc và số trang cần được xác định trước khi tự chọn. Tiếp tục rà Binding từng trường và xác nhận từng quyền chia sẻ để người giao thấy rõ dữ liệu sẽ được chia sẻ. Bố cục hiện tại đã qua kiểm tra chiều rộng 390 px và chu trình focus, nên giữ điều hướng mobile hiện có. |


### Điểm cần làm rõ khi triển khai

- **Hợp đồng dữ liệu.** `AssignmentEditorContext` hiện có các ID, `can_submit` và `field_access`. Đánh giá dùng lại dữ liệu Task/Submission được cấp quyền hay bổ sung phần ngữ cảnh tối thiểu. `SubmissionDetail` chưa có nhãn Field. Giải quyết theo phiên bản Template của snapshot và khả năng đọc dữ liệu lịch sử. Đối với DOCX cá nhân đang chuẩn bị, cần truy vấn được giới hạn theo chủ sở hữu. Đối với “Chỉ việc do tôi giao”, xác định trường ID ổn định của người giao trong payload danh sách. Thay đổi shared OpenAPI hoặc shared UI đi qua review của nhóm. [Hợp đồng hiện tại](../../apps/api/app/contracts/workspace_workflow.py#L104) · [Quy trình review](WEEK0_CONTRACT_FIRST_SETUP.md)
- **Bộ lọc và Workspace.** Kế hoạch chọn hai bộ lọc hiện có. Nếu sau này dùng một bộ lọc `urgent`, áp dụng điều kiện OR trước phân trang và dùng cùng định nghĩa khi đếm. Giữ bước chọn Workspace ở đợt chính. Chỉ thử tự chuyển sau khi xác nhận toàn bộ các trang dữ liệu cho thấy đúng một Workspace đủ quyền và xác minh Back về đúng nguồn.
- **Rà soát Field và phạm vi giao việc.** Đo kết quả của preview ổn định trước. Nghiên cứu duyệt nhanh trên tập Field có Binding rõ và cho người dùng xem lại những mục sẽ duyệt. Nghiên cứu thao tác cấp `readonly` hàng loạt riêng, xem trước phạm vi và giá trị chia sẻ để tuân theo chủ ý của người giao.
- **Hiển thị mobile và khởi đầu.** Kiểm lại độ cao sau khi bỏ các nút trùng và rút gọn tiêu đề. Nếu vẫn khó tìm nội dung chính, thử drawer có focus phù hợp. Căn cứ nhận diện trạng thái khởi đầu vào dữ liệu tải thành công. So sánh lối trực tiếp từ Tổng quan với việc làm rõ hai cách tạo tài liệu ở Thư viện.

## 8. Ma trận nghiệm thu

Các kết quả dưới đây là tiêu chí cho lần triển khai. Mốc audit dùng fixture frontend, cộng với truy vết mã nguồn. Chạy ca đối chứng sau khi sửa trên cùng thiết bị, dữ liệu và điểm vào.

| Ca | Phạm vi | Kịch bản và kết quả kỳ vọng | Mức bằng chứng hiện tại |
| --- | --- | --- | --- |
| **V-01** | UX-15 | Gõ rồi rời bằng header, sidebar, điều hướng lập trình, Back và Forward trong app. Thử trước debounce, trong lúc lưu, lỗi mạng và gõ thêm lúc đang lưu. Chọn ở lại thì giữ nội dung, chọn lưu thì đi đúng đích sau khi lưu xong. Cập nhật query hoặc `location.state` của cùng Draft không mở xác nhận. Kiểm tra reload và đóng tài liệu qua luồng `beforeunload` riêng | Chromium xác nhận mất nội dung trước debounce. Đã kiểm tra yêu cầu Data Router với React Router đang cài |
| **V-02** | UX-16, UX-08 | Editor lấy v2, người dùng sửa A, Apply sửa B ở v3. Sau `409`, lưu A và giữ B của v3. Thử hai phía sửa cùng trường giống và khác giá trị, xóa giá trị, chỉnh thêm khi request đang lưu, `409` lặp lại và Subtask có trường chỉ đọc | Chromium xác nhận payload cũ của B với API giả lập. Cần E2E thực với Apply và PostgreSQL |
| **V-03** | UX-03, UX-17 | Thử việc chỉ quá hạn, chỉ cần sửa, cả hai và ngoài hai nhóm. Kiểm tra URL bộ lọc, reload và xóa lọc. Dùng hơn 50 Assignment và đặt việc cần sửa ngoài trang đầu để kiểm tra ghi chú phạm vi. Thử đúng 50 mục với `next_cursor: null` và lỗi tải Assignment có hoặc không có dữ liệu cũ | Chromium tái hiện việc chỉ cần sửa bị bỏ sót và lỗi tải hiện như không có tồn đọng |
| **V-04** | UX-01 | Vào tạo mẫu chưa có bản ghi, bấm quay lại và thấy Thư viện. Lặp lại khi đi từ form giao việc và với mẫu có cấu hình cần lưu | Chromium xác nhận nút cũ không phản hồi, sidebar vẫn về được |
| **V-05** | UX-04, UX-06 | Nhận phản hồi yêu cầu sửa → mở đúng Submission → sửa đúng Draft → nộp lại. Nhãn của các trường thuộc phiên bản mẫu của Submission. Submission cũ và người ngoài phạm vi giữ đúng quyền. Hộp thoại Subtask hiển thị phạm vi `editable` | Dựa trên mã và hợp đồng hiện tại, cần kiểm tra role, snapshot cũ và đường quay lại |
| **V-06** | UX-07 | Workspace có thành viên nhưng 0 mẫu đã xuất bản → tạo và xuất bản mẫu → quay về cùng Workspace với mẫu hợp lệ được chọn. Thử mẫu bị lưu trữ, Workspace đổi quyền, và nhiều Workspace | Chromium xác nhận trạng thái thiếu mẫu và link quản lý Workspace đã có ở màn chọn |
| **V-07** | UX-18, UX-09 | Tải DOCX cá nhân → sửa cấu hình → lưu và rời → reload và mở lại từ khu vực cá nhân → tạo Draft. Người khác không mở được lần nhập. Mẫu một lần không xuất hiện trong bộ chọn giao việc. Thẻ mẫu dùng lại tạo Draft đúng mẫu và giữ tên khi API lỗi | Chromium xác nhận thiếu lối mở lại trong fixture. Cần E2E cho quyền và truy vấn |
| **V-08** | UX-08 | Sau Submit, mở đúng Submission mới và quay về Draft. Sau Apply, mở Draft đúng phiên bản mới và quay lại tab nguồn cho cả hai loại điều phối. Thử Draft đích đang mở ở tab khác, xung đột và xác nhận ghi đè | Lối chuyển tiếp đề xuất, cần xác minh qua các vai trò và hợp đồng thật |
| **V-09** | UX-05, UX-10–UX-13 | Ở 1360 × 900 và 390 × 844, rà Field mà preview giữ vị trí. Tab có focus dự đoán được, hộp thoại Submit đóng bằng `Esc` và trả focus. Kiểm tra chuyển tới Field lỗi, điều kiện AI, và lọc đúng khi hai người trùng tên | Chromium quan sát độ cao đầu trang, tab lặp, mũi tên và `Esc` của Submit. Các điểm khác suy từ mã |
| **V-10** | UX-02, UX-06, UX-14, UX-15 | Thử trạng thái khởi đầu cho tài khoản mới, đã dùng và tải lỗi. Kiểm tra nhãn “Thể thức” ở bước 1. Sau khi chuyển Data Router, kiểm tra `/` trong dev và Firebase, demo tại `/app/overview`, auth guard, URL cũ, query/hash, wildcard và đích quay về. Lặp lại nhóm tương thích khi đổi mặc định dev hoặc dọn màn hình | Đợt 4 đối chứng trên cùng fixture ở 390 × 844. Chromium kiểm thử lối bắt đầu, retry và bookmark. Kiểm thử frontend mô phỏng phiên Firebase để kiểm tra đích đầu và đích quay lại. |
| **V-11** | Bất biến nghiệp vụ | Chạy UI–API–PostgreSQL trên DB thử nghiệm. Xác nhận Submit/Final Export theo trường được phép, Draft Export khi chưa đạt, AI chỉ cảnh báo, thiếu quyền bị từ chối, Submission bất biến, review bản cũ bị từ chối, Apply lưu nguồn và không thay đổi trạng thái Việc cha | 56 kiểm thử frontend và build là mốc baseline. Tích hợp backend, kết xuất và kiểm tra quyền end-to-end là phần nghiệm thu sau triển khai |

Sau mỗi đợt, chạy bộ phù hợp với thay đổi. Với frontend dùng `npm run typecheck`, `npm run lint`, `npm test` và `npm run build`. Khi thay đổi backend hoặc contract, chạy thêm `ruff check .`, `mypy .`, `pytest` và các kịch bản UI/API liên quan. Xác minh mobile, bàn phím, trạng thái chậm/lỗi, deep link và quay lại trước khi đánh dấu hoàn thành. [Quy trình browser E2E](../../apps/web/e2e/README.md) · [Theo dõi triển khai](IMPLEMENTATION_STATUS.md)
