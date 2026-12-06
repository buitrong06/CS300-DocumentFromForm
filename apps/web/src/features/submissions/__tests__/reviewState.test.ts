import { describe, expect, it } from "vitest";

import { reviewSubmission, type ReviewableRow } from "../reviewState";

const rows: ReviewableRow[] = [
  { id: 901, decision: "revision_requested" },
  { id: 902, decision: null },
  { id: 903, decision: null },
];

describe("reviewSubmission", () => {
  it("records a decision on one row without touching the others", () => {
    const next = reviewSubmission(rows, 902, "approved");
    expect(next.map((row) => row.decision)).toEqual([
      "revision_requested",
      "approved",
      null,
    ]);
    expect(rows[1].decision).toBeNull();
  });

  it("refuses a second decision on an already reviewed row", () => {
    expect(() => reviewSubmission(rows, 901, "approved")).toThrow("ALREADY_REVIEWED");
    const approved = reviewSubmission(rows, 902, "approved");
    expect(() => reviewSubmission(approved, 902, "revision_requested")).toThrow(
      "ALREADY_REVIEWED",
    );
  });

  it("refuses an unknown row", () => {
    expect(() => reviewSubmission(rows, 404, "approved")).toThrow("UNKNOWN_ROW");
  });
});
