"""Resolve a FormattingPreset document type into a render plan and form-field catalog.

The plan is the single source of truth for both the DOCX generator
(`preset_renderer`) and the typed Field defaults applied after analysis, so the
markers written into the DOCX and the Fields reviewed by the user can never drift.
Formatting numbers stay in the preset; this module only decides *which blocks* a
document type contains and which slots become Fields (Decree 30/2020 PL III).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from app.modules.templates.schemas import FieldType


class PresetPlanError(ValueError):
    """The requested document type cannot be resolved from the preset."""


# ----- vocabulary -----------------------------------------------------------------

DEFAULT_VARIANTS: dict[str, tuple[str, str]] = {
    "chi_thi": ("CHỈ THỊ", "CT"),
    "quy_che": ("QUY CHẾ", "QC"),
    "quy_dinh": ("QUY ĐỊNH", "QyĐ"),
    "thong_bao": ("THÔNG BÁO", "TB"),
    "huong_dan": ("HƯỚNG DẪN", "HD"),
    "chuong_trinh": ("CHƯƠNG TRÌNH", "CTr"),
    "ke_hoach": ("KẾ HOẠCH", "KH"),
    "phuong_an": ("PHƯƠNG ÁN", "PA"),
    "de_an": ("ĐỀ ÁN", "ĐA"),
    "du_an": ("DỰ ÁN", "DA"),
    "bao_cao": ("BÁO CÁO", "BC"),
    "to_trinh": ("TỜ TRÌNH", "TTr"),
}
STANDALONE_KINDS = ("quyet_dinh", "cong_van", "phu_luc")
STANDALONE_DEFAULTS: dict[str, tuple[str, str, str]] = {
    "quyet_dinh": ("Quyết định (cá biệt) quy định trực tiếp", "QUYẾT ĐỊNH", "QĐ"),
    "cong_van": ("Công văn", "CÔNG VĂN", ""),
    "phu_luc": ("Phụ lục văn bản hành chính giấy", "PHỤ LỤC", ""),
}
NAMED_KIND = "van_ban_co_ten_loai"

DEFAULT_SECTIONS: dict[str, list[Any]] = {
    "quyet_dinh": [
        "header",
        {"fixed": "QUYẾT ĐỊNH", "style": "ten_loai"},
        {"slot": "trich_yeu", "style": "trich_yeu", "prefix": "Về việc "},
        {"slot": "tham_quyen_ban_hanh", "style": "ten_loai"},
        {"slot": "can_cu", "style": "can_cu", "repeat": True, "item_prefix": "Căn cứ "},
        {
            "slot": "theo_de_nghi",
            "style": "can_cu",
            "item_prefix": "Theo đề nghị của ",
            "optional": True,
        },
        {"fixed": "QUYẾT ĐỊNH:", "style": "ten_loai"},
        {"slot": "noi_dung"},
        "footer",
    ],
    NAMED_KIND: [
        "header",
        {"slot": "ten_loai", "style": "ten_loai"},
        {"slot": "trich_yeu", "style": "trich_yeu"},
        {"block": "recipients_top", "condition": "kinh_gui_required"},
        {"slot": "noi_dung"},
        "footer",
    ],
    "cong_van": [
        "header",
        {"block": "recipients_top"},
        {"slot": "noi_dung"},
        "footer",
        "address_footer",
    ],
    "phu_luc": [
        {"auto": "so_thu_tu", "style": "phu_luc_label"},
        {"slot": "tieu_de", "style": "phu_luc_title"},
        {"auto": "chi_dan", "style": "phu_luc_chi_dan"},
        {"slot": "noi_dung"},
    ],
}
DEFAULT_NOI_NHAN = {"quyet_dinh": ["Như Điều ...;"], "cong_van": ["Như trên;"]}

DEFAULT_HEADER_ROWS: list[list[list[str]]] = [
    [["co_quan_chu_quan", "co_quan_ban_hanh"], ["quoc_hieu", "tieu_ngu"]],
    [["so_ky_hieu", "trich_yeu_cong_van?"], ["dia_danh_ngay"]],
]
DEFAULT_FIXED_TEXT = {
    "quoc_hieu": "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",
    "tieu_ngu": "Độc lập - Tự do - Hạnh phúc",
}
GOVERNING_PLACEHOLDER = "CƠ QUAN CHỦ QUẢN"
ISSUING_PLACEHOLDER = "CƠ QUAN BAN HÀNH"
SIGNER_PLACEHOLDER = "NGƯỜI KÝ"

# Bookmarks written on a paragraph tell the filler how to expand its marker.
LINE_MODE_BOOKMARKS = {
    "each": "docfill_each",  # one paragraph per line, whole paragraph repeated
    "label": "docfill_label",  # label stays, 1 line = same line, N lines = list below
    "drop": "docfill_drop",  # remove the paragraph when the value is empty
}


# ----- plan data ------------------------------------------------------------------


@dataclass(frozen=True)
class FieldSpec:
    key: str
    label: str
    type: FieldType = FieldType.SHORT_TEXT
    required: bool = False
    min_length: int | None = None
    currency: str | None = None
    format: str | None = None
    instruction: str | None = None


@dataclass
class ParaItem:
    role: str
    text: str
    mode: str = ""
    left_indent_mm: float | None = None
    space_before_pt: float | None = None
    block_indent: bool = False  # indent the whole paragraph like body text, no first line


@dataclass
class HeaderBlock:
    rows: list[list[list[ParaItem]]]
    columns: Any = None


@dataclass
class FooterBlock:
    left: list[ParaItem]
    right: list[ParaItem]
    columns: Any = None
    signature_lines: int = 4


@dataclass
class ParaBlock:
    items: list[ParaItem]
    space_before_one_line: bool = False


@dataclass
class ResolvedType:
    key: str
    kind: str
    name: str
    ten_loai: str
    abbr: str | None
    sections: list[Any]
    noi_nhan_defaults: list[str]


@dataclass
class Plan:
    resolved: ResolvedType
    blocks: list[HeaderBlock | FooterBlock | ParaBlock] = field(default_factory=list)
    fields: list[FieldSpec] = field(default_factory=list)
    page_number: bool = False

    def field_map(self) -> dict[str, FieldSpec]:
        return {item.key: item for item in self.fields}


@dataclass(frozen=True)
class OrgConstantSpec:
    key: str
    label: str
    required: bool
    placeholder: str
    help: str
    kinds: tuple[str, ...]


ALL_HEADER_KINDS = ("quyet_dinh", NAMED_KIND, "cong_van")
ORG_CONSTANTS: tuple[OrgConstantSpec, ...] = (
    OrgConstantSpec(
        "governing_org",
        "Cơ quan chủ quản",
        False,
        "ĐẠI HỌC QUỐC GIA TP. HCM",
        "Để trống nếu không có cơ quan chủ quản và tick “Không có cơ quan chủ quản”.",
        ALL_HEADER_KINDS,
    ),
    OrgConstantSpec(
        "issuing_org",
        "Cơ quan ban hành",
        True,
        "TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN",
        "Tên chính thức, đầy đủ của cơ quan ban hành văn bản.",
        ALL_HEADER_KINDS,
    ),
    OrgConstantSpec(
        "place",
        "Địa danh",
        False,
        "Thành phố Hồ Chí Minh",
        "Nếu điền, địa danh được cố định trong mẫu; để trống thì người soạn nhập mỗi văn bản.",
        ALL_HEADER_KINDS,
    ),
    OrgConstantSpec(
        "signer_authority",
        "Quyền hạn người ký",
        False,
        "KT.",
        "Chỉ nhận TM., Q., KT., TL., TUQ.; để trống nếu ký trực tiếp.",
        ALL_HEADER_KINDS,
    ),
    OrgConstantSpec(
        "signer_title",
        "Chức vụ người ký",
        True,
        "HIỆU TRƯỞNG",
        "Chức vụ lãnh đạo chính thức của người ký.",
        ALL_HEADER_KINDS,
    ),
    OrgConstantSpec(
        "address",
        "Địa chỉ cơ quan",
        False,
        "227 Nguyễn Văn Cừ, Quận 5, TP. HCM",
        "In ở cuối trang đầu của công văn; để trống thì người soạn nhập mỗi văn bản.",
        ("cong_van",),
    ),
)
SIGNER_AUTHORITIES = ("TM.", "Q.", "KT.", "TL.", "TUQ.")

ROLE_LABELS = {
    "quoc_hieu": "Quốc hiệu",
    "tieu_ngu": "Tiêu ngữ",
    "co_quan_chu_quan": "Tên cơ quan chủ quản",
    "co_quan_ban_hanh": "Tên cơ quan ban hành",
    "so_ky_hieu": "Số, ký hiệu",
    "dia_danh_ngay": "Địa danh, ngày tháng năm",
    "ten_loai": "Tên loại văn bản",
    "trich_yeu": "Trích yếu",
    "trich_yeu_cong_van": "Trích yếu công văn",
    "can_cu": "Căn cứ",
    "body": "Nội dung",
    "kinh_gui": "Kính gửi",
    "noi_nhan_label": "Nơi nhận (nhãn)",
    "noi_nhan_item": "Nơi nhận",
    "quyen_han": "Quyền hạn người ký",
    "chuc_vu": "Chức vụ người ký",
    "ho_ten": "Họ tên người ký",
    "so_trang": "Số trang",
    "phan_label": "Phần (nhãn)",
    "phan_title": "Phần (tiêu đề)",
    "chuong_label": "Chương (nhãn)",
    "chuong_title": "Chương (tiêu đề)",
    "muc_label": "Mục (nhãn)",
    "muc_title": "Mục (tiêu đề)",
    "tieu_muc_label": "Tiểu mục (nhãn)",
    "tieu_muc_title": "Tiểu mục (tiêu đề)",
    "muc_la_ma": "Mục số La Mã",
    "dieu": "Điều",
    "khoan": "Khoản",
    "khoan_co_tieu_de": "Khoản có tiêu đề",
    "diem": "Điểm",
    "phu_luc_label": "Phụ lục (nhãn)",
    "phu_luc_title": "Phụ lục (tiêu đề)",
    "phu_luc_chi_dan": "Chỉ dẫn phụ lục",
    "dia_chi_co_quan": "Địa chỉ cơ quan",
    "ky_hieu_nguoi_soan": "Ký hiệu người soạn",
    "dau_khan": "Dấu chỉ mức độ khẩn",
    "pham_vi_luu_hanh": "Phạm vi lưu hành",
}

SLOT_LABELS = {
    "trich_yeu": "Trích yếu",
    "tham_quyen_ban_hanh": "Thẩm quyền ban hành",
    "can_cu": "Căn cứ",
    "theo_de_nghi": "Theo đề nghị của",
    "noi_dung": "Nội dung",
    "tieu_de": "Tiêu đề phụ lục",
}


# ----- document type resolution ---------------------------------------------------


def _mapping(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


CANONICAL_ORDER = ["quyet_dinh", *DEFAULT_VARIANTS, "cong_van", "phu_luc"]


def preset_type_keys(document_types: dict[str, Any]) -> list[str]:
    """Document type keys in the order a creator expects (JSONB does not keep YAML order)."""
    keys: list[str] = []
    for key, value in document_types.items():
        variants = _mapping(value).get("variants")
        if isinstance(variants, dict):
            keys.extend(item for item in variants if isinstance(item, str))
        elif isinstance(value, dict):
            keys.append(key)
    rank = {key: index for index, key in enumerate(CANONICAL_ORDER)}
    return sorted(keys, key=lambda key: (rank.get(key, len(rank)), key))


def resolve_document_type(document_types: dict[str, Any], key: str) -> ResolvedType:
    """Find `key` among top-level types and variants, filling gaps from built-in defaults."""
    parent_key = key
    entry: dict[str, Any] = {}
    variant_entry: object = None
    for candidate_key, value in document_types.items():
        data = _mapping(value)
        variants = _mapping(data.get("variants"))
        if key in variants:
            parent_key = candidate_key
            shared = {k: v for k, v in data.items() if k != "variants"}
            variant_entry = variants[key]
            entry = {**shared, **_mapping(variant_entry)}
            break
        if candidate_key == key:
            entry = data
            break
    if key in STANDALONE_KINDS:
        kind = key
    elif parent_key in STANDALONE_KINDS:
        kind = parent_key
    else:
        kind = NAMED_KIND
    if key in STANDALONE_DEFAULTS:
        default_name, default_ten_loai, default_abbr = STANDALONE_DEFAULTS[key]
    else:
        default_ten_loai, default_abbr = DEFAULT_VARIANTS.get(
            key, (key.replace("_", " ").upper(), "")
        )
        default_name = default_ten_loai.capitalize()
    ten_loai = str(entry.get("ten_loai") or default_ten_loai)
    is_variant = parent_key != key
    own_name = _mapping(variant_entry).get("name") if is_variant else entry.get("name")
    name = str(own_name or (ten_loai.capitalize() if is_variant else default_name))
    abbr_value = entry.get("abbr", default_abbr or None)
    sections = entry.get("sections")
    if not isinstance(sections, list) or not sections:
        sections = DEFAULT_SECTIONS[kind]
    defaults = entry.get("noi_nhan_defaults")
    return ResolvedType(
        key=key,
        kind=kind,
        name=name,
        ten_loai=ten_loai,
        abbr=str(abbr_value) if abbr_value else None,
        sections=sections,
        noi_nhan_defaults=[str(item) for item in defaults]
        if isinstance(defaults, list)
        else list(DEFAULT_NOI_NHAN.get(kind, [])),
    )


# ----- plan building --------------------------------------------------------------


def clean_org_constants(org_constants: dict[str, str] | None) -> dict[str, str]:
    return {key: value.strip() for key, value in (org_constants or {}).items() if value.strip()}


def _is_true(value: str | None) -> bool:
    return (value or "").strip().casefold() in {"1", "true", "yes", "có", "co"}


def _number_style(advanced: dict[str, Any]) -> str:
    """`advanced.document_number.style`: `nd30` (12/KH-ĐV, default) or `doan` (05-KH/ĐTN)."""
    style = _mapping(advanced.get("document_number")).get("style")
    return "doan" if style == "doan" else "nd30"


def _kinh_gui_state(key: str, advanced: dict[str, Any], *, conditional: bool) -> str:
    """Return "required", "optional" or "absent" for the Kính gửi block."""
    conditions = _mapping(_mapping(advanced.get("conditions")).get("kinh_gui_required"))
    rules = conditions.get("when_any")
    if not isinstance(rules, list):
        rules = [
            {"document_type": "cong_van"},
            {"document_type_in": ["to_trinh", "bao_cao"], "sent_to": "superior"},
        ]
    state = "absent"
    for rule in rules:
        data = _mapping(rule)
        if data.get("document_type") == key:
            return "required"
        in_types = data.get("document_type_in")
        if isinstance(in_types, list) and key in in_types:
            state = "optional"
    if state == "absent" and not conditional:
        return "optional"
    return state


def build_plan(
    key: str,
    org_constants: dict[str, str] | None,
    *,
    core: dict[str, Any] | None = None,
    advanced: dict[str, Any] | None = None,
    document_types: dict[str, Any] | None = None,
) -> Plan:
    core = core or {}
    advanced = advanced or {}
    resolved = resolve_document_type(document_types or {}, key)
    consts = clean_org_constants(org_constants)
    layout = _mapping(advanced.get("layout"))
    plan = Plan(resolved=resolved)
    fields: dict[str, FieldSpec] = {}

    def add_field(spec: FieldSpec) -> None:
        fields.setdefault(spec.key, spec)

    plan.page_number = bool(_mapping(advanced.get("page_rules")).get("page_number"))

    for section in resolved.sections:
        block = _section_block(
            section,
            resolved=resolved,
            consts=consts,
            core=core,
            advanced=advanced,
            layout=layout,
            add_field=add_field,
        )
        if block is None:
            continue
        if isinstance(block, ParaBlock) and block.items and block.items[0].role == "ten_loai":
            block.space_before_one_line = (
                _mapping(layout.get("title")).get("space_before") == "one_blank_line"
            )
        plan.blocks.append(block)
    plan.fields = list(fields.values())
    return plan


def _section_block(
    section: Any,
    *,
    resolved: ResolvedType,
    consts: dict[str, str],
    core: dict[str, Any],
    advanced: dict[str, Any],
    layout: dict[str, Any],
    add_field: Any,
) -> HeaderBlock | FooterBlock | ParaBlock | None:
    spec = {"block": section} if isinstance(section, str) else _mapping(section)
    name = spec.get("block")
    if name == "header":
        return _header_block(
            resolved, consts, core, layout, add_field, _number_style(advanced)
        )
    if name == "footer":
        return _footer_block(resolved, consts, layout, add_field)
    if name == "address_footer":
        return _address_block(consts, add_field)
    if name == "recipients_top":
        return _recipients_block(resolved, spec, advanced, layout, add_field)
    if "fixed" in spec:
        return ParaBlock([ParaItem(str(spec.get("style") or "ten_loai"), str(spec["fixed"]))])
    slot = spec.get("slot")
    if isinstance(slot, str):
        return _slot_block(slot, spec, resolved, add_field)
    auto = spec.get("auto")
    if isinstance(auto, str):
        return _auto_block(auto, spec, add_field)
    return None


def _header_block(
    resolved: ResolvedType,
    consts: dict[str, str],
    core: dict[str, Any],
    layout: dict[str, Any],
    add_field: Any,
    number_style: str = "nd30",
) -> HeaderBlock:
    header_layout = _mapping(layout.get("header"))
    rows = header_layout.get("rows")
    if not (isinstance(rows, list) and rows):
        rows = DEFAULT_HEADER_ROWS
    styles = _mapping(core.get("styles"))
    plan_rows: list[list[list[ParaItem]]] = []
    for row in rows:
        cells: list[list[ParaItem]] = []
        for cell in row if isinstance(row, list) else []:
            items: list[ParaItem] = []
            for raw_name in cell if isinstance(cell, list) else []:
                item = _header_item(
                    str(raw_name).rstrip("?*"), resolved, consts, styles, add_field, number_style
                )
                if item is not None:
                    items.append(item)
            cells.append(items)
        plan_rows.append(cells)
    return HeaderBlock(plan_rows, columns=header_layout.get("columns"))


def _header_item(
    name: str,
    resolved: ResolvedType,
    consts: dict[str, str],
    styles: dict[str, Any],
    add_field: Any,
    number_style: str = "nd30",
) -> ParaItem | None:
    if name == "co_quan_chu_quan":
        if _is_true(consts.get("no_parent_agency")):
            return None
        return ParaItem(name, consts.get("governing_org", GOVERNING_PLACEHOLDER))
    if name == "co_quan_ban_hanh":
        return ParaItem(name, consts.get("issuing_org", ISSUING_PLACEHOLDER))
    if name in {"quoc_hieu", "tieu_ngu"}:
        fixed = _mapping(styles.get(name)).get("fixed_text")
        return ParaItem(name, str(fixed) if fixed else DEFAULT_FIXED_TEXT[name])
    if name == "so_ky_hieu":
        abbr = resolved.abbr
        typed = bool(abbr) and resolved.kind != "cong_van"
        if number_style == "doan":
            example = f"05-{abbr}/ĐTN" if typed else "05-CV/ĐTN"
            rule = f"so_ky_hieu_doan:{abbr or ''}" if typed else "so_ky_hieu_doan:"
            hint = (
                f"Ví dụ: {example} hoặc 03-{abbr if typed else 'CV'}/ĐTN-BTC. Số nhỏ hơn 10 ghi "
                "thêm số 0 phía trước; số, loại văn bản và đơn vị cách nhau bằng “-” và “/”."
            )
        else:
            example = f"12/{abbr}-ĐHKHTN" if typed else "12/ĐHKHTN-PĐT"
            rule = f"so_ky_hieu:{abbr or ''}" if typed else "so_ky_hieu:"
            hint = (
                f"Ví dụ: {example}. Số nhỏ hơn 10 ghi thêm số 0 phía trước (01, 02…); "
                "có thể để trống số: …/" + (f"{abbr}-" if typed else "") + "ĐHKHTN."
            )
        add_field(FieldSpec("so_ky_hieu", "Số, ký hiệu", format=rule, instruction=hint))
        return ParaItem(name, "Số: {{so_ky_hieu}}")
    if name == "trich_yeu_cong_van":
        if resolved.kind != "cong_van":
            return None
        add_field(
            FieldSpec(
                "trich_yeu_cong_van",
                "Trích yếu công văn",
                required=True,
                min_length=10,
                instruction="Một câu ngắn gọn nêu nội dung chủ yếu; hệ thống tự thêm “V/v”.",
            )
        )
        return ParaItem(name, "V/v {{trich_yeu_cong_van}}")
    if name == "dia_danh_ngay":
        place = consts.get("place")
        if place:
            text = f"{place}, {{{{ngay_ban_hanh}}}}"
        else:
            text = "{{dia_danh}}, {{ngay_ban_hanh}}"
            add_field(FieldSpec("dia_danh", "Địa danh"))
        add_field(
            FieldSpec(
                "ngay_ban_hanh",
                "Ngày ban hành",
                FieldType.DATE,
                format="vn_long_date",
                instruction="In dạng “ngày 05 tháng 3 năm 2026” (ngày < 10, tháng 1–2 thêm số 0).",
            )
        )
        return ParaItem(name, text)
    return None


def _footer_block(
    resolved: ResolvedType, consts: dict[str, str], layout: dict[str, Any], add_field: Any
) -> FooterBlock:
    footer_layout = _mapping(layout.get("footer"))
    defaults = resolved.noi_nhan_defaults
    add_field(
        FieldSpec(
            "noi_nhan",
            "Nơi nhận",
            FieldType.LONG_TEXT,
            format="noi_nhan",
            instruction=(
                "Mỗi nơi nhận một dòng, đầu dòng “- ”, cuối dòng “;”, dòng cuối ghi "
                "“- Lưu: VT, …” và kết thúc bằng “.”."
                + (f" Gợi ý: {defaults[0]}" if defaults else "")
            ),
        )
    )
    add_field(FieldSpec("ho_ten", "Họ tên người ký", instruction="Không ghi học hàm, học vị."))
    left = [
        ParaItem("noi_nhan_label", "Nơi nhận:"),
        ParaItem("noi_nhan_item", "{{noi_nhan}}", mode="each"),
    ]
    right: list[ParaItem] = []
    authority = consts.get("signer_authority", "").upper()
    if authority in SIGNER_AUTHORITIES:
        right.append(ParaItem("quyen_han", authority))
    right.append(ParaItem("chuc_vu", consts.get("signer_title", SIGNER_PLACEHOLDER)))
    right.append(ParaItem("ho_ten", "{{ho_ten}}"))
    lines = footer_layout.get("signature_space_lines")
    return FooterBlock(
        left,
        right,
        columns=footer_layout.get("columns"),
        signature_lines=int(lines) if isinstance(lines, (int, float)) and lines >= 0 else 4,
    )


def _address_block(consts: dict[str, str], add_field: Any) -> ParaBlock:
    address = consts.get("address")
    if address:
        return ParaBlock([ParaItem("dia_chi_co_quan", address)])
    add_field(FieldSpec("dia_chi_co_quan", "Địa chỉ cơ quan"))
    return ParaBlock([ParaItem("dia_chi_co_quan", "{{dia_chi_co_quan}}", mode="drop")])


def _recipients_block(
    resolved: ResolvedType,
    spec: dict[str, Any],
    advanced: dict[str, Any],
    layout: dict[str, Any],
    add_field: Any,
) -> ParaBlock | None:
    state = _kinh_gui_state(
        resolved.key, advanced, conditional=spec.get("condition") == "kinh_gui_required"
    )
    if state == "absent":
        return None
    add_field(
        FieldSpec(
            "kinh_gui",
            "Kính gửi",
            FieldType.LONG_TEXT,
            required=state == "required",
            format="kinh_gui",
            instruction=(
                "Một nơi nhận: ghi cùng dòng. Nhiều nơi nhận: mỗi nơi một dòng, "
                "đầu dòng “- ”, cuối dòng “;”, dòng cuối kết thúc bằng “.”."
            ),
        )
    )
    indent = _mapping(layout.get("recipients_top")).get("indent_left")
    return ParaBlock(
        [
            ParaItem(
                "kinh_gui",
                "Kính gửi: {{kinh_gui}}",
                mode="label",
                left_indent_mm=float(indent) if isinstance(indent, (int, float)) else None,
            )
        ]
    )


def _slot_block(
    slot: str, spec: dict[str, Any], resolved: ResolvedType, add_field: Any
) -> ParaBlock:
    role = str(spec.get("style") or "body")
    if slot == "ten_loai":
        return ParaBlock([ParaItem(role, resolved.ten_loai)])
    if slot == "trich_yeu":
        prefix = spec.get("prefix")
        if not isinstance(prefix, str):
            prefix = "Về việc " if resolved.key == "to_trinh" else ""
        add_field(
            FieldSpec(
                "trich_yeu",
                "Trích yếu",
                required=True,
                min_length=10,
                instruction="Một câu ngắn gọn hoặc cụm từ nêu khái quát nội dung chủ yếu.",
            )
        )
        return ParaBlock([ParaItem(role, f"{prefix}{{{{trich_yeu}}}}")])
    if slot == "tham_quyen_ban_hanh":
        add_field(
            FieldSpec(
                "tham_quyen_ban_hanh",
                "Thẩm quyền ban hành",
                required=True,
                format="uppercase",
                instruction="Viết hoa, ví dụ: HIỆU TRƯỞNG TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN.",
            )
        )
        return ParaBlock([ParaItem(role, "{{tham_quyen_ban_hanh}}")])
    if slot == "can_cu":
        prefix = str(spec.get("item_prefix") or "Căn cứ ")
        add_field(
            FieldSpec(
                "can_cu",
                "Căn cứ",
                FieldType.LONG_TEXT,
                required=True,
                format="can_cu",
                instruction=(
                    "Mỗi căn cứ một dòng, không gõ chữ “Căn cứ”; cuối mỗi dòng “;”, dòng cuối “.”."
                ),
            )
        )
        return ParaBlock([ParaItem(role, f"{prefix}{{{{can_cu}}}}", mode="each")])
    if slot == "theo_de_nghi":
        prefix = str(spec.get("item_prefix") or "Theo đề nghị của ")
        add_field(
            FieldSpec(
                "theo_de_nghi",
                "Theo đề nghị của",
                required=not spec.get("optional"),
                format="ends:.",
                instruction="Không gõ cụm “Theo đề nghị của”; kết thúc bằng dấu chấm.",
            )
        )
        return ParaBlock([ParaItem(role, f"{prefix}{{{{theo_de_nghi}}}}", mode="drop")])
    if slot == "noi_dung":
        return _content_block(resolved, add_field)
    if slot == "tieu_de":
        add_field(FieldSpec("tieu_de", "Tiêu đề phụ lục", required=True))
        return ParaBlock([ParaItem(role, "{{tieu_de}}")])
    add_field(FieldSpec(slot, SLOT_LABELS.get(slot, slot.replace("_", " ").capitalize())))
    return ParaBlock([ParaItem(role, "{{" + slot + "}}")])


def _content_block(resolved: ResolvedType, add_field: Any) -> ParaBlock:
    if resolved.key == "to_trinh":
        add_field(
            FieldSpec("noi_dung_de_xuat", "Nội dung đề xuất", FieldType.LONG_TEXT, True, 20)
        )
        add_field(
            FieldSpec("kinh_phi_du_kien", "Kinh phí dự kiến", FieldType.MONEY, currency="VND")
        )
        return ParaBlock(
            [
                ParaItem("body", "Nội dung đề xuất:"),
                ParaItem("body", "{{noi_dung_de_xuat}}", block_indent=True),
                ParaItem("body", "Kinh phí dự kiến: {{kinh_phi_du_kien}}", mode="drop"),
            ]
        )
    add_field(FieldSpec("noi_dung", "Nội dung", FieldType.LONG_TEXT, True, 20))
    return ParaBlock([ParaItem("body", "{{noi_dung}}", mode="each")])


def _auto_block(auto: str, spec: dict[str, Any], add_field: Any) -> ParaBlock:
    role = str(spec.get("style") or "body")
    if auto == "so_thu_tu":
        add_field(
            FieldSpec(
                "so_thu_tu",
                "Số thứ tự phụ lục",
                instruction="Số La Mã (I, II…) nếu có từ 2 phụ lục; để trống nếu chỉ có một.",
            )
        )
        return ParaBlock([ParaItem(role, "Phụ lục {{so_thu_tu}}")])
    add_field(
        FieldSpec(
            "chi_dan",
            "Chỉ dẫn phụ lục",
            instruction=(
                "Ví dụ: Quyết định số 12/QĐ-ĐHKHTN ngày 05 tháng 03 năm 2026 của Hiệu trưởng."
            ),
        )
    )
    return ParaBlock([ParaItem(role, "(Kèm theo {{chi_dan}})")])


def default_document_types() -> dict[str, Any]:
    """Skeleton registry for a preset that does not extend another one (all 15 ND30 types)."""
    return {
        "quyet_dinh": {},
        "cong_van": {},
        "phu_luc": {},
        NAMED_KIND: {"variants": {key: {} for key in DEFAULT_VARIANTS}},
    }
