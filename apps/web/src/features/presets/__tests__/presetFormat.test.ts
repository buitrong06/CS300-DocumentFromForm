import { describe, expect, it } from "vitest";

import { describeStyle } from "../presetFormat";

describe("describeStyle", () => {
  it("summarises size, look, and layout in Vietnamese", () => {
    expect(
      describeStyle({
        size: 14,
        size_allowed: [13, 14],
        case: "upper",
        bold: true,
        align: "center",
        first_line_indent: 12.7,
        space_after_pt: 6,
      }),
    ).toEqual({
      size: "14 pt (cho phép 13–14)",
      look: "In hoa, đậm",
      layout: "Giữa, thụt đầu dòng 12.7 mm, cách dưới 6 pt",
    });
  });

  it("falls back to dashes when a style has no properties", () => {
    expect(describeStyle({})).toEqual({ size: "—", look: "—", layout: "—" });
  });
});
