import { describe, expect, it } from "vitest";

import {
  bindingStatusClass,
  clampPreviewZoom,
  computePreviewFitScale,
  previewScrollDelta,
  resolveClickedFieldId,
} from "../sourcePreviewSelection";

describe("preview selection scrolling", () => {
  it("keeps the viewport still when the binding is fully visible", () => {
    expect(previewScrollDelta(145, 190, 100, 100)).toBe(0);
  });

  it("reveals the clipped part with the smallest scroll in either direction", () => {
    expect(previewScrollDelta(80, 125, 100, 100)).toBe(-20);
    expect(previewScrollDelta(175, 215, 100, 100)).toBe(15);
  });

  it("aligns the beginning of a binding larger than the viewport", () => {
    expect(previewScrollDelta(145, 330, 100, 100)).toBe(45);
    expect(previewScrollDelta(100, 330, 100, 100)).toBe(0);
  });
});

describe("preview binding status classes", () => {
  it("maps each Field review status to its preview class", () => {
    expect(bindingStatusClass("proposed")).toBe("pa04-binding-proposed");
    expect(bindingStatusClass("accepted")).toBe("pa04-binding-accepted");
    expect(bindingStatusClass("rejected")).toBe("pa04-binding-rejected");
    expect(bindingStatusClass(undefined)).toBeNull();
  });
});

describe("preview A4 auto-fit scaling", () => {
  it("scales down proportionally to fit narrow preview panes without upscaling past 100%", () => {
    expect(computePreviewFitScale(600, 794)).toBeCloseTo(0.756, 3);
    expect(computePreviewFitScale(960, 794)).toBe(1);
    expect(computePreviewFitScale(200, 794)).toBe(0.45);
  });

  it("clamps manual zoom within readable bounds", () => {
    expect(clampPreviewZoom(0.2)).toBe(0.45);
    expect(clampPreviewZoom(1.25)).toBe(1.25);
    expect(clampPreviewZoom(2.5)).toBe(1.5);
  });

  it("selects only known template fields when clicking a preview control", () => {
    const known = new Set(["f-1", "manual-2"]);
    expect(resolveClickedFieldId("f-1", known)).toBe("f-1");
    expect(resolveClickedFieldId("preview-blank-1-0", known)).toBeNull();
    expect(resolveClickedFieldId(undefined, known)).toBeNull();
  });
});
