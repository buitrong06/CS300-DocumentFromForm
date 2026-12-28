from __future__ import annotations

import pytest

from app.core.models import TemplateField
from app.modules.validation.format_rules import describe_format, format_failure
from app.modules.validation.service import validate_field


@pytest.mark.parametrize(
    ("rule", "value", "ok"),
    [
        ("so_ky_hieu:QĐ", "05/QĐ-ĐHKHTN", True),
        ("so_ky_hieu:QĐ", "…/QĐ-ĐHKHTN", True),
        ("so_ky_hieu:QĐ", "/QĐ-ĐHKHTN", True),
        ("so_ky_hieu:QĐ", "5/QĐ-ĐHKHTN", False),
        ("so_ky_hieu:QĐ", "05/QĐ-đhkhtn", False),
        ("so_ky_hieu:", "12/ĐHKHTN-PĐT", True),
        ("so_ky_hieu:", "12/ĐHKHTN", False),
        ("so_ky_hieu_doan:KH", "05-KH/ĐTN", True),
        ("so_ky_hieu_doan:KH", "03-KH/ĐTN-BTC", True),
        ("so_ky_hieu_doan:KH", "5-KH/ĐTN", False),
        ("uppercase", "TIÊU ĐỀ", True),
        ("uppercase", "Tiêu đề", False),
        ("ends:.", "Kết thúc đúng.", True),
        ("ends:.", "Thiếu chấm", False),
        ("can_cu", "Luật A;\nNghị định B.", True),
        ("can_cu", "Căn cứ Luật A.", False),
        ("can_cu", "Luật A;\nNghị định B;", False),
        ("can_cu:semicolon_end", "Luật A;\nNghị định B;", True),
        ("kinh_gui", "Ban Giám hiệu", True),
        ("kinh_gui", "Kính gửi: Ban Giám hiệu", False),
        ("kinh_gui", "Ban Giám hiệu;", False),
        ("kinh_gui", "- Ban Giám hiệu;\n- Phòng Đào tạo.", True),
        ("kinh_gui", "• Ban Giám hiệu;\n• Phòng Đào tạo.", True),
        ("kinh_gui", "Ban Giám hiệu;\nPhòng Đào tạo.", False),
        ("noi_nhan", "- Như trên;\n- Lưu: VT, HC.", True),
        ("noi_nhan", "- Như trên;\n- Phòng HC.", False),
        ("noi_nhan:- Lưu: VT, {unit}.", "- Như trên;\n- Lưu: VT, ĐT.", True),
        ("noi_nhan:- Lưu: VT, {unit}.", "- Như trên;\n- Lưu: HC.", False),
    ],
)
def test_format_rules_check_vietnamese_admin_conventions(
    rule: str, value: str, ok: bool
) -> None:
    result = format_failure("Trường", value, rule)
    assert (result is None) is ok


def test_can_cu_switches_to_semicolon_end_when_theo_de_nghi_is_filled() -> None:
    can_cu = TemplateField(
        template_id=1,
        field_key="can_cu",
        label="Căn cứ",
        field_type="long_text",
        is_required=False,
        automatic_rules=[{"rule_type": "format", "value": "can_cu"}],
        semantic_criteria=[],
        choice_options=[],
    )
    theo_de_nghi = TemplateField(
        template_id=1,
        field_key="theo_de_nghi",
        label="Theo đề nghị",
        field_type="short_text",
        is_required=False,
        automatic_rules=[],
        semantic_criteria=[],
        choice_options=[],
    )
    values = {"can_cu": "Luật A;\nNghị định B;", "theo_de_nghi": "Trưởng phòng"}

    assert validate_field(can_cu, values["can_cu"], values, [can_cu, theo_de_nghi]) == []
    assert validate_field(can_cu, values["can_cu"], {"can_cu": values["can_cu"]}, [can_cu]) != []


def test_describe_format_handles_known_and_unknown_rules() -> None:
    assert "12/QĐ-ĐHKHTN" in (describe_format("so_ky_hieu:QĐ") or "")
    assert "03" in (describe_format("vn_long_date:all") or "")
    assert "tháng 1, 2" in (describe_format("vn_long_date:1,2") or "")
    assert "Lưu: VT" in (describe_format("noi_nhan:- Lưu: VT, {dv}.") or "")
    assert describe_format("unknown_rule") is None
    assert describe_format(None) is None
