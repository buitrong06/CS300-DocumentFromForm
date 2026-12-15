export const CASE_LABELS: Record<string, string> = {
  upper: "In hoa",
  normal: "Chữ thường",
  as_written: "Như viết",
};

export const ALIGN_LABELS: Record<string, string> = {
  left: "Trái",
  center: "Giữa",
  right: "Phải",
  justify: "Đều hai bên",
};

export const FIELD_TYPE_LABELS: Record<string, string> = {
  short_text: "Văn bản ngắn",
  long_text: "Văn bản dài",
  date: "Ngày",
  number: "Số",
  money: "Số tiền",
  choice: "Lựa chọn",
};

export const CHECK_AT_LABELS: Record<string, string> = {
  template: "Khi tạo mẫu",
  draft: "Khi điền văn bản",
};

export const MARGIN_LABELS: Record<string, string> = {
  top: "Trên",
  bottom: "Dưới",
  left: "Trái",
  right: "Phải",
};

function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** One-line Vietnamese summary of a style's properties for the preset detail table. */
export function describeStyle(properties: Record<string, unknown>): {
  size: string;
  look: string;
  layout: string;
} {
  const size = numeric(properties.size);
  const allowed = Array.isArray(properties.size_allowed)
    ? properties.size_allowed.filter((item): item is number => typeof item === "number")
    : [];
  const sizeText =
    size === null
      ? "—"
      : allowed.length
        ? `${size} pt (cho phép ${Math.min(...allowed)}–${Math.max(...allowed)})`
        : `${size} pt`;
  const look = [
    typeof properties.case === "string" ? CASE_LABELS[properties.case] ?? properties.case : null,
    properties.bold === true ? "đậm" : null,
    properties.italic === true ? "nghiêng" : null,
  ]
    .filter(Boolean)
    .join(", ");
  const indent = numeric(properties.first_line_indent);
  const before = numeric(properties.space_before_pt);
  const after = numeric(properties.space_after_pt);
  const lineSpacing = numeric(properties.line_spacing);
  const layout = [
    typeof properties.align === "string" ? ALIGN_LABELS[properties.align] ?? properties.align : null,
    indent !== null ? `thụt đầu dòng ${indent} mm` : null,
    before !== null ? `cách trên ${before} pt` : null,
    after !== null ? `cách dưới ${after} pt` : null,
    lineSpacing !== null ? `giãn dòng ${lineSpacing}` : null,
    properties.optional === true ? "tùy chọn" : null,
  ]
    .filter(Boolean)
    .join(", ");
  return { size: sizeText, look: look || "—", layout: layout || "—" };
}

/** Vietnamese names of the roles a sample DOCX can be read into. */
export const ROLE_LABELS: Record<string, string> = {
  quoc_hieu: "Quốc hiệu",
  tieu_ngu: "Tiêu ngữ",
  co_quan_chu_quan: "Cơ quan chủ quản",
  co_quan_ban_hanh: "Cơ quan ban hành",
  so_ky_hieu: "Số, ký hiệu",
  dia_danh_ngay: "Địa danh, ngày tháng",
  ten_loai: "Tên loại văn bản",
  trich_yeu: "Trích yếu",
  trich_yeu_cong_van: "Trích yếu công văn",
  can_cu: "Căn cứ",
  body: "Nội dung",
  kinh_gui: "Kính gửi",
  noi_nhan_label: "Nơi nhận (nhãn)",
  noi_nhan_item: "Nơi nhận (dòng)",
  quyen_han: "Quyền hạn người ký",
  chuc_vu: "Chức vụ người ký",
  ho_ten: "Họ tên người ký",
  dieu: "Điều",
  khoan: "Khoản",
  diem: "Điểm",
  chuong_label: "Nhãn chương",
  phan_label: "Nhãn phần",
  muc_label: "Nhãn mục",
  phu_luc_label: "Nhãn phụ lục",
  so_trang: "Số trang",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

/** Document type keys the built-in skeletons cover, in the order creators expect. */
export const DEFAULT_DOCUMENT_TYPE_KEYS = [
  "quyet_dinh",
  "chi_thi",
  "quy_che",
  "quy_dinh",
  "thong_bao",
  "huong_dan",
  "chuong_trinh",
  "ke_hoach",
  "phuong_an",
  "de_an",
  "du_an",
  "bao_cao",
  "to_trinh",
  "thong_cao",
  "giay_uy_quyen",
  "phieu_gui",
  "phieu_chuyen",
  "phieu_bao",
  "cong_van",
  "phu_luc",
];

export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  quyet_dinh: "Quyết định",
  chi_thi: "Chỉ thị",
  quy_che: "Quy chế",
  quy_dinh: "Quy định",
  thong_bao: "Thông báo",
  huong_dan: "Hướng dẫn",
  chuong_trinh: "Chương trình",
  ke_hoach: "Kế hoạch",
  phuong_an: "Phương án",
  de_an: "Đề án",
  du_an: "Dự án",
  bao_cao: "Báo cáo",
  to_trinh: "Tờ trình",
  thong_cao: "Thông cáo",
  giay_uy_quyen: "Giấy ủy quyền",
  phieu_gui: "Phiếu gửi",
  phieu_chuyen: "Phiếu chuyển",
  phieu_bao: "Phiếu báo",
  cong_van: "Công văn",
  phu_luc: "Phụ lục",
};
