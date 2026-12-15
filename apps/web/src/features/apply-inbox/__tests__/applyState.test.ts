import { describe, expect, it } from "vitest";

import { applySelection, type ApplyState } from "../applyState";

const base: ApplyState = {
  targetValues: { kinh_phi_du_kien: "9000000" },
  provenance: [],
};

describe("applySelection", () => {
  it("replaces the target value and appends one provenance entry", () => {
    const next = applySelection(
      base,
      {
        submissionIds: [902],
        fieldKey: "kinh_phi_du_kien",
        mode: "direct",
        value: "15000000",
      },
      new Date("2026-12-05T09:15:00Z"),
    );

    expect(next.targetValues.kinh_phi_du_kien).toBe("15000000");
    expect(next.provenance).toHaveLength(1);
    expect(next.provenance[0]).toMatchObject({
      mode: "direct",
      field_key: "kinh_phi_du_kien",
      value_before: "9000000",
      value_after: "15000000",
    });
    expect(base.provenance).toHaveLength(0);
  });

  it("combines the previous and incoming values in combine mode", () => {
    const next = applySelection(base, {
      submissionIds: [901, 902],
      fieldKey: "kinh_phi_du_kien",
      mode: "combine",
      value: "15000000",
    });

    expect(next.targetValues.kinh_phi_du_kien).toContain("9000000");
    expect(next.targetValues.kinh_phi_du_kien).toContain("15000000");
  });

  it("refuses an apply with no approved source, and one with no target field", () => {
    expect(() =>
      applySelection(base, {
        submissionIds: [],
        fieldKey: "kinh_phi_du_kien",
        mode: "direct",
        value: "1",
      }),
    ).toThrow("NO_SOURCE");

    expect(() =>
      applySelection(base, {
        submissionIds: [902],
        fieldKey: "",
        mode: "direct",
        value: "1",
      }),
    ).toThrow("NO_TARGET");
  });
});
