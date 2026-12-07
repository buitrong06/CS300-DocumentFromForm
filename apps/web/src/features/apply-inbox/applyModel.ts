import type { ApplyMode, ApplyRequest } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import type { ApplyFieldOption, ApplyTargetDraft } from "./types";
import { combinedDraftText, displayValue } from "./valueText";

/** Overwriting a non-empty value needs an explicit confirmation (UC-B06). */
export function needsOverwriteConfirmation(field: ApplyFieldOption): boolean {
  return displayValue(field.current_value).trim() !== "";
}

export function defaultMode(field: ApplyFieldOption): ApplyMode {
  return field.contributions.length === 1 ? "direct" : "combine";
}

export function defaultSelection(field: ApplyFieldOption, mode: ApplyMode): number[] {
  const ids = field.contributions.map((item) => item.submission_id);
  return mode === "direct" ? ids.slice(0, 1) : ids;
}

/** The raw string the server will store: the copied source value for `direct`, else the text. */
export function incomingValue(
  field: ApplyFieldOption,
  mode: ApplyMode,
  selectedIds: number[],
  text: string,
): string {
  if (mode !== "direct") return text;
  const source = field.contributions.find((item) => item.submission_id === selectedIds[0]);
  if (!source) return "";
  return typeof source.value === "string" ? source.value : JSON.stringify(source.value);
}

export function canApply(
  field: ApplyFieldOption,
  mode: ApplyMode,
  selectedIds: number[],
  text: string,
  confirmed: boolean,
): boolean {
  if (mode === "direct" ? selectedIds.length !== 1 : selectedIds.length < 1) return false;
  if (mode !== "direct" && text.trim() === "") return false;
  return !needsOverwriteConfirmation(field) || confirmed;
}

export function buildApplyRequest(input: {
  field: ApplyFieldOption;
  target: ApplyTargetDraft;
  mode: ApplyMode;
  selectedIds: number[];
  text: string;
}): ApplyRequest {
  return {
    parent_draft_id: input.target.id,
    // The version the user was looking at: a stale view is rejected with 409 (DEC-010).
    expected_parent_draft_version: input.target.version,
    target_template_field_id: input.field.template_field_id,
    value_after: incomingValue(input.field, input.mode, input.selectedIds, input.text),
    apply_mode: input.mode,
    source_submission_ids: input.selectedIds,
  };
}

export function initialText(field: ApplyFieldOption, mode: ApplyMode, selectedIds: number[]): string {
  return mode === "direct" ? "" : combinedDraftText(field.contributions, selectedIds);
}

export type ApplyFailure = "conflict" | "other";

export function describeApplyError(error: unknown): { kind: ApplyFailure; message: string } {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "DRAFT_VERSION_CONFLICT":
        return {
          kind: "conflict",
          message:
            "Bản nháp đích vừa được cập nhật ở nơi khác. Đã tải lại giá trị hiện tại — hãy xem lại và xác nhận một lần nữa.",
        };
      case "INVALID_APPLY_SOURCE":
        return {
          kind: "other",
          message:
            "Có nguồn không hợp lệ (chưa được duyệt, ngoài phạm vi hoặc không có trường này). Nội dung bạn nhập vẫn được giữ — hãy chọn lại nguồn.",
        };
      case "INVALID_APPLY_VALUE":
        return { kind: "other", message: `Giá trị chưa hợp lệ: ${error.message}` };
      case "FIELD_OUT_OF_SCOPE":
        return { kind: "other", message: "Bạn không được chỉnh sửa trường này trong bản nháp đích." };
      case "ASSIGNMENT_CANCELLED":
        return { kind: "other", message: "Phần việc này đã bị hủy nên không thể tích hợp kết quả." };
      case "APPLY_TARGET_NOT_FOUND":
        return { kind: "other", message: "Không tìm thấy bản nháp đích hoặc bạn không còn quyền truy cập." };
      default:
        return { kind: "other", message: error.message };
    }
  }
  return {
    kind: "other",
    message: error instanceof Error ? error.message : "Không thể áp dụng. Vui lòng thử lại.",
  };
}
