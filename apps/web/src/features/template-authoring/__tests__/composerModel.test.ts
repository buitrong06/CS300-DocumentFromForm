import { describe, expect, it } from "vitest";

import {
  blankField,
  compositionForSave,
  starterComposition,
  validateComposition,
} from "../composerModel";
import type { BodyFieldItem, PresetDocumentType, PresetTemplateComposition } from "../formGeneration";

function withField(overrides: Partial<BodyFieldItem>): PresetTemplateComposition {
  return {
    ...starterComposition(null),
    body_sections: [
      { id: "muc_1", title: "", items: [{ ...blankField("noi_dung", "Nội dung"), ...overrides }] },
    ],
  };
}

describe("validateComposition", () => {
  it.each<[string, Partial<BodyFieldItem>, string]>([
    ["a blank label", { label: "   " }, "Mỗi trường dữ liệu cần có nhãn trường."],
    [
      "a choice Field with only blank options",
      { field_type: "choice", options: ["", "  "] },
      "cần ít nhất 1 phương án",
    ],
    [
      "a minimum length above the maximum",
      { min_length: 10, max_length: 9 },
      "độ dài tối thiểu không được lớn hơn độ dài tối đa",
    ],
    [
      "a minimum number above the maximum",
      { field_type: "number", minimum: 2, maximum: 1 },
      "giá trị nhỏ nhất không được lớn hơn giá trị lớn nhất",
    ],
    [
      "a minimum amount above the maximum",
      { field_type: "money", minimum: 2, maximum: 1 },
      "giá trị nhỏ nhất không được lớn hơn giá trị lớn nhất",
    ],
    ["a number rule on a text Field", { minimum: 0 }, "quy tắc số chỉ áp dụng cho kiểu Số"],
    ["decimal places on a text Field", { decimal_places: 0 }, "quy tắc số chỉ áp dụng cho kiểu Số"],
  ])("rejects %s", (_name, overrides, message) => {
    expect(validateComposition(withField(overrides))).toContain(message);
  });

  it.each<[string, Partial<BodyFieldItem>]>([
    ["equal length limits", { min_length: 5, max_length: 5 }],
    ["equal number limits", { field_type: "number", minimum: 0, maximum: 0 }],
    ["a single limit", { max_length: 0 }],
    ["one usable option", { field_type: "choice", options: ["", "Có"] }],
  ])("accepts %s", (_name, overrides) => {
    expect(validateComposition(withField(overrides))).toBeNull();
  });
});

describe("compositionForSave", () => {
  it("trims labels and options and drops empty fixed text", () => {
    const composition = withField({ label: "  Đối tượng ", field_type: "choice", options: [" Có ", " "] });
    composition.ho_ten_fixed = "  Nguyễn Văn A ";
    composition.body_sections[0].items.push(
      { kind: "fixed", text: "   " },
      { kind: "fixed", text: "Kính trình." },
    );

    const saved = compositionForSave(composition);

    expect(saved.ho_ten_fixed).toBe("Nguyễn Văn A");
    expect(saved.body_sections[0].items).toEqual([
      expect.objectContaining({ kind: "field", label: "Đối tượng", options: ["Có"] }),
      { kind: "fixed", text: "Kính trình." },
    ]);
  });

  it("stores a blank fixed signer name as null", () => {
    expect(compositionForSave({ ...withField({}), ho_ten_fixed: "  " }).ho_ten_fixed).toBeNull();
  });
});

describe("starterComposition", () => {
  it("starts with one required content Field when there is no document type", () => {
    const { body_sections, heading_style } = starterComposition(null);

    expect(heading_style).toBe("none");
    expect(body_sections).toHaveLength(1);
    expect(body_sections[0].items).toEqual([
      expect.objectContaining({ kind: "field", key: "noi_dung", label: "Nội dung", required: true }),
    ]);
  });

  it("copies the preset's sections, so editing never changes the preset", () => {
    const type: PresetDocumentType = {
      key: "to_trinh",
      name: "Tờ trình",
      ten_loai: null,
      abbr: null,
      kind: "co_ten_loai",
      outline: [],
      fields: [],
      org_constants: [],
      noi_nhan_defaults: [],
      supports_no_parent_agency: false,
      default_body_sections: [
        { id: "muc_1", title: "Lý do", items: [blankField("ly_do", "Lý do")] },
      ],
    };

    const composition = starterComposition(type);
    composition.body_sections[0].title = "Đã đổi";
    (composition.body_sections[0].items[0] as BodyFieldItem).label = "Đã đổi";
    composition.body_sections[0].items.push({ kind: "fixed", text: "Thêm" });

    expect(type.default_body_sections).toEqual([
      { id: "muc_1", title: "Lý do", items: [blankField("ly_do", "Lý do")] },
    ]);
  });
});
