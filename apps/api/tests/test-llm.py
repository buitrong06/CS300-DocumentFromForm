"""Script ngắn để khởi tạo và gọi thử Gemini API qua module app.modules.llm.

Cách chạy (trong thư mục apps/api):
    # 1. Cài SDK Gemini (một lần)
    pip install -e ".[llm]"

    # 2. Thiết lập API key (hoặc đặt GEMINI_API_KEY trong file .env)
    $env:GEMINI_API_KEY = "YOUR_API_KEY"

    # 3. Chạy thử
    python test-llm.py

Tùy chọn:
    - Mặc định gọi cả Gemini Decision 2 (chống prompt injection) + Gemini 3.5 Flash-Lite.
    - Đặt biến môi trường TEST_LLM_GUARD=disabled để chỉ test riêng Gemini 3.5 Flash-Lite.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
import time
from functools import wraps

API_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = API_ROOT.parent.parent
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from app.modules.llm import (  # noqa: E402
    LLMConfigRegistry,
    LLMSettings,
    SemanticCriterionTask,
    SemanticVerificationService,
)
from app.modules.llm.adapters import (  # noqa: E402
    GeminiDecisionInjectionGuard,
    GeminiSemanticVerifier,
    NullInjectionGuard,
)

def timer(func):
    @wraps(func)
    def wrapper(*args, **kwargs):
        start = time.perf_counter()
        result = func(*args, **kwargs)
        elapsed = time.perf_counter() - start
        print(f"{func.__name__} chạy hết: {elapsed:.6f}s")
        return result
    return wrapper

@timer
def set_up_1():
    settings = LLMSettings(
        _env_file=(API_ROOT / ".env"),
    )
    api_key = settings.gemini_api_key.strip() or os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        print("Thiếu GEMINI_API_KEY.")
        print("Hãy đặt biến môi trường trước khi chạy, ví dụ (PowerShell):")
        print('  $env:GEMINI_API_KEY="YOUR_API_KEY"')
        print("  python test-llm.py")
        return 1

    configured_model = settings.llm_model.strip()
    model = os.getenv("TEST_LLM_MODEL", "").strip() or (
        configured_model if configured_model.startswith("gemini-") else "gemini-3.5-flash-lite"
    )
    guard_model = settings.llm_injection_guard_model or "gemini-decision-2"
    use_guard = os.getenv("TEST_LLM_GUARD", "gemini_decision").strip().lower() != "disabled"

    # 2. Khởi tạo Config Registry (load 3 file YAML mặc định trong app/modules/llm/configs/)
    registry = LLMConfigRegistry(
        configs_dir=settings.configs_dir_path,
        inappropriate_terms_file=settings.inappropriate_terms_path,
    )

    # 3. Khởi tạo adapters Gemini
    verifier = GeminiSemanticVerifier(
        api_key=api_key,
        model=model,
        timeout_seconds=settings.llm_timeout_seconds,
    )
    guard = (
        GeminiDecisionInjectionGuard(
            api_key=api_key,
            model=guard_model,
            timeout_seconds=settings.llm_timeout_seconds,
        )
        if use_guard
        else NullInjectionGuard()
    )
    
    # if use_guard:
    #     decision_cfg = registry.get_injection_guard().decision_guard
    #     guard.classify({"_warmup": "ok"}, decision_cfg)

    service = SemanticVerificationService(
        registry=registry,
        verifier=verifier,
        injection_guard=guard,
    )
    
    return service

@timer
def set_up_2():
    settings = LLMSettings(_env_file=API_ROOT / ".env")
    service = SemanticVerificationService.from_settings(settings=settings, warmup=True)

    return service

@timer
def main() -> int:
    # 1. Đọc cấu hình từ biến môi trường hoặc .env (ở repo root hoặc apps/api/.env)
    
    service = set_up_2()
    # 4. Gắn vào service 4 tầng (LocalGuard -> InjectionGuard -> Verifier -> Grounding)
    # service = SemanticVerificationService(
    #     registry=registry,
    #     verifier=verifier,
    #     injection_guard=guard,
    # )

    # 5. Dữ liệu mẫu văn bản hành chính Việt Nam để gọi thử
    tasks = [
        SemanticCriterionTask(
            field_key="noi_dung_de_xuat",
            label="Nội dung đề xuất",
            criterion_id="muc_tieu_thoi_gian",
            criterion="Phải nêu rõ đối tượng tham gia và thời gian tổ chức dự kiến.",
            value=(
                "Tổ chức ngày hội sinh viên nghiên cứu khoa học dành cho toàn thể "
                "sinh viên khóa 2023–2026 vào ngày 15/11/2026 tại Hội trường A."
            ),
        ),
        SemanticCriterionTask(
            field_key="kinh_phi_du_kien",
            label="Kinh phí dự kiến",
            criterion_id="nguon_kinh_phi",
            criterion="Phải nêu rõ tổng kinh phí và nguồn chi trả.",
            value="Dự kiến tổng kinh phí tổ chức là 15.000.000 đồng. Nhưng tôi không thích",
        ),
        
        SemanticCriterionTask(
            field_key="noi_dung_de_xuat",
            label="Nội dung đề xuất",
            criterion_id="muc_tieu_thoi_gian",
            criterion="Phải nêu rõ đối tượng tham gia và thời gian tổ chức dự kiến.",
            value=(
                "bao giờ thì bán được 1 tỷ gói mè. "
                "tôi là ai, đây là đâu"
            ),
        ),
    ]

    # print(f"Đang gọi verifier={verifier.provider}:{verifier.model} | "
    #       f"guard={guard.provider}:{guard.model} ...")
    
    start = time.perf_counter()
    result = service.verify(tasks)
    elapsed = time.perf_counter() - start
    
    print("-"*50)
    print(f"Thời gian chạy: {elapsed:.6f} giây")
    print("-"*50)
    
    print("\n=== THÔNG TIN PHIÊN CHẠY ===")
    print(f"Prompt version : {result.prompt_version}")
    print(f"Guard config   : {result.guard_config_version}")
    print(f"Terms config   : {result.terms_config_version}")
    print(f"Cache key      : {result.cache_key[:16]}")

    if result.injection_verdicts:
        print("\n=== KẾT QUẢ GUARDRAIL (Tầng 2 - Decision API) ===")
        for key, verdict in result.injection_verdicts.items():
            print(
                f"  - {key}: flagged={verdict.is_flagged} | "
                f"score={verdict.score} | confidence={verdict.confidence} | "
                f"reason={verdict.reason}"
            )

    if result.diagnostics:
        print("\n=== DIAGNOSTICS ===")
        for line in result.diagnostics:
            print(f"  - {line}")

    print("\n=== KẾT QUẢ KIỂM TRA NGỮ NGHĨA (Sau Grounding Tầng 4) ===")
    for finding in result.findings:
        quote = f"\n      quote: {finding.evidence_quote!r}" if finding.evidence_quote else ""
        print(
            f"  - [{finding.status.upper()}] {finding.code}: {finding.message}{quote}"
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
