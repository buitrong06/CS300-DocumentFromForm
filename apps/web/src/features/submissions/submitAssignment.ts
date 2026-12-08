import type { EntityId, ValidationResult } from "../../shared/api/contracts";
import { ApiError } from "../../shared/api/http";
import { createSubmission, type SubmissionCreateResponse } from "./api";

export interface ConfirmSubmitInput {
  assignmentId: EntityId;
  /** Version known to the caller; replaced by the value returned from `onBeforeSubmit`. */
  draftVersion: number;
  /** Flushes pending autosave and resolves with the latest persisted Draft version. */
  onBeforeSubmit?: () => Promise<number>;
  onSubmitted?: (response: SubmissionCreateResponse) => void;
}

export type ConfirmSubmitResult =
  | { ok: true; response: SubmissionCreateResponse }
  | {
      ok: false;
      message: string;
      /** True when pressing Submit again can succeed without reloading (network/5xx). */
      retryable: boolean;
      /** True when the editor must reload the Draft first (`DRAFT_VERSION_CONFLICT`). */
      needsReload: boolean;
      code?: string;
      validation?: ValidationResult;
    };

const FALLBACK_NETWORK_MESSAGE = "Không thể kết nối máy chủ. Vui lòng thử nộp lại.";
const FALLBACK_FLUSH_MESSAGE = "Không thể lưu bản nháp trước khi nộp. Vui lòng thử lại.";

export async function confirmSubmit(input: ConfirmSubmitInput): Promise<ConfirmSubmitResult> {
  let version = input.draftVersion;
  if (input.onBeforeSubmit) {
    try {
      version = await input.onBeforeSubmit();
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error && error.message ? error.message : FALLBACK_FLUSH_MESSAGE,
        retryable: true,
        needsReload: false,
      };
    }
  }

  try {
    const response = await createSubmission({
      assignment_id: input.assignmentId,
      expected_draft_version: version,
    });
    input.onSubmitted?.(response);
    return { ok: true, response };
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        ok: false,
        message: error.message,
        retryable: error.status >= 500,
        needsReload: error.code === "DRAFT_VERSION_CONFLICT",
        code: error.code,
        validation: error.validation,
      };
    }
    return { ok: false, message: FALLBACK_NETWORK_MESSAGE, retryable: true, needsReload: false };
  }
}
