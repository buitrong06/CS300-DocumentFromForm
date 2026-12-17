const ERROR_BY_CODE: Record<string, string> = {
  WORKSPACE_NOT_FOUND: "Không tìm thấy không gian làm việc.",
  WORKSPACE_ADMIN_REQUIRED: "Chỉ quản trị viên mới có quyền quản lý thành viên.",
  WORKSPACE_CANNOT_ASSIGN: "Bạn không có quyền giao việc trong không gian làm việc này.",
  INVALID_WORKSPACE_NAME: "Vui lòng nhập tên không gian làm việc (1–255 ký tự).",
  MEMBER_NOT_ELIGIBLE: "Vui lòng nhập email của một tài khoản đang hoạt động.",
  MEMBER_ALREADY_EXISTS: "Người dùng này đã là thành viên của không gian làm việc.",
  WORKSPACE_MEMBER_NOT_FOUND: "Không tìm thấy thành viên trong không gian làm việc.",
  LAST_WORKSPACE_ADMIN: "Không thể gỡ quản trị viên cuối cùng của không gian làm việc.",
  INVALID_CURSOR: "Con trỏ phân trang không hợp lệ.",
  TASK_NOT_FOUND: "Không tìm thấy công việc.",
  ASSIGNMENT_NOT_FOUND: "Không tìm thấy phân công.",
  ASSIGNMENT_CANCELLED: "Phân công này đã bị hủy.",
  ASSIGNMENT_ALREADY_APPROVED: "Phân công này đã được duyệt trước đó.",
  DRAFT_VERSION_CONFLICT: "Bản nháp đã thay đổi ở nơi khác. Vui lòng tải lại trước khi tiếp tục.",
  SUBMISSION_BLOCKED: "Chưa thể nộp bài do còn lỗi kiểm tra dữ liệu.",
  SUBMISSION_NOT_FOUND: "Không tìm thấy bài nộp.",
  SUBMISSION_NOT_LATEST: "Đã có bài nộp mới hơn. Vui lòng tải lại để duyệt bản mới nhất.",
  REVIEW_ALREADY_EXISTS: "Bài nộp này đã được duyệt trước đó.",
  FEEDBACK_REQUIRED: "Vui lòng nhập nhận xét khi yêu cầu chỉnh sửa.",
  FORBIDDEN: "Bạn không có quyền thực hiện thao tác này.",
  APPLY_TARGET_NOT_FOUND: "Không tìm thấy bản nháp đích.",
  INVALID_APPLY_SOURCE: "Có bài nộp nguồn không hợp lệ hoặc ngoài phạm vi áp dụng.",
  INVALID_APPLY_VALUE: "Vui lòng nhập nội dung hợp lệ.",
  FIELD_OUT_OF_SCOPE: "Trường dữ liệu này nằm ngoài phạm vi cho phép.",
  DISCUSSION_NOT_FOUND: "Không tìm thấy kênh thảo luận.",
  DISCUSSION_READ_ONLY: "Kênh thảo luận này chỉ ở chế độ xem.",
  INVALID_COMMENT: "Vui lòng nhập nội dung bình luận hợp lệ.",
  INVALID_MENTION: "Thẻ nhắc đến không hợp lệ.",
  RENDER_SNAPSHOT_NOT_FOUND: "Không tìm thấy tệp kết xuất.",
  RENDER_FAILED: "Không thể kết xuất tài liệu.",
  AUTH_EMAIL_CONFLICT: "Email này đã gắn với một tài khoản khác.",
};

const ERROR_BY_TEXT: Record<string, string> = {
  "Draft not found": "Không tìm thấy bản nháp.",
  "Published Template not found": "Không tìm thấy mẫu biểu đã xuất bản.",
  "This Draft changed elsewhere. Reload before saving.":
    "Bản nháp đã thay đổi ở nơi khác. Vui lòng tải lại trước khi lưu.",
  "This Draft changed elsewhere. Reload before renaming.":
    "Bản nháp đã thay đổi ở nơi khác. Vui lòng tải lại trước khi đổi tên.",
  "This Draft changed elsewhere. Reload before rendering.":
    "Bản nháp đã thay đổi ở nơi khác. Vui lòng tải lại trước khi kết xuất.",
  "This Draft changed during rendering. Reload before rendering.":
    "Bản nháp đã thay đổi trong lúc kết xuất. Vui lòng tải lại và thử lại.",
  "This Draft changed before rendering. Reload before rendering.":
    "Bản nháp đã thay đổi trước khi kết xuất. Vui lòng tải lại.",
  "Rendered artifact not found": "Không tìm thấy tệp kết xuất.",
  "Rendered artifact not found.": "Không tìm thấy tệp kết xuất.",
  "Rendered artifact is no longer available": "Tệp kết xuất không còn khả dụng.",
  "The PDF renderer is busy. Please try again.": "Trình kết xuất PDF đang bận. Vui lòng thử lại.",
  "The PDF render service is unavailable. Please try again.":
    "Dịch vụ kết xuất PDF tạm thời không khả dụng. Vui lòng thử lại.",
  "The PDF render service did not produce a valid PDF artifact":
    "Dịch vụ kết xuất PDF không tạo được tệp PDF hợp lệ.",
  "LibreOffice did not produce a valid PDF artifact":
    "Trình kết xuất không tạo được tệp PDF hợp lệ.",
  "Final export is blocked by deterministic validation failures":
    "Chưa thể xuất bản cuối do còn lỗi kiểm tra dữ liệu bắt buộc.",
  "This Template has no renderable DOCX source artifact":
    "Mẫu biểu này chưa có tệp DOCX nguồn để kết xuất.",
  "This Template has no reviewed field bindings":
    "Mẫu biểu này chưa có cấu hình trường đã duyệt.",
  "The original template DOCX is unavailable": "Không tìm thấy tệp DOCX gốc của mẫu biểu.",
  "Upload a .docx file": "Vui lòng tải lên tệp .docx.",
  "The DOCX file must be 25 MB or smaller": "Tệp DOCX phải nhỏ hơn hoặc bằng 25 MB.",
  "Template not found": "Không tìm thấy mẫu biểu.",
  "Template has no field review": "Mẫu biểu chưa có cấu hình trường.",
  "Template source document not found": "Không tìm thấy tệp DOCX nguồn của mẫu biểu.",
  "This Template changed elsewhere. Reload before saving.":
    "Mẫu biểu đã thay đổi ở nơi khác. Vui lòng tải lại trước khi lưu.",
  "Form generation not found": "Không tìm thấy phiên trích xuất biểu mẫu.",
  "Form generation or source document not found":
    "Không tìm thấy biểu mẫu hoặc tệp tài liệu nguồn.",
  "This form changed elsewhere. Reload before saving.":
    "Biểu mẫu đã thay đổi ở nơi khác. Vui lòng tải lại trước khi lưu.",
  "Published Templates cannot be reconfigured in place":
    "Mẫu biểu đã xuất bản không thể sửa trực tiếp.",
  "Review every detected field before publishing the Template":
    "Vui lòng duyệt hết các trường phát hiện trước khi xuất bản.",
  "A published Template requires at least one accepted Field":
    "Mẫu biểu xuất bản cần ít nhất một trường đã duyệt.",
  "The selected FormattingPreset is unavailable": "Bộ định dạng đã chọn hiện không khả dụng.",
  "The selected FormattingPreset does not support the requested document type":
    "Bộ định dạng đã chọn không hỗ trợ loại văn bản này.",
  "One-off personal documents cannot be published to the template library":
    "Tài liệu cá nhân dùng một lần không thể xuất bản lên thư viện mẫu.",
  "Personal document title must not be empty": "Tên tài liệu cá nhân không được để trống.",
  "A Draft has already been created for this one-off personal document":
    "Tài liệu này đã có bản nháp rồi.",
  "Missing bearer authentication token": "Thiếu thông tin xác thực phiên đăng nhập.",
  "An active account is required": "Tài khoản cần đang hoạt động để thực hiện thao tác này.",
  "Invalid or expired Firebase authentication token":
    "Phiên đăng nhập đã hết hạn hoặc không hợp lệ.",
  "Firebase authentication failed": "Xác thực Firebase thất bại.",
  "Not found": "Không tìm thấy tài nguyên yêu cầu.",
};

function isAsciiText(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) > 0x7f) return false;
  }
  return true;
}

export function localizeApiErrorMessage(raw: string, code?: string): string {
  const exact = ERROR_BY_TEXT[raw];
  if (exact) return exact;
  if (raw.startsWith("Unknown Field keys: ")) {
    return `Trường dữ liệu không hợp lệ: ${raw.slice("Unknown Field keys: ".length)}`;
  }
  if (raw.startsWith("Required fields are missing: ")) {
    return `Còn thiếu trường bắt buộc: ${raw.slice("Required fields are missing: ".length)}`;
  }
  if (raw.startsWith("The PDF render service failed with status ")) {
    return `Dịch vụ kết xuất PDF gặp lỗi (mã ${raw.slice("The PDF render service failed with status ".length)}).`;
  }
  if (raw.startsWith("LibreOffice PDF rendering failed: ")) {
    return `Kết xuất PDF thất bại: ${raw.slice("LibreOffice PDF rendering failed: ".length)}`;
  }
  if (code && ERROR_BY_CODE[code] && isAsciiText(raw)) {
    return ERROR_BY_CODE[code];
  }
  return raw;
}
