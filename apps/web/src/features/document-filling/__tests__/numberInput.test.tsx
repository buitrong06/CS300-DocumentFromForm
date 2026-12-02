import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DraftFieldInput } from "../components/DraftFieldInput";
import { acceptsNumberTyping, numberInputError } from "../numberInput";
import type { DraftField, DraftFieldType } from "../types";

function field(fieldType: DraftFieldType): DraftField {
  return {
    id: 7,
    field_key: "kinh_phi",
    label: "Kinh phí dự kiến",
    field_type: fieldType,
    is_required: false,
    instructions: null,
    display_order: 0,
    bindings: [],
    choice_options: [],
    automatic_rules: [],
    semantic_criteria: [],
  };
}

const render = (fieldType: DraftFieldType, value: string) =>
  renderToString(
    <DraftFieldInput field={field(fieldType)} value={value} findings={[]} onChange={() => {}} />,
  );

describe("number and money Field input", () => {
  it("refuses letters, including the ones a Vietnamese input method composes", () => {
    expect(["Làasdasd", "500à", "abc", "1e5", "500.000 đ"].some(acceptsNumberTyping)).toBe(false);
  });

  it("keeps digits and separators as typed so no amount changes silently", () => {
    expect(["", "-", "1500000", "-12.5", "1,5", "1.500.000"].every(acceptsNumberTyping)).toBe(true);
  });

  it("explains values that are not yet a number the server accepts", () => {
    for (const value of ["-", ".", "1,5", "1.500.000", "5-"]) {
      expect(numberInputError(value), value).toContain("Chỉ nhập số");
    }
    for (const value of ["", "0", "1500000", "-12.5", "12.", ".5"]) {
      expect(numberInputError(value), value).toBeNull();
    }
  });

  it.each(["number", "amount_of_money"] as const)(
    "renders a %s Field as decimal text, whose value always matches the screen",
    (fieldType) => {
      const html = render(fieldType, "1.500.000");

      // type="number" reports "" for text it cannot parse while still showing that text.
      expect(html).not.toContain('type="number"');
      expect(html).toContain('type="text"');
      expect(html).toContain('inputMode="decimal"');
      expect(html).toContain('value="1.500.000"');
      expect(html).toContain('aria-invalid="true"');
      expect(html).toContain("Chỉ nhập số");
    },
  );

  it("leaves other Field types unrestricted", () => {
    const html = render("short_text", "Làm việc");

    expect(html).not.toContain("inputMode");
    expect(html).not.toContain("Chỉ nhập số");
  });

  it("keeps the currency label and formatted amount on the decimal text input", () => {
    const moneyField = {
      ...field("amount_of_money"),
      automatic_rules: [{ rule_type: "currency", value: "VND" }],
    };
    const html = renderToString(
      <DraftFieldInput field={moneyField} value="1500000" findings={[]} onChange={() => {}} />,
    );

    expect(html).toContain('placeholder="Nhập số tiền (VND)"');
    expect(html).toContain('value="1500000"');
    expect(html).toMatch(/Hiển thị trên văn bản: (?:<!-- -->)?1\.500\.000 VND/);
  });
});
