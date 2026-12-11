import type { EntityId, RenderFormat, ReviewDecision } from "../../shared/api/contracts";
import { apiDownload, ApiError } from "../../shared/api/http";
import {
  downloadSubmissionExport,
  postSubmissionReview,
  requestSubmissionPreview,
  type ReviewCreateResponse,
} from "./api";

let activePreviewObjectUrl: string | null = null;

function revokeObjectUrlSafely(url: string | null): void {
  if (!url) return;
  if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

export interface OpenedSubmissionPreview {
  snapshotId: EntityId;
  objectUrl: string;
  release: () => void;
}

/**
 * UC-A09 A4: Request a Submission PDF preview and download its bytes with `Authorization`
 * into a Blob URL (raw `<iframe>` src omits auth headers). Automatically revokes any
 * previously active preview Blob URL to prevent leaks.
 */
export async function openSubmissionPreview(
  submissionId: EntityId,
): Promise<OpenedSubmissionPreview> {
  const preview = await requestSubmissionPreview(submissionId);
  const downloaded = await apiDownload(preview.content_url);

  if (activePreviewObjectUrl) {
    revokeObjectUrlSafely(activePreviewObjectUrl);
    activePreviewObjectUrl = null;
  }

  const objectUrl = URL.createObjectURL(downloaded.blob);
  activePreviewObjectUrl = objectUrl;
  let released = false;

  return {
    snapshotId: preview.id,
    objectUrl,
    release: () => {
      if (released) return;
      released = true;
      revokeObjectUrlSafely(objectUrl);
      if (activePreviewObjectUrl === objectUrl) {
        activePreviewObjectUrl = null;
      }
    },
  };
}

export interface ExportSubmissionInput {
  submissionId: EntityId;
  format: RenderFormat;
}

export type ExportSubmissionResult =
  | { ok: true; filename: string }
  | { ok: false; message: string; retryable: boolean; code?: string };

const FALLBACK_EXPORT_NETWORK_ERROR = "Không thể tải tệp xuất do lỗi mạng. Vui lòng thử lại.";

export async function exportSubmission(
  input: ExportSubmissionInput,
): Promise<ExportSubmissionResult> {
  try {
    const downloaded = await downloadSubmissionExport(input.submissionId, input.format);
    const filename =
      downloaded.filename ?? `submission-${input.submissionId}.${input.format}`;

    if (
      typeof document !== "undefined" &&
      typeof URL !== "undefined" &&
      typeof URL.createObjectURL === "function"
    ) {
      const blobUrl = URL.createObjectURL(downloaded.blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = blobUrl;
        anchor.download = filename;
        anchor.click();
      } finally {
        revokeObjectUrlSafely(blobUrl);
      }
    }
    return { ok: true, filename };
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        ok: false,
        message: error.message,
        retryable: error.status >= 500,
        code: error.code,
      };
    }
    return {
      ok: false,
      message: FALLBACK_EXPORT_NETWORK_ERROR,
      retryable: true,
    };
  }
}

export interface SubmitReviewInput {
  submissionId: EntityId;
  decision: ReviewDecision;
  feedback?: string;
}

export type SubmitReviewResult =
  | { ok: true; response: ReviewCreateResponse }
  | {
      ok: false;
      message: string;
      feedback: string;
      reload: boolean;
      retryable: boolean;
      code?: string;
    };

const FALLBACK_REVIEW_NETWORK_ERROR = "Không thể gửi kết quả duyệt. Vui lòng thử lại.";

export async function submitReview(input: SubmitReviewInput): Promise<SubmitReviewResult> {
  const draftedFeedback = input.feedback ?? "";
  try {
    const response = await postSubmissionReview(input.submissionId, {
      decision: input.decision,
      feedback: draftedFeedback,
    });
    return { ok: true, response };
  } catch (error) {
    if (error instanceof ApiError) {
      const conflictReload =
        error.status === 409 ||
        error.code === "SUBMISSION_NOT_LATEST" ||
        error.code === "REVIEW_ALREADY_EXISTS";
      return {
        ok: false,
        message: error.message,
        feedback: draftedFeedback,
        reload: conflictReload,
        retryable: error.status >= 500,
        code: error.code,
      };
    }
    return {
      ok: false,
      message: FALLBACK_REVIEW_NETWORK_ERROR,
      feedback: draftedFeedback,
      reload: false,
      retryable: true,
    };
  }
}
