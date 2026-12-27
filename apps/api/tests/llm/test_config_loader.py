from __future__ import annotations

from pathlib import Path

import pytest

from app.modules.llm.config_loader import LLMConfigRegistry
from app.modules.llm.schemas import SemanticCriterionTask


def _sample_task(value: str = "Nội dung {{ngay_ky}} {broken} giá $100") -> SemanticCriterionTask:
    return SemanticCriterionTask(
        field_key="noi_dung",
        label="Nội dung đề xuất",
        criterion_id="c1",
        criterion="Nêu rõ mục tiêu thực hiện.",
        value=value,
    )


def test_loads_default_yaml_configs() -> None:
    registry = LLMConfigRegistry()
    prompt_cfg = registry.get_semantic_prompt()
    guard_cfg = registry.get_injection_guard()
    terms_cfg = registry.get_inappropriate_terms()

    assert prompt_cfg.id == "semantic_verify"
    assert "$items_json" in prompt_cfg.user_template
    assert guard_cfg.id == "injection_guard"
    assert guard_cfg.decision_guard.block_threshold == 0.80
    assert terms_cfg.id == "inappropriate_terms"
    assert isinstance(terms_cfg.terms, list)


def test_default_prompt_distinguishes_appendix_references_from_attachment_existence() -> None:
    task = _sample_task("Danh sách chi tiết có đính kèm ở file riêng.").model_copy(
        update={
            "criterion_id": "chi_dan_phu_luc",
            "criterion": "Văn bản có phụ lục kèm theo thì phải có chỉ dẫn về phụ lục đó.",
        }
    )
    prompt = LLMConfigRegistry().render_semantic_prompt(
        provider="gemini", tasks=[task], sanitized_values={}
    )

    instruction = prompt.system_instruction
    assert "Không đưa ra kết luận về sự tồn tại hoặc nội dung của tệp đính kèm" in instruction
    assert '"có đính kèm ở file riêng", trả về "warning"' in instruction
    assert "tên, số, ký hiệu hoặc mô tả đủ để nhận diện phụ lục" in instruction
    assert "không bỏ sót mục nào" in instruction
    assert "Có đúng 1 mục trong danh sách <DATA>" in prompt.user_prompt


def test_renders_safely_with_markers_braces_and_dollars() -> None:
    registry = LLMConfigRegistry()
    task = _sample_task()

    rendered_gemini = registry.render_semantic_prompt(
        provider="gemini",
        tasks=[task],
        sanitized_values={"noi_dung": task.value},
    )
    rendered_ollama = registry.render_semantic_prompt(
        provider="ollama",
        tasks=[task],
        sanitized_values={"noi_dung": task.value},
    )

    assert "{{ngay_ky}}" in rendered_gemini.user_prompt
    assert "{broken}" in rendered_gemini.user_prompt
    assert "$100" in rendered_gemini.user_prompt
    assert "<DATA>" in rendered_gemini.user_prompt
    assert "Chỉ xuất duy nhất JSON hợp lệ" not in rendered_gemini.system_instruction
    assert "Chỉ xuất duy nhất JSON hợp lệ" in rendered_ollama.system_instruction


def test_overrides_configs_dir_and_explicit_terms_file(tmp_path: Path) -> None:
    custom_dir = tmp_path / "configs"
    custom_dir.mkdir()
    (custom_dir / "semantic_verify.yaml").write_text(
        "\n".join(
            [
                "id: semantic_verify",
                'version: "2.0.0"',
                "system_instruction: Custom system instruction",
                'user_template: "Check: $items_json"',
            ]
        ),
        encoding="utf-8",
    )
    explicit_terms = tmp_path / "org_terms.yaml"
    explicit_terms.write_text(
        "\n".join(
            [
                "id: inappropriate_terms",
                'version: "3.1.0"',
                "terms:",
                '  - "từ cấm thử nghiệm"',
            ]
        ),
        encoding="utf-8",
    )

    registry = LLMConfigRegistry(
        configs_dir=custom_dir,
        inappropriate_terms_file=explicit_terms,
    )
    assert registry.get_semantic_prompt().version == "2.0.0"
    assert registry.get_inappropriate_terms().version == "3.1.0"
    assert registry.get_inappropriate_terms().terms == ["từ cấm thử nghiệm"]


def test_rejects_template_missing_items_placeholder(tmp_path: Path) -> None:
    (tmp_path / "semantic_verify.yaml").write_text(
        "\n".join(
            [
                "id: semantic_verify",
                'version: "1.0.0"',
                "system_instruction: Hello",
                'user_template: "Missing placeholder"',
            ]
        ),
        encoding="utf-8",
    )
    registry = LLMConfigRegistry(configs_dir=tmp_path)
    with pytest.raises(ValueError, match=r"\$items_json"):
        registry.get_semantic_prompt()


def test_missing_explicit_terms_file_raises_clear_error(tmp_path: Path) -> None:
    registry = LLMConfigRegistry(inappropriate_terms_file=tmp_path / "missing.yaml")
    with pytest.raises(ValueError, match="does not exist"):
        registry.get_inappropriate_terms()
