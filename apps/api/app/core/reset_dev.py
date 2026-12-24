from __future__ import annotations

import shutil
from pathlib import Path
from urllib.parse import urlparse

from alembic.config import Config
from sqlalchemy import create_engine, text

from alembic import command
from app.core.config import Settings, get_settings
from app.core.db import SessionLocal
from app.core.demo_seed import seed_demo_data
from app.core.seed import seed_baseline_data

LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost"})
API_ROOT = Path(__file__).resolve().parents[2]


class ResetRefused(RuntimeError):
    """Raised when reset_dev is asked to touch a non-local or non-development database."""


def database_host(database_url: str) -> str:
    parsed = urlparse(database_url)
    return (parsed.hostname or "").lower()


def assert_reset_allowed(settings: Settings) -> None:
    if settings.app_env != "development":
        raise ResetRefused("reset_dev runs only when APP_ENV=development")
    host = database_host(settings.database_url)
    if host not in LOCAL_HOSTS:
        raise ResetRefused("reset_dev runs only against a local database host")


def _alembic_config() -> Config:
    config = Config(str(API_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(API_ROOT / "alembic"))
    return config


def _storage_dir(settings: Settings) -> Path:
    storage_dir = Path(settings.storage_local_dir)
    if not storage_dir.is_absolute():
        storage_dir = API_ROOT / storage_dir
    return storage_dir


def reset_dev(settings: Settings | None = None) -> None:
    resolved = settings or get_settings()
    assert_reset_allowed(resolved)
    engine = create_engine(resolved.database_url)
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))
        connection.execute(text("GRANT ALL ON SCHEMA public TO CURRENT_USER"))
        connection.execute(text("GRANT ALL ON SCHEMA public TO public"))
    engine.dispose()
    command.upgrade(_alembic_config(), "head")
    storage_dir = _storage_dir(resolved)
    if storage_dir.exists():
        shutil.rmtree(storage_dir)
    storage_dir.mkdir(parents=True, exist_ok=True)
    with SessionLocal() as session:
        seed_baseline_data(session)
        seed_demo_data(session)


def main() -> None:
    try:
        reset_dev()
    except ResetRefused as exc:
        raise SystemExit(str(exc)) from exc
    print("Reset local development database and storage, then seeded baseline + demo catalog.")


if __name__ == "__main__":
    main()
