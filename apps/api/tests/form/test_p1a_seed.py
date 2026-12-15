from app.core.seed import SEED_TEMPLATE_ORG_CONSTANTS, load_preset_example_yaml
from app.modules.templates.preset_skeletons import (
    CANONICAL_ORDER,
    DEFAULT_NOI_NHAN,
    DEFAULT_VARIANTS,
    build_plan,
    default_document_types,
    preset_type_keys,
    resolve_document_type,
)

MAU_14 = {
    "thong_cao": ("THÔNG CÁO", "TC"),
    "giay_uy_quyen": ("GIẤY ỦY QUYỀN", "GUQ"),
    "phieu_gui": ("PHIẾU GỬI", "PG"),
    "phieu_chuyen": ("PHIẾU CHUYỂN", "PC"),
    "phieu_bao": ("PHIẾU BÁO", "PB"),
}


def test_seed_org_constants_define_signer_title() -> None:
    assert SEED_TEMPLATE_ORG_CONSTANTS["signer_title"] == "HIỆU TRƯỞNG"


def test_seed_draft_trich_yeu_has_no_duplicate_prefix() -> None:
    import inspect

    import app.core.seed as seed

    source = inspect.getsource(seed)
    assert "Về việc phê duyệt" not in source


def test_fallback_skeleton_includes_five_mau_14_types_in_canonical_order() -> None:
    for key, value in MAU_14.items():
        assert DEFAULT_VARIANTS[key] == value
    keys = preset_type_keys(default_document_types())
    assert keys == list(CANONICAL_ORDER)
    assert len(keys) == 20
    assert keys[keys.index("to_trinh") + 1 : keys.index("cong_van")] == list(MAU_14)
    types = default_document_types()
    thong_bao = resolve_document_type(types, "thong_bao")
    thong_cao = resolve_document_type(types, "thong_cao")
    assert (thong_cao.ten_loai, thong_cao.abbr) == ("THÔNG CÁO", "TC")
    assert thong_cao.kind == thong_bao.kind
    assert thong_cao.sections == thong_bao.sections


def test_noi_nhan_suggestion_keeps_the_leading_dash() -> None:
    assert DEFAULT_NOI_NHAN == {
        "quyet_dinh": ["- Như Điều ...;"],
        "cong_van": ["- Như trên;"],
    }
    types = default_document_types()
    for key, snippet in (
        ("quyet_dinh", "Gợi ý: - Như Điều ...;"),
        ("cong_van", "Gợi ý: - Như trên;"),
    ):
        instruction = build_plan(key, {}, document_types=types).field_map()["noi_nhan"].instruction
        assert instruction is not None
        assert snippet in instruction
        assert "Gợi ý: Như" not in instruction


def test_example_yaml_matches_skeleton_types_and_noi_nhan_dashes() -> None:
    preset = load_preset_example_yaml()
    assert preset_type_keys(preset["document_types"]) == list(CANONICAL_ORDER)
    variants = preset["document_types"]["van_ban_co_ten_loai"]["variants"]
    for key, (ten_loai, abbr) in MAU_14.items():
        assert variants[key]["ten_loai"] == ten_loai
        assert str(variants[key]["abbr"]) == abbr
    assert preset["document_types"]["quyet_dinh"]["noi_nhan_defaults"] == ["- Như Điều ...;"]
    assert preset["document_types"]["cong_van"]["noi_nhan_defaults"] == ["- Như trên;"]
    assert variants["to_trinh"]["noi_nhan_defaults"] == ["- Như trên;"]
    assert variants["bao_cao"]["noi_nhan_defaults"] == ["- Như trên;"]
