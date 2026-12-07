import { ApiError } from "../../shared/api/http";

export class PopupCancelledError extends Error {
  constructor() {
    super("Yêu cầu mở cửa sổ đăng nhập trước đó đã bị hủy.");
    this.name = "PopupCancelledError";
  }
}

const FIREBASE_ERROR_MESSAGES: Record<string, string> = {
  "auth/invalid-credential": "Email hoặc mật khẩu không đúng.",
  "auth/wrong-password": "Email hoặc mật khẩu không đúng.",
  "auth/user-not-found": "Không tìm thấy tài khoản với email này.",
  "auth/invalid-email": "Địa chỉ email không hợp lệ.",
  "auth/email-already-in-use": "Email này đã được đăng ký.",
  "auth/weak-password": "Mật khẩu quá yếu (cần tối thiểu 6 ký tự).",
  "auth/user-disabled": "Tài khoản này đã bị vô hiệu hóa.",
  "auth/too-many-requests": "Thử lại quá nhiều lần. Vui lòng đợi ít phút.",
  "auth/network-request-failed": "Không thể kết nối mạng tới máy chủ xác thực.",
  "auth/popup-closed-by-user": "Bạn đã đóng cửa sổ đăng nhập Google trước khi hoàn tất.",
  "auth/cancelled-popup-request": "Yêu cầu mở cửa sổ đăng nhập trước đó đã bị hủy.",
  "auth/popup-blocked":
    "Trình duyệt đã chặn cửa sổ bật lên (popup). Vui lòng cho phép popup cho trang này.",
  "auth/account-exists-with-different-credential":
    "Email này đã được đăng ký bằng phương thức đăng nhập khác.",
};

export function mapAuthError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "AUTH_EMAIL_CONFLICT" || error.status === 409) {
      return "Email này đã gắn với một tài khoản khác trong hệ thống.";
    }
    if (error.status === 403) {
      return "Tài khoản của bạn hiện không hoạt động hoặc đã bị khóa.";
    }
    if (error.status === 503) {
      return "Máy chủ chưa cấu hình xác thực Firebase sẵn sàng.";
    }
    return error.message || "Không thể đồng bộ tài khoản với máy chủ.";
  }

  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && FIREBASE_ERROR_MESSAGES[code]) {
      return FIREBASE_ERROR_MESSAGES[code];
    }
  }

  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }

  return "Đăng nhập không thành công. Vui lòng thử lại.";
}
