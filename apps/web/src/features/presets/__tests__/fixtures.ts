import type { PresetDetail } from "../../template-authoring/formGeneration";

export const presetDetailFixture: PresetDetail = {
  id: 3,
  slug: "nd30-2020",
  name: "Thể thức văn bản hành chính (Nghị định 30/2020/NĐ-CP)",
  version: 1,
  is_builtin: true,
  page: {
    size: "A4",
    orientation: "portrait",
    margin: { top: 20, bottom: 20, left: 30, right: 15 },
    margin_allowed: { top: [20, 25], bottom: [20, 25], left: [30, 35], right: [15, 20] },
  },
  font: { family: "Times New Roman", encoding: "TCVN 6909:2001", color: "000000" },
  styles: [
    {
      role: "quoc_hieu",
      label: "Quốc hiệu",
      tier: "core",
      properties: { size: 13, size_allowed: [12, 13], case: "upper", bold: true, align: "center" },
    },
    {
      role: "body",
      label: "Nội dung",
      tier: "core",
      properties: { size: 14, align: "justify", first_line_indent: 12.7, space_after_pt: 6 },
    },
  ],
  decorations: [
    { role: "tieu_ngu", label: "Tiêu ngữ", description: "đường kẻ dưới, dài 100% dòng chữ" },
  ],
  format_rules: [
    { role: "can_cu", label: "Căn cứ", description: "cuối mỗi dòng “;”; dòng cuối “.”" },
  ],
  document_types: [
    {
      key: "quyet_dinh",
      name: "Quyết định (cá biệt) quy định trực tiếp",
      ten_loai: "QUYẾT ĐỊNH",
      abbr: "QĐ",
      kind: "quyet_dinh",
      outline: [
        { role: "ten_loai", label: "Tên loại văn bản", text: "QUYẾT ĐỊNH" },
        { role: "can_cu", label: "Căn cứ", text: "Căn cứ {{can_cu}}" },
      ],
      fields: [
        {
          key: "can_cu",
          label: "Căn cứ",
          type: "long_text",
          required: true,
          min_length: null,
          format_description: "Mỗi căn cứ một dòng",
          instruction: null,
        },
      ],
      org_constants: [
        {
          key: "governing_org",
          label: "Cơ quan chủ quản",
          required: false,
          placeholder: "ĐẠI HỌC QUỐC GIA TP. HCM",
          help: "Để trống nếu không có.",
        },
        {
          key: "issuing_org",
          label: "Cơ quan ban hành",
          required: true,
          placeholder: "TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN",
          help: "Tên chính thức.",
        },
      ],
      noi_nhan_defaults: ["Như Điều ...;"],
      supports_no_parent_agency: true,
    },
    {
      key: "cong_van",
      name: "Công văn",
      ten_loai: null,
      abbr: null,
      kind: "cong_van",
      outline: [{ role: "kinh_gui", label: "Kính gửi", text: "Kính gửi: {{kinh_gui}}" }],
      fields: [
        {
          key: "kinh_gui",
          label: "Kính gửi",
          type: "long_text",
          required: true,
          min_length: null,
          format_description: null,
          instruction: "Một nơi nhận ghi cùng dòng.",
        },
      ],
      org_constants: [],
      noi_nhan_defaults: ["Như trên;"],
      supports_no_parent_agency: true,
    },
  ],
  semantic_criteria: [
    {
      id: "trich_yeu_khai_quat",
      applies_to: ["trich_yeu"],
      check_at: "draft",
      criterion: "Trích yếu là một câu ngắn gọn.",
    },
  ],
  manual_checks: [{ id: "dau_do_mat", note: "Xác định và đóng dấu độ mật." }],
};
