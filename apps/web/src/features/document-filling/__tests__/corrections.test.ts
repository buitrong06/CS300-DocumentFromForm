import { describe, expect, it } from "vitest";

import {
  applySuggestionToValue,
  extractEditableText,
  markFieldSuggestionsStale,
  rebaseFieldSuggestions,
  toTrackedSuggestionItems,
} from "../corrections";
import type { CorrectionSuggestion } from "../types";

function makeSuggestion(overrides: Partial<CorrectionSuggestion>): CorrectionSuggestion {
  return {
    id: "sug_1",
    field_key: "noi_dung",
    field_label: "Nội dung",
    category: "punctuation",
    source: "rule",
    original_text: "  ",
    suggested_text: " ",
    start_offset: 0,
    end_offset: 2,
    context_before: "",
    context_after: "",
    reason: "Bỏ khoảng trắng thừa.",
    is_sensitive_entity: false,
    sensitive_entity_reasons: [],
    ...overrides,
  };
}

describe("corrections splice engine", () => {
  it("replaces exact character span on plain text without altering any other character", () => {
    const initial = "Kính gữi  Ban Giám hiệu, đề xuất phê duyêt.";
    const s1 = makeSuggestion({
      id: "s1",
      category: "spelling",
      original_text: "Kính gữi",
      suggested_text: "Kính gửi",
      start_offset: 0,
      end_offset: 8,
    });
    const s2 = makeSuggestion({
      id: "s2",
      original_text: "  ",
      suggested_text: " ",
      start_offset: 8,
      end_offset: 10,
    });
    const s3 = makeSuggestion({
      id: "s3",
      category: "spelling",
      original_text: "phê duyêt",
      suggested_text: "phê duyệt",
      start_offset: 33,
      end_offset: 42,
    });

    let items = toTrackedSuggestionItems([s1, s2, s3]);
    let value = initial;

    // Accept s2 first (length shrinks by 1) -> s3 offset must shift by -1.
    const afterS2 = applySuggestionToValue("short_text", value, items[1]);
    expect(afterS2).toBe("Kính gữi Ban Giám hiệu, đề xuất phê duyêt.");
    value = afterS2!;
    items = rebaseFieldSuggestions(items, "s2");
    expect(items[2].start_offset).toBe(32);
    expect(items[2].end_offset).toBe(41);

    // Now accept s3 with rebased offset.
    const afterS3 = applySuggestionToValue("short_text", value, items[2]);
    expect(afterS3).toBe("Kính gữi Ban Giám hiệu, đề xuất phê duyệt.");
    value = afterS3!;
    items = rebaseFieldSuggestions(items, "s3");

    // Accept s1 (before s2, offset unchanged).
    const afterS1 = applySuggestionToValue("short_text", value, items[0]);
    expect(afterS1).toBe("Kính gửi Ban Giám hiệu, đề xuất phê duyệt.");
  });

  it("preserves Tiptap bold/italic marks and bullet lists when splicing long_text", () => {
    const tiptap = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Kính gữi ", marks: [{ type: "bold" }] },
            { type: "text", text: "Ban Giám hiệu ," },
          ],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "Kinh phí  ", marks: [{ type: "italic" }] },
                    { type: "text", text: "5000000đ." },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    const editable = extractEditableText("long_text", tiptap);
    expect(editable).toBe("Kính gữi Ban Giám hiệu ,\nKinh phí  5000000đ.");

    // Fix typo inside bold text node.
    const s1 = makeSuggestion({
      id: "s1",
      original_text: "Kính gữi",
      suggested_text: "Kính gửi",
      start_offset: 0,
      end_offset: 8,
    });
    const after1 = applySuggestionToValue("long_text", tiptap, s1);
    expect(after1).not.toBeNull();
    const parsed1 = JSON.parse(after1!) as {
      content: Array<{ content?: Array<{ text?: string; marks?: Array<{ type: string }> }> }>;
    };
    expect(parsed1.content[0].content?.[0]).toEqual({
      type: "text",
      text: "Kính gửi ",
      marks: [{ type: "bold" }],
    });

    // Fix money inside bulletList item.
    const moneyStart = editable.indexOf("5000000đ");
    const s2 = makeSuggestion({
      id: "s2",
      category: "convention",
      original_text: "5000000đ",
      suggested_text: "5.000.000 đồng",
      start_offset: moneyStart,
      end_offset: moneyStart + "5000000đ".length,
    });
    const after2 = applySuggestionToValue("long_text", after1!, s2);
    expect(after2).not.toBeNull();
    expect(extractEditableText("long_text", after2!)).toBe(
      "Kính gửi Ban Giám hiệu ,\nKinh phí  5.000.000 đồng.",
    );
  });

  it("cleans up empty text nodes when a suggestion deletes an entire node", () => {
    const tiptap = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Căn cứ ", marks: [{ type: "bold" }] },
            { type: "text", text: "Quyết định số 01." },
          ],
        },
      ],
    });
    const delPrefix = makeSuggestion({
      id: "s_del",
      original_text: "Căn cứ ",
      suggested_text: "",
      start_offset: 0,
      end_offset: "Căn cứ ".length,
    });
    const next = applySuggestionToValue("long_text", tiptap, delPrefix);
    expect(next).not.toBeNull();
    const parsed = JSON.parse(next!) as {
      content: Array<{ content: Array<{ type: string; text: string }> }>;
    };
    expect(parsed.content[0].content).toEqual([{ type: "text", text: "Quyết định số 01." }]);
  });

  it("returns null on stale/mismatched text and marks manual edits stale", () => {
    const sug = makeSuggestion({
      id: "s1",
      original_text: "Kính gữi",
      suggested_text: "Kính gửi",
      start_offset: 0,
      end_offset: 8,
    });
    expect(applySuggestionToValue("short_text", "Nội dung khác hoàn toàn", sug)).toBeNull();

    const items = toTrackedSuggestionItems([
      sug,
      makeSuggestion({ id: "s2", field_key: "other_field", original_text: "  ", suggested_text: " " }),
    ]);
    const staled = markFieldSuggestionsStale(items, "noi_dung");
    expect(staled[0].status).toBe("stale");
    expect(staled[1].status).toBe("pending");
  });

  it("applies suggestions that come after an emoji, for plain and rich text", () => {
    // The server counts characters; JavaScript counts an emoji as two.
    const first = makeSuggestion({
      id: "s1",
      original_text: "đề nghi",
      suggested_text: "đề nghị",
      start_offset: 2,
      end_offset: 9,
    });
    const second = makeSuggestion({
      id: "s2",
      original_text: "đảm bão 🎯",
      suggested_text: "đảm bảo",
      start_offset: 10,
      end_offset: 19,
    });
    const third = makeSuggestion({
      id: "s3",
      original_text: "gữi",
      suggested_text: "gửi",
      start_offset: 20,
      end_offset: 23,
    });
    const text = "🎉 đề nghi đảm bão 🎯 gữi";
    const rich = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    });

    for (const [type, start] of [["short_text", text], ["long_text", rich]] as const) {
      let items = toTrackedSuggestionItems([first, second, third]);
      let value: string = start;
      for (const id of ["s1", "s2", "s3"]) {
        const next = applySuggestionToValue(type, value, items.find((item) => item.id === id)!);
        expect(next).not.toBeNull();
        value = next!;
        items = rebaseFieldSuggestions(items, id);
      }
      expect(extractEditableText(type, value)).toBe("🎉 đề nghị đảm bảo gửi");
    }
  });
});
