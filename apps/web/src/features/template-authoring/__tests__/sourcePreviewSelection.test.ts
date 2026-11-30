import { describe, expect, it } from "vitest";

import { bindingStatusClass, previewScrollDelta } from "../sourcePreviewSelection";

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
