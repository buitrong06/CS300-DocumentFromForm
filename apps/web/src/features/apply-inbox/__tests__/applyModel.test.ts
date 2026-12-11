import { describe, expect, it } from "vitest";

import { ApiError } from "../../../shared/api/http";
import {
  buildApplyRequest,
  canApply,
  defaultMode,
  defaultSelection,
  describeApplyError,
  incomingValue,
  initialText,
  needsOverwriteConfirmation,
} from "../applyModel";
import type { ApplyFieldOption, ApplyTargetDraft } from "../types";

function field(overrides: Partial<ApplyFieldOption> = {}): ApplyFieldOption {
  return {
    template_field_id: 7,
    field_key: "kinh_phi_du_kien",
    label: "Kinh phí dự kiến",
    current_value: "10000000",
    contributions: [
      { submission_id: 2, source_task_id: 20, public_code: "SUB-2", value: "15000000" },
      { submission_id: 3, source_task_id: 20, public_code: "SUB-3", value: "20000000" },
    ],
    ...overrides,
  };
}

const target: ApplyTargetDraft = { id: 5, template_id: 1, version: 4 };

describe("overwrite confirmation", () => {
  it("is required only when the current value is non-empty", () => {
    expect(needsOverwriteConfirmation(field())).toBe(true);
    expect(needsOverwriteConfirmation(field({ current_value: "" }))).toBe(false);
    expect(needsOverwriteConfirmation(field({ current_value: "   " }))).toBe(false);
    expect(needsOverwriteConfirmation(field({ current_value: null }))).toBe(false);
  });

  it("treats empty rich text as empty", () => {
    const empty = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });
    expect(needsOverwriteConfirmation(field({ current_value: empty }))).toBe(false);
  });

  it("blocks Apply until the user confirms an overwrite", () => {
    expect(canApply(field(), "direct", [2], "", false)).toBe(false);
    expect(canApply(field(), "direct", [2], "", true)).toBe(true);
    expect(canApply(field({ current_value: null }), "direct", [2], "", false)).toBe(true);
  });
});

describe("modes and selection", () => {
  it("defaults to direct for one source and combine for several", () => {
    expect(defaultMode(field())).toBe("combine");
    expect(defaultMode(field({ contributions: [field().contributions[0]!] }))).toBe("direct");
  });

  it("selects one source for direct and all sources otherwise", () => {
    expect(defaultSelection(field(), "direct")).toEqual([2]);
    expect(defaultSelection(field(), "combine")).toEqual([2, 3]);
    expect(defaultSelection(field(), "rewrite")).toEqual([2, 3]);
  });

  it("requires exactly one source for direct and some text for combine/rewrite", () => {
    expect(canApply(field(), "direct", [], "", true)).toBe(false);
    expect(canApply(field(), "direct", [2, 3], "", true)).toBe(false);
    expect(canApply(field(), "combine", [], "x", true)).toBe(false);
    expect(canApply(field(), "combine", [2, 3], "   ", true)).toBe(false);
    expect(canApply(field(), "rewrite", [2], "35000000", true)).toBe(true);
  });

  it("prefills combine/rewrite text from the selected sources", () => {
    expect(initialText(field(), "combine", [2, 3])).toBe("15000000\n20000000");
    expect(initialText(field(), "direct", [2])).toBe("");
  });
});

describe("request building", () => {
  it("copies the selected source value for direct, ignoring typed text", () => {
    expect(incomingValue(field(), "direct", [3], "ignored")).toBe("20000000");
    expect(incomingValue(field(), "direct", [], "ignored")).toBe("");
  });

  it("sends the version the user viewed and every selected source", () => {
    const request = buildApplyRequest({
      field: field(),
      target,
      mode: "combine",
      selectedIds: [2, 3],
      text: "35000000",
    });

    expect(request).toEqual({
      parent_draft_id: 5,
      expected_parent_draft_version: 4,
      target_template_field_id: 7,
      value_after: "35000000",
      apply_mode: "combine",
      source_submission_ids: [2, 3],
    });
  });
});

describe("describeApplyError", () => {
  const api = (status: number, code: string, message = "m") =>
    new ApiError(message, status, { code, message });

  it("flags a version conflict so the tab reloads and re-confirms", () => {
    const failure = describeApplyError(api(409, "DRAFT_VERSION_CONFLICT"));
    expect(failure.kind).toBe("conflict");
    expect(failure.message).toContain("xác nhận");
  });

  it("explains invalid sources and keeps the user's text", () => {
    const failure = describeApplyError(api(422, "INVALID_APPLY_SOURCE"));
    expect(failure.kind).toBe("other");
    expect(failure.message).toContain("giữ");
  });

  it("surfaces the server message for format errors and unknown codes", () => {
    expect(describeApplyError(api(422, "INVALID_APPLY_VALUE", "Số tiền không hợp lệ")).message).toContain(
      "Số tiền không hợp lệ",
    );
    expect(describeApplyError(api(500, "SOMETHING", "boom")).message).toBe("boom");
    expect(describeApplyError(new Error("offline")).message).toBe("offline");
    expect(describeApplyError("x").message).toBeTruthy();
  });
});
