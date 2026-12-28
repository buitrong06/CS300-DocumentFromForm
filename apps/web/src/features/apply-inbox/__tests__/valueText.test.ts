import { describe, expect, it } from "vitest";

import type { ApplyContribution } from "../types";
import { combinedDraftText, displayValue } from "../valueText";

const doc = (content: unknown[]) => JSON.stringify({ type: "doc", content });
const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

describe("displayValue", () => {
  it("shows plain strings, null and non-string values predictably", () => {
    expect(displayValue("15000000")).toBe("15000000");
    expect(displayValue(null)).toBe("");
    expect(displayValue(undefined)).toBe("");
    expect(displayValue(42)).toBe("42");
    expect(displayValue(["a"])).toBe('["a"]');
  });

  it("flattens Tiptap rich text to what a reader sees", () => {
    const value = doc([
      paragraph("Đề nghị phê duyệt."),
      {
        type: "bulletList",
        content: [
          { type: "listItem", content: [paragraph("Mục một")] },
          { type: "listItem", content: [paragraph("Mục hai")] },
        ],
      },
      { type: "orderedList", content: [{ type: "listItem", content: [paragraph("Bước")] }] },
    ]);

    expect(displayValue(value)).toBe("Đề nghị phê duyệt.\n• Mục một\n• Mục hai\n1. Bước");
  });

  it("leaves malformed or non-document JSON untouched", () => {
    expect(displayValue('{"type":"doc","content":[')).toBe('{"type":"doc","content":[');
    expect(displayValue('{"foo":1}')).toBe('{"foo":1}');
  });

  it("numbers an ordered list from its own start, as the server does", () => {
    const items = ["a", "b"].map((text) => ({ type: "listItem", content: [paragraph(text)] }));

    expect(displayValue(doc([{ type: "orderedList", attrs: { start: 3 }, content: items }]))).toBe(
      "3. a\n4. b",
    );
  });
});

describe("combinedDraftText", () => {
  const contributions: ApplyContribution[] = [
    { submission_id: 1, source_task_id: 10, public_code: "A", value: "một" },
    { submission_id: 2, source_task_id: 11, public_code: "B", value: doc([paragraph("hai")]) },
    { submission_id: 3, source_task_id: 12, public_code: "C", value: "ba" },
  ];

  it("joins only the selected sources, in source order, as plain text", () => {
    expect(combinedDraftText(contributions, [3, 1, 2])).toBe("một\nhai\nba");
    expect(combinedDraftText(contributions, [2])).toBe("hai");
    expect(combinedDraftText(contributions, [])).toBe("");
  });
});
