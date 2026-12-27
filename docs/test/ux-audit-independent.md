# Audit UX độc lập của DocFill

**Mốc kiểm tra** · `main` tại `6ab0eda` · 26/12/2026. Phạm vi gồm luồng tài liệu cá nhân, tạo Mẫu biểu và công việc theo Workspace. Audit dùng quy trình Domain-aware UX Refinement từ ZIP người dùng gửi. Các nhận định dưới đây được ghi nhận độc lập trước khi đọc báo cáo đối chiếu.

## Kết luận

1. **P0 · Bảo vệ nội dung đang điền khi rời Bản nháp.** Điều hướng nội bộ có thể hủy lượt lưu tự động đã lên lịch. Người dùng có thể quay lại, mở cùng Bản nháp và mất phần vừa gõ. [E5](#e5)
2. **P1 · Sửa đường vào hàng việc ưu tiên và trạng thái tải lỗi trên Tổng quan.** Ô “Quá hạn / Cần sửa” đếm cả việc cần sửa nhưng chỉ mở danh sách quá hạn. Nếu riêng dữ liệu Assignment lỗi, Tổng quan vẫn có thể báo hết việc tồn đọng. [E1](#e1) [E2](#e2)
3. **P1 · Cho phép tìm lại tài liệu cá nhân đang rà soát.** Tệp mới nhập chưa có `DocumentDraft`, còn `DocumentTemplate` nội bộ dùng một lần bị loại khỏi danh sách Mẫu biểu. Người dùng rời màn hình rà soát thiếu một lối tiếp tục trong thư viện. [E3](#e3) [E4](#e4)
4. **P2 · Làm rõ bước kế tiếp trên Thư viện và Chi tiết công việc.** Thư viện gom các đối tượng đúng chỗ nhưng hành động trực tiếp từ Mẫu biểu đã xuất bản còn khó đoán. Chi tiết công việc trình bày một số đích hai lần và có thao tác tab bàn phím chưa hoàn chỉnh. [E3](#e3) [E6](#e6)

## Mô hình sản phẩm

DocFill giúp người điền hoàn thành một văn bản đúng thể thức hoặc nộp phần việc được giao. `FormattingPreset` mô tả quy cách, `DocumentTemplate` xác định các `Field` và `Binding`, còn `DocumentDraft` giữ nội dung đang điền. `RenderSnapshot` là đầu ra kết xuất theo một phiên bản cụ thể. Với Task hoặc Subtask, mỗi người nhận có một Assignment và Draft riêng. Mỗi Submit tạo một Submission bất biến. Người có quyền duyệt chỉ quyết định trên Submission mới nhất còn đủ điều kiện. Kết quả đã duyệt đi vào Draft đích thông qua thao tác `Apply` có chủ ý, kiểm tra phiên bản và ghi nguồn. [Baseline nghiệp vụ](../analysis-and-design/COMMUNICATION_DOMAIN.md) · [Mô hình dữ liệu](../analysis-and-design/database-overview.md) · [Preset và Template](../analysis-and-design/PRESET_DOMAIN.md)

| Ưu tiên theo giá trị | Người dùng và việc cần làm | Dấu hiệu hoàn thành |
| --- | --- | --- |
| 1 | Người nhận Assignment tìm việc cần làm hoặc cần sửa, điền đúng các trường được giao, rồi nộp | Có thông báo lưu và có Submission mang phiên bản vừa nộp |
| 1 | Người dùng cá nhân bắt đầu từ Mẫu biểu có sẵn hoặc DOCX của mình, điền lại qua nhiều phiên | Tìm lại đúng Draft và xuất đúng loại kết quả |
| 2 | Người soạn cấu hình Mẫu biểu dùng lại từ DOCX hoặc FormattingPreset | Kiểm tra Field và Binding rồi xuất bản; có thể chọn Mẫu biểu khi giao việc |
| 2 | Người giao việc hoặc điều phối tìm Submission đúng người nhận, duyệt hoặc yêu cầu sửa, rồi Apply khi cần | Quyết định nằm trên đúng Submission, phiên bản Draft đích mới và có nguồn Apply |
| 3 | Người quản trị chuẩn bị Workspace, thành viên và quyền giao việc; người chuẩn bị mẫu quản lý FormattingPreset | Người đúng quyền tiếp tục được nghiệp vụ tương ứng |

Các mức trên dựa vào tầm quan trọng của đầu ra trong [Vision](../requirements/vision.md) và [Use cases](../requirements/use-case-specification.md). Tần suất thực tế và mức độ quen thuật ngữ của người dùng chưa được đo. Vai trò thay đổi theo Workspace và quan hệ với Task. Một người có thể nhận việc ở nơi này và giao Subtask ở nơi khác.

## Bản đồ hiện tại

### Cấu trúc và thành phần

| Khu vực | Route hoặc trạng thái đang hoạt động | Thành phần chính và điều kiện |
| --- | --- | --- |
| Phiên đăng nhập | `/login`, `/signup`, `/forgot-password`; `/app/*` qua `RequireAuth` | Firebase chuyển về deep link sau đăng nhập; `/` về Tổng quan khi đã xác thực, hoặc `/app/forms/new` trong chế độ dev |
| Tổng quan | `/app/overview`, `/app` | Số đếm, hàng chờ, lối tắt mở Task/Draft, thông báo, Workspace; sidebar gom công việc và tài liệu |
| Công việc | `/app/tasks`, `?view=delegated`, `/app/tasks/assign`, `/app/tasks/:id` | Hai chế độ nhận/giao, bộ lọc, chọn Workspace có `can_assign`; chi tiết có các tab Tổng quan, Bài nộp, Việc con, Tích hợp kết quả, Thảo luận theo capabilities |
| Không gian làm việc | `/app/workspaces`, `/app/workspaces/:id`, `/app/workspaces/:id/tasks/new` | Danh sách, chi tiết, thành viên và công việc; `Giao việc mới` theo quyền Workspace; form chọn Mẫu biểu đã xuất bản |
| Bài nộp và phối hợp | `/app/tasks/:id/submissions/:sid`, `?tab=subtasks`, `?tab=apply`, `?tab=discussion` | Trang snapshot và review theo quyền; form giao trường trong Subtask; `ApplyFieldCard` đối chiếu giá trị, nguồn và xác nhận ghi đè |
| Thư viện tài liệu | `/app/forms`, `/app/forms/new`, `/app/forms/:id` | Tìm Mẫu biểu và Bản nháp cá nhân; thẻ có preview, sắp xếp và menu; editor dùng lại cho hai nguồn Mẫu biểu và bước rà soát DOCX cá nhân |
| Điền và kết xuất | `/app/drafts/:id` | Guided form, trạng thái lưu, PDF preview, kiểm tra, xuất và Submit theo loại Draft, quyền và điều kiện |
| Quy cách và tiện ích | `/app/presets`, `/app/presets/import`, `/app/presets/:id`, `/app/inbox`, `/app/profile` | Thư viện, nhập và chi tiết FormattingPreset; chuông mở Inbox qua header mặc định; hồ sơ qua avatar hoặc deep link |

`/library`, `/templates/:id`, `/drafts/:id` và các URL cũ dưới `/app/forms/*`, `/app/tasks/*`, `/app/team`, `/app/workspace` có redirect tương thích. Các tệp màn hình cũ trong cây nguồn cần đối chiếu `AppShell` trước khi tính vào số màn hình hiện hành. [E0](#e0)

### Các chuyển tiếp theo tác vụ

```mermaid
flowchart LR
  O[Tổng quan] -->|Tên công việc| T[Chi tiết Task]
  O -->|Điền biểu mẫu hoặc tên bản nháp cá nhân| D[DocumentDraft]
  O -->|Quá hạn / Cần sửa| M[Việc của tôi]
  M -->|Tên công việc| T
  M -->|Điền / Sửa trực tiếp| D
  O -->|Giao việc mới| W[Chọn Workspace]
  M -->|Giao việc mới| W
  W -->|Chọn và giao việc| G[Form giao việc]
  WS[Chi tiết Workspace] -->|Giao việc mới trong Workspace| G
  G -->|Giao việc thành công| T
  T -->|Mở bản nháp theo Assignment| D
  T -->|Tab Bài nộp rồi chọn bản| S[Submission]
  T -->|Tab Việc con hoặc Tích hợp kết quả| A[Subtask hoặc Apply]
  L[Thư viện tài liệu] -->|Thêm mẫu biểu| N[Chọn DOCX hoặc Preset]
  N -->|Tạo hoặc tải lên thành công| R[Rà soát và cấu hình]
  L -->|Thêm tài liệu rồi chọn DOCX| R
  L -->|Tên Mẫu biểu đã xuất bản| R
  R -->|Tạo Bản nháp hoặc Tạo bản nháp và Điền ngay| D
  L -->|Tên Bản nháp cá nhân| D
  I[Thông báo] -->|Mở đích trên thông báo| T
  I -->|Thông báo liên quan bản nộp| S
```

Các lối tắt từ Tổng quan mang `backTo`, `backLabel` và nhóm sidebar qua `location.state`. Chi tiết Task chọn tab bằng query và kiểm tra capabilities. Bản nháp có đích quay về mặc định theo loại sau khi tải thành công. Việc đi từ nguồn nào ảnh hưởng tới ngữ cảnh quay về, nhất là khi bộ lọc của danh sách chỉ nằm trong state của component. [E0](#e0) [E1](#e1) [E2](#e2) [E5](#e5) [E6](#e6)

## Walkthrough

| Tình huống | Đường đi hiện tại và tín hiệu | Chỗ vướng hoặc cần kiểm chứng |
| --- | --- | --- |
| Lần đầu dùng DOCX cá nhân · `UC-C01` | Thư viện → “Thêm tài liệu” → chọn tệp → `/app/forms/:id` → duyệt Field → “Tạo bản nháp & Điền ngay” → `/app/drafts/:id` | Chức năng điền ngay đã có. Stepper dùng “Xuất bản” cho cả luồng một lần. “Lưu và quay lại thư viện” không có điểm mở lại bản nhập đang rà soát ngay tại thư viện. UX-04. |
| Lần đầu dùng mẫu có sẵn · `UC-C02` | Thư viện → tên Mẫu biểu đã xuất bản → trang chi tiết → nhập tên → “Tạo Bản nháp” → điền, lưu, xuất | Đi qua màn hình vốn cũng được dùng để cấu hình. Thẻ thư viện giao tiếp được đây là Mẫu biểu nhưng chưa cho người điền một lối rẽ rõ theo mục đích. UX-05. |
| Quay lại sửa theo yêu cầu · `UC-B02`, `UC-B04` | Tổng quan → ô ưu tiên hoặc hàng chờ → Draft hay Chi tiết Task → Bài nộp để tìm góp ý → sửa → chờ lưu → nộp bản mới | Trạng thái cần sửa và quá hạn chỉ có phần giao nhau. Lối tắt điền ngay có thể bỏ qua phản hồi review. Thay đổi cục bộ trước lúc autosave thiếu bảo vệ khi quay lại. UX-01, UX-02, UX-07. |
| Điều phối theo Workspace · `UC-B01`, `UC-B03`, `UC-B05`, `UC-B06` | “Giao việc mới” → chọn Workspace nếu chưa có ngữ cảnh → giao một Mẫu biểu đã xuất bản → theo dõi người nhận → chọn Submission → review → tab tích hợp và chọn nguồn nếu đủ quyền | Chọn Workspace là bước có giá trị vì chi phối thành viên và quyền. Giữ thao tác review và Apply riêng, giữ bước xác nhận ghi đè. Tab pha trộn lối tắt và điều hướng chính. UX-06, UX-08. |

Hai loại lựa chọn được tính riêng trong phân tích. Chọn tệp hoặc đặt tên là quyết định nghiệp vụ. Đi qua một màn hình cấu hình chỉ để tìm nút tạo Draft là chi phí điều hướng có thể bỏ bớt. Walkthrough là đánh giá chuyên gia, chưa có quan sát người dùng thật.

## Phát hiện và tiêu chí nghiệm thu

| ID | Mức | Bằng chứng và tác động | Thay đổi đề xuất và tiêu chí nghiệm thu |
| --- | --- | --- | --- |
| UX-01 | **P0** | `DraftEditorPage` trì hoãn autosave 750 ms, hủy timer khi unmount và chỉ dùng `beforeunload` để cảnh báo rời tài liệu trình duyệt. Link quay lại và sidebar thay route trong SPA. Người điền có thể mất thay đổi vừa nhập. [E0](#e0) [E5](#e5) | Cổng rời editor chung cho link quay lại, sidebar và Back. Chờ lưu thành công hoặc cho người dùng chủ động ở lại/rời. Kiểm thử gõ rồi quay lại ngay, lưu đang chạy, offline và `409`; mở lại thấy đúng dữ liệu hoặc người dùng đã chọn bỏ thay đổi. |
| UX-02 | **P1** | Tổng quan đếm `overdue || revision_needed` nhưng chuyển tới `?overdue=1`. Danh sách lọc `overdue` cả trong request và phía UI. Một Assignment cần sửa, chưa quá hạn, nằm trong số đếm nhưng vắng ở đích. [E1](#e1) [E2](#e2) | Tách hai lối lọc “Quá hạn” và “Cần sửa”, hoặc dùng một filter OR thật sự. Ưu tiên tách vì query hiện hành đã hỗ trợ từng điều kiện. Fixture gồm chỉ quá hạn, chỉ cần sửa, cả hai và không thuộc nhóm nào. Mỗi nhãn, số đếm và đích phải khớp định nghĩa. |
| UX-03 | **P1** | `Promise.allSettled` bật lỗi toàn trang khi cả bốn nguồn lỗi. Khi Assignment lỗi riêng, danh sách ban đầu rỗng hoặc dữ liệu tải trước được giữ lại, dễ bị đọc như trạng thái cập nhật. [E1](#e1) | “Chưa tải được việc của bạn” và “Thử lại” tại hàng chờ, phân biệt với “Không có việc”. Tiếp tục hiển thị các khối tải thành công. Khi refresh gặp lỗi sau lần tải được, ghi rõ dữ liệu cũ. |
| UX-04 | **P1** | Nhập cá nhân chuyển sang `is_one_off`. CTA tạo Draft nằm cuối rà soát. API Thư viện bỏ qua Template một lần trước cả khi Draft tồn tại. Link lưu/quay lại tại màn hình rà soát khiến người dùng có thể mất lối tìm lại tiến độ. [E3](#e3) [E4](#e4) | Thêm trạng thái “Đang chuẩn bị tài liệu cá nhân” dưới cùng khu vực cá nhân và lối “Tiếp tục rà soát”. Đổi nhãn bước cuối thành “Điền tài liệu” cho `one_off`. Kiểm thử tải tệp → sửa Field → lưu/quay lại → mở lại sau reload bằng đúng chủ sở hữu → tạo Draft → mục đang chuẩn bị chuyển thành Draft. Phụ thuộc truy vấn có quyền cho tài liệu cá nhân đang chuẩn bị. |
| UX-05 | **P2** | Thẻ Mẫu biểu đã xuất bản dẫn tới màn hình chi tiết dùng chung với cấu hình. Hành động tạo Draft chỉ hiện ở màn hình đó. Lookup tên trên Thư viện gộp hai loại đối tượng. [E3](#e3) [E4](#e4) | Thêm “Dùng mẫu” trên thẻ đủ điều kiện, mở bước đặt tên ngắn, sau đó đích là Draft. Tên thẻ vẫn là lối xem chi tiết. Với mẫu đang cấu hình, hiển thị “Tiếp tục cấu hình”. Kiểm thử thao tác bàn phím, lỗi API, tên trùng nếu được phép và quyền theo chủ sở hữu thực tế. |
| UX-06 | **P2** | “Tích hợp kết quả” xuất hiện cả trong dải thao tác lẫn tab. Dải gắn số `1.` với “Điền nháp & Nộp” dù các hành động kế tiếp phụ thuộc vai trò và trạng thái. Ở 390 px, hai nhóm điều khiển xếp nhiều hàng trước tiêu đề Task. Nhấn `ArrowRight` giữ focus ở tab hiện tại. [E6](#e6) [E2](#e2) | Giữ một hàng tab và một nút theo trạng thái như “Tiếp tục điền” hoặc “Xem yêu cầu sửa”. Cài semantics tab và focus chuẩn hoặc dùng link nếu chỉ điều hướng. Tab ẩn theo quyền, URL tab hợp lệ hoạt động khi reload. Bàn phím đổi tab và focus dự đoán được ở 390 px và desktop. |
| UX-07 | **P2** | “Điền biểu mẫu” từ hàng chờ chuyển thẳng sang Draft. Draft có lối về Task nhưng chưa có liên kết tới phản hồi khi cần sửa. Ở Task, nhãn “Xem & Duyệt bài nộp” dựa trên `can_view_submissions`, quyền cũng được cấp cho Assignee xem bài nộp của mình. [E1](#e1) [E5](#e5) [E7](#e7) | Với `revision_needed`, hiện “Xem yêu cầu sửa” tới Submission phù hợp nếu có ID và quyền. Dùng “Bài nộp” cho tab có quyền xem, chỉ dùng “Duyệt” nơi thao tác review thực sự khả dụng. Xác minh quay lại đúng Draft/danh sách và giữ ngữ cảnh trên deep link. |
| UX-08 | **P1** | Sau `409`, “Tải phiên bản mới” cập nhật phiên bản dùng để lưu nhưng giữ nguyên toàn bộ giá trị cục bộ. Trên Chromium với hai Field giả lập, người dùng chỉ sửa A. Sau khi tải lại và bấm “Lưu thay đổi của tôi”, request gửi giá trị cũ của B cùng phiên bản mới. Backend cập nhật Field theo payload. [E5](#e5) [E8](#e8) | Theo dõi Field thực sự thay đổi, hợp nhất Field ngoài tập sửa, hiện so sánh để người dùng chọn khi cùng Field xung đột. Fixture v2 sửa A cục bộ, v3 Apply vào B, chấp nhận A và kiểm tra B vẫn mang giá trị v3. Thử thêm xung đột cùng Field và giới hạn `editable`. |

## Luồng đề xuất

```mermaid
flowchart LR
  O[Tổng quan] -->|Quá hạn hoặc Cần sửa| M[Danh sách đã lọc]
  M -->|Xem yêu cầu sửa theo quyền| S[Submission có phản hồi]
  M -->|Tiếp tục điền| D[DocumentDraft]
  S -->|Về bản nháp theo ngữ cảnh| D
  D -->|Rời editor khi còn chỉnh sửa| K[Lưu hoặc chọn ở lại]
  K -->|Lưu xong hoặc xác nhận rời| O2[Đích quay về]
  L[Thư viện] -->|Dùng mẫu đã xuất bản| N[Đặt tên Bản nháp]
  N -->|Tạo thành công| D
  L -->|Nhập DOCX hoặc Tiếp tục rà soát| R[Chuẩn bị tài liệu cá nhân]
  R -->|Tạo bản nháp và Điền ngay| D
  T[Chi tiết công việc] -->|Tab theo capabilities| A[Bài nộp, Việc con, Apply hoặc Thảo luận]
```

| Từ đâu | Thao tác và đích đề xuất | Phụ thuộc hoặc hồi phục |
| --- | --- | --- |
| Header Draft, sidebar, Browser Back | Rời editor qua kiểm tra trạng thái lưu. Giữ đích gốc, gồm query và `location.state` | Thấp đến vừa. Bao phủ điều hướng bằng chuột và bàn phím. `409` đưa vào luồng xử lý xung đột thay vì mở đích mới |
| Tổng quan, ô ưu tiên | “Quá hạn” → `/app/tasks?overdue=1` và “Cần sửa” → `/app/tasks?status=revision_needed` | Thấp. Dùng bộ lọc hiện có. Đưa trạng thái danh sách cần khôi phục vào URL khi phù hợp |
| Thư viện, khu vực cá nhân | “Nhập DOCX cá nhân” mở chọn tệp. “Tiếp tục rà soát” mở đúng `/app/forms/:id` đã lưu | Vừa, cần truy vấn và quyền sở hữu rõ ràng. Tải tệp hoặc truy vấn lỗi có chỗ thử lại; tránh trộn Template một lần vào danh sách Mẫu biểu dùng giao việc |
| Thẻ Mẫu biểu đã xuất bản | “Dùng mẫu” → đặt tên → `/app/drafts/:id`. Tên thẻ mở chi tiết như hiện tại | Vừa. Tận dụng API tạo Draft hiện có; giữ tên đã nhập khi lỗi và focus quay lại khi đóng |
| Hàng cần sửa và Chi tiết Task | “Xem yêu cầu sửa” dẫn đến Submission tương ứng khi API cho phép. Hàng tab đảm nhiệm các đích chi tiết | Vừa. Xác thực quyền, lịch sử và phiên bản mới nhất trên API. Khôi phục ngữ cảnh và focus từ bước khởi phát |

**Trình tự triển khai đề xuất.** Làm UX-01 và UX-08 trước vì cùng ảnh hưởng đến tính toàn vẹn nội dung. Gộp UX-02, UX-03 vì cùng ảnh hưởng cách người quay lại tìm việc. Tiếp theo làm UX-04 vì phụ thuộc khả năng liệt kê và quyền sở hữu ở API. Sau đó thử UX-05 đến UX-07 với dữ liệu nhiều Task, Mẫu biểu và Field ở desktop và mobile. Chọn một hàng tab theo ngữ cảnh và thay đổi CTA theo trạng thái trước khi cân nhắc thiết kế lại trang.

## Quan sát bố cục

- **Tổng quan, 1360 × 900.** Hàng chờ đưa tên việc, hạn, trạng thái và nút điền vào cùng một hàng. Màu nhấn và nhãn “Cần sửa” vẫn cung cấp tín hiệu rõ. Với fixture có một việc ưu tiên, người dùng có thể mở trực tiếp tại hàng chờ dù ô đếm dẫn sai bộ lọc. [E1](#e1)
- **Thư viện, 1360 × 900.** Khu vực cá nhân và Mẫu biểu có heading riêng. Với một Draft và một Mẫu biểu, tiêu đề của thẻ Mẫu biểu nằm dưới vùng nhìn đầu tiên do kích thước preview. Người đến để dùng mẫu phải cuộn dù số mục ít. Nên thử lối nhảy tới mục Mẫu biểu hoặc CTA gọn, rồi kiểm tra với thư viện đông tài liệu. Trạng thái preview không có tệp trên ảnh do dữ liệu giả lập. [E3](#e3)
- **Chi tiết Task, 390 × 844.** Chiều rộng tài liệu bằng chiều rộng viewport trong fixture. Điều hướng chung chiếm ba hàng. Sau tiêu đề trang, breadcrumb, dải thao tác và hàng tab, tiêu đề cụ thể của Task xuất hiện ở phần dưới của khung nhìn. Giảm lặp trong phần đầu trang sẽ đưa nội dung của Task lên sớm hơn. [E6](#e6)

## Kiểm chứng và giới hạn

- Đã chạy 56 kiểm thử thành công trong 7 bộ frontend liên quan đến Tổng quan, điều hướng, Thư viện, Chi tiết Task, Draft editor và tạo Mẫu biểu. Vite build thành công.
- Chromium chạy bundle của repo với API giả lập trên desktop 1360 × 900 và mobile 390 × 844. Đã tái hiện UX-01 đến UX-06 và UX-08 trong các trạng thái nêu trên. UX-07 dựa vào đường dẫn, điều kiện hiển thị trong mã và ảnh hàng chờ. UX-01 có đối chứng: khi chờ nhãn “Đã tự động lưu”, trình duyệt gửi request lưu. Ca UX-08 xác minh payload qua lỗi `409` giả lập, còn cơ chế backend lấy từ mã nguồn.
- Ma trận nghiệm thu sau triển khai gồm lần đầu nhập DOCX, tạo Draft từ Mẫu biểu, quay lại trong lúc lưu, lỗi mạng một phần, deep link kèm query, `409` khi lưu, Submit sau khi sửa, review bản đã cũ, Apply có ghi đè và điều hướng bàn phím. Chạy các nhóm Desktop 1360 px và Mobile 390 px, kèm screen reader ở các trạng thái động.
- Các bất biến cần kiểm chứng trong E2E DB thử nghiệm gồm Submit chỉ kiểm tra Field `editable` của Subtask, cảnh báo AI không chặn Submit/Final Export, Draft Export vẫn có khi lỗi quy tắc, Submission cũ không đổi, review bản cũ bị từ chối và Apply kiểm tra phiên bản cùng provenance. Dữ liệu giả lập frontend chỉ xác minh được hành vi giao diện. Quyền, kết xuất LibreOffice/Gotenberg và tính toàn vẹn DB cần E2E tích hợp riêng. [Use cases](../requirements/use-case-specification.md) · [Quyết định dự án](../management/DECISIONS.md)

## Sổ bằng chứng

| ID | Nguồn và điểm kiểm tra |
| --- | --- |
| <a id="e0"></a>E0 | Guard, shell, trang và alias trong [routes.tsx](../../apps/web/src/app/routes.tsx#L15), [AppShell.tsx](../../apps/web/src/app/AppShell.tsx#L220), [Sidebar.tsx](../../apps/web/src/app/Sidebar.tsx#L96), [navigation.ts](../../apps/web/src/app/navigation.ts#L39) và [AssignTaskScreen.tsx](../../apps/web/src/app/screens/AssignTaskScreen.tsx#L18). |
| <a id="e1"></a>E1 | Nguồn tải và nhánh đếm, liên kết ưu tiên, hàng chờ và mở Draft tại [OverviewScreen.tsx](../../apps/web/src/app/screens/OverviewScreen.tsx#L95). |
| <a id="e2"></a>E2 | Tab danh sách, điều kiện khởi tạo `overdue`, lọc và state quay về tại [MyTasksPage.tsx](../../apps/web/src/features/tasks/MyTasksPage.tsx#L57). |
| <a id="e3"></a>E3 | Upload một lần, tìm kiếm và thẻ mẫu tại [LibraryPage.tsx](../../apps/web/src/features/library/LibraryPage.tsx#L149) và [PersonalDocumentsBar.tsx](../../apps/web/src/features/library/PersonalDocumentsBar.tsx#L78). |
| <a id="e4"></a>E4 | Stepper, nút lưu và tạo Draft tại [TemplateImportPage.tsx](../../apps/web/src/features/template-authoring/TemplateImportPage.tsx#L1204). Loại `is_one_off` khỏi danh sách tại [lifecycle.py](../../apps/api/app/modules/templates/lifecycle.py#L115). |
| <a id="e5"></a>E5 | Đọc/lưu, hiệu ứng autosave và rời trình duyệt tại [DraftEditorPage.tsx](../../apps/web/src/features/document-filling/DraftEditorPage.tsx#L109). Nút quay lại và điều hướng theo Task tại [phần header](../../apps/web/src/features/document-filling/DraftEditorPage.tsx#L431). |
| <a id="e6"></a>E6 | Tab theo capabilities, dải thao tác và link Draft tại [TaskDetailPage.tsx](../../apps/web/src/features/tasks/TaskDetailPage.tsx#L87). |
| <a id="e7"></a>E7 | Quyền xem Submission tại [Task access](../../apps/api/app/modules/tasks/access.py#L75). Snapshot hiện hành/lịch sử và giao diện review tại [SubmissionDetailView.tsx](../../apps/web/src/features/submissions/SubmissionDetailView.tsx#L41). Lỗi review khôi phục góp ý tại [SubmissionDetailPage.tsx](../../apps/web/src/features/submissions/SubmissionDetailPage.tsx#L92). |
| <a id="e8"></a>E8 | Nạp lại đích và xác nhận overwrite khi Apply tại [ApplyFieldCard.tsx](../../apps/web/src/features/apply-inbox/ApplyFieldCard.tsx#L67); điều kiện lưu phiên bản và cập nhật Field ở [Draft service](../../apps/api/app/modules/drafts/service.py#L320). |
