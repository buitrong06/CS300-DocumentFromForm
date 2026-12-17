from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_config_parents = Path(__file__).resolve().parents
REPO_ROOT = _config_parents[4] if len(_config_parents) > 4 else _config_parents[2]


class Settings(BaseSettings):
    """Application settings loaded from environment variables and .env."""

    model_config = SettingsConfigDict(
        env_file=(REPO_ROOT / ".env", ".env"),  # path to .env
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: Literal["development", "test", "production"] = "development"
    app_port: int = 8000
    frontend_origin: str = "http://localhost:5173"

    database_url: str = "postgresql+psycopg://postgres:postgres@127.0.0.1:5432/docfill"

    auth_dev_bypass: bool = True
    auth_dev_user_email: str = "dev@example.com"
    firebase_project_id: str = ""

    storage_backend: Literal["local", "r2", "gcs"] = "local"
    storage_local_dir: str = "./storage"
    r2_endpoint: str = ""
    r2_bucket: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    gcs_bucket: str = ""
    libreoffice_binary: str = "libreoffice"
    # Optional Gotenberg-compatible service (DEC-022); empty runs LibreOffice on this host.
    render_service_url: str = ""
    render_timeout_seconds: int = 60
    render_work_dir: str = str(REPO_ROOT / "tmp" / "render")
    # Library previews: PDF page 1 -> PNG via poppler's pdftoppm (same install as LibreOffice).
    preview_pdftoppm_binary: str = "pdftoppm"
    preview_image_width: int = 640

    llm_enabled: bool = False
    llm_base_url: str = "http://127.0.0.1:11434"
    llm_model: str = "qwen2.5:7b"

    @model_validator(mode="after")
    def validate_dev_bypass_guard(self) -> "Settings":
        """Prevent accidental dev auth bypass, missing Firebase project, or incomplete R2 config."""
        if self.app_env == "production":
            if self.auth_dev_bypass:
                raise ValueError("AUTH_DEV_BYPASS must be false when APP_ENV=production")
            if not self.firebase_project_id.strip():
                raise ValueError("FIREBASE_PROJECT_ID must be set when APP_ENV=production")
        if self.storage_backend == "r2":
            missing = [
                name
                for name, value in (
                    ("R2_ENDPOINT", self.r2_endpoint),
                    ("R2_BUCKET", self.r2_bucket),
                    ("R2_ACCESS_KEY_ID", self.r2_access_key_id),
                    ("R2_SECRET_ACCESS_KEY", self.r2_secret_access_key),
                )
                if not value.strip()
            ]
            if missing:
                joined = ", ".join(missing)
                raise ValueError(
                    f"{joined} must be set when STORAGE_BACKEND=r2"
                )
        if self.storage_backend == "gcs" and not self.gcs_bucket.strip():
            raise ValueError("GCS_BUCKET must be set when STORAGE_BACKEND=gcs")
        return self


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
