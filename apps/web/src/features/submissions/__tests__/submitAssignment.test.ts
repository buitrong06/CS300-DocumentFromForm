import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../../shared/api/http";
import { createSubmission, type SubmissionCreateResponse } from "../api";
import { confirmSubmit } from "../submitAssignment";

vi.mock("../api", () => ({ createSubmission: vi.fn() }));

const input = { assignmentId: 4, draftVersion: 2 };

beforeEach(() => vi.resetAllMocks());

describe("confirmSubmit", () => {
  it.each([
    [new Error("Hãy xử lý xung đột trước."), "Hãy xử lý xung đột trước."],
    ["boom", "Không thể lưu bản nháp trước khi nộp. Vui lòng thử lại."],
  ])("does not submit when saving the Draft first fails (%#)", async (failure, message) => {
    const result = await confirmSubmit({
      ...input,
      onBeforeSubmit: () => Promise.reject(failure),
    });

    expect(createSubmission).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: false, message, retryable: true, needsReload: false });
  });

  it.each([
    [500, true],
    [499, false],
    [422, false],
  ])("status %i: retryable = %s", async (status, retryable) => {
    const validation = { findings: [], gate: { blocking_codes: ["required.kinh_phi"] } };
    vi.mocked(createSubmission).mockRejectedValue(
      new ApiError("Bị chặn", status, { code: "SUBMISSION_BLOCKED", validation }),
    );

    expect(await confirmSubmit(input)).toEqual({
      ok: false,
      message: "Bị chặn",
      retryable,
      needsReload: false,
      code: "SUBMISSION_BLOCKED",
      validation,
    });
  });

  it("asks for a reload only on a stale Draft version", async () => {
    vi.mocked(createSubmission).mockRejectedValueOnce(
      new ApiError("Cũ", 409, { code: "DRAFT_VERSION_CONFLICT" }),
    );
    expect(await confirmSubmit(input)).toMatchObject({ needsReload: true, retryable: false });

    vi.mocked(createSubmission).mockRejectedValueOnce(
      new ApiError("Đã duyệt", 409, { code: "ASSIGNMENT_ALREADY_APPROVED" }),
    );
    expect(await confirmSubmit(input)).toMatchObject({ needsReload: false, retryable: false });
  });

  it("submits the version returned by the save, not the one it started with", async () => {
    const response = { submission: { public_code: "SUB-1" } } as SubmissionCreateResponse;
    vi.mocked(createSubmission).mockResolvedValue(response);
    const onSubmitted = vi.fn();

    const result = await confirmSubmit({ ...input, onBeforeSubmit: async () => 7, onSubmitted });

    expect(createSubmission).toHaveBeenCalledWith({ assignment_id: 4, expected_draft_version: 7 });
    expect(onSubmitted).toHaveBeenCalledWith(response);
    expect(result).toEqual({ ok: true, response });
  });
});
