import type {
  BlockToggleSpec,
  BodyFieldItem,
  PresetDocumentType,
  PresetTemplateComposition,
} from "./formGeneration";

export const DEFAULT_AUTHORITY_PREFIXES = ["TM.", "Q.", "KT.", "TL.", "TUQ."];

function blankToggle(): BlockToggleSpec {
  return { mode: "default", fixed_lines: [] };
}

export function blankField(key: string, label = "Nội dung", required = false): BodyFieldItem {
  return {
    kind: "field",
    key,
    label,
    field_type: "long_text",
    required,
    prefix: "",
    drop_if_empty: false,
    currency: null,
    instruction: "",
    options: [],
    min_length: null,
    max_length: null,
    minimum: null,
    maximum: null,
    decimal_places: null,
  };
}

export function hasStarterOutline(type: PresetDocumentType | null): boolean {
  return Boolean(
    type?.default_body_sections?.length ||
      (type?.default_heading_style &&
        type.default_heading_style !== "default" &&
        type.default_heading_style !== "none"),
  );
}

export function validateComposition(composition: PresetTemplateComposition): string | null {
  for (const section of composition.body_sections) {
    for (const item of section.items) {
      if (item.kind !== "field") continue;
      const label = item.label.trim();
      if (!label) return "Mỗi trường dữ liệu cần có nhãn trường.";
      if (
        item.field_type === "choice" &&
        !(item.options ?? []).some((option) => option.trim().length > 0)
      ) {
        return `Trường lựa chọn “${label}” cần ít nhất 1 phương án.`;
      }
      if (
        item.min_length != null &&
        item.max_length != null &&
        item.min_length > item.max_length
      ) {
        return `Trường “${label}”: độ dài tối thiểu không được lớn hơn độ dài tối đa.`;
      }
      if (
        (item.field_type === "number" || item.field_type === "money") &&
        item.minimum != null &&
        item.maximum != null &&
        item.minimum > item.maximum
      ) {
        return `Trường “${label}”: giá trị nhỏ nhất không được lớn hơn giá trị lớn nhất.`;
      }
      if (
        item.field_type !== "number" &&
        item.field_type !== "money" &&
        (item.minimum != null || item.maximum != null || item.decimal_places != null)
      ) {
        return `Trường “${label}”: quy tắc số chỉ áp dụng cho kiểu Số hoặc Số tiền.`;
      }
    }
  }
  return null;
}

export function compositionForSave(composition: PresetTemplateComposition): PresetTemplateComposition {
  return {
    ...composition,
    ho_ten_fixed: composition.ho_ten_fixed?.trim() ? composition.ho_ten_fixed.trim() : null,
    body_sections: composition.body_sections.map((section) => ({
      ...section,
      items: section.items
        .filter((item) => item.kind !== "fixed" || item.text.trim())
        .map((item) =>
          item.kind === "field"
            ? {
                ...item,
                label: item.label.trim(),
                options: (item.options ?? []).map((option) => option.trim()).filter(Boolean),
              }
            : item,
        ),
    })),
  };
}

export function starterComposition(type: PresetDocumentType | null): PresetTemplateComposition {
  const sections = type?.default_body_sections?.length
    ? type.default_body_sections.map((section) => ({
        ...section,
        items: section.items.map((item) => ({ ...item })),
      }))
    : [{ id: "muc_1", title: "", items: [blankField("noi_dung", "Nội dung", true)] }];
  const heading = type?.default_heading_style;
  return {
    can_cu: blankToggle(),
    kinh_gui: blankToggle(),
    tham_quyen_ban_hanh: blankToggle(),
    theo_de_nghi: blankToggle(),
    noi_nhan_fixed: [],
    noi_nhan_fillable: true,
    ho_ten_fixed: null,
    heading_style: heading && heading !== "default" ? heading : "none",
    body_sections: sections,
  };
}
