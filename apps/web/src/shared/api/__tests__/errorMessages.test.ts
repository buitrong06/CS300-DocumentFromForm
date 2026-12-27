import { describe, expect, it } from "vitest";

import { localizeApiErrorMessage } from "../errorMessages";

describe("localizeApiErrorMessage", () => {
  it("translates a known sentence exactly", () => {
    expect(localizeApiErrorMessage("Draft not found")).toBe("Không tìm thấy bản nháp.");
  });

  it.each([
    ["Unknown Field keys: a, b", "Trường dữ liệu không hợp lệ: a, b"],
    ["Required fields are missing: Kinh phí", "Còn thiếu trường bắt buộc: Kinh phí"],
    ["The PDF render service failed with status 502", "Dịch vụ kết xuất PDF gặp lỗi (mã 502)."],
    ["LibreOffice PDF rendering failed: timeout", "Kết xuất PDF thất bại: timeout"],
  ])("keeps the detail that follows a known prefix: %s", (raw, expected) => {
    expect(localizeApiErrorMessage(raw)).toBe(expected);
  });

  it("uses the error code when the sentence itself is unknown English", () => {
    expect(localizeApiErrorMessage("Submission is stale.", "SUBMISSION_NOT_LATEST")).toBe(
      "Đã có bài nộp mới hơn. Vui lòng tải lại để duyệt bản mới nhất.",
    );
  });

  it("never replaces a specific Vietnamese message with the generic one for its code", () => {
    const specific = "Thời hạn duyệt đã kết thúc.";
    expect(localizeApiErrorMessage(specific, "FORBIDDEN")).toBe(specific);
  });

  it("leaves an unknown message without a known code as it is", () => {
    expect(localizeApiErrorMessage("Something new")).toBe("Something new");
    expect(localizeApiErrorMessage("Something new", "BRAND_NEW_CODE")).toBe("Something new");
  });
});
