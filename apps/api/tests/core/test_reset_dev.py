import pytest

from app.core.config import Settings
from app.core.reset_dev import ResetRefused, assert_reset_allowed


def test_reset_refuses_production() -> None:
    settings = Settings(
        app_env="production",
        auth_dev_bypass=False,
        firebase_project_id="demo",
        database_url="postgresql+psycopg://postgres:postgres@127.0.0.1:5432/docfill",
    )
    with pytest.raises(ResetRefused, match="development"):
        assert_reset_allowed(settings)


def test_reset_refuses_remote_database_host() -> None:
    settings = Settings(
        app_env="development",
        database_url="postgresql+psycopg://postgres:postgres@db.example.com:5432/docfill",
    )
    with pytest.raises(ResetRefused, match="local"):
        assert_reset_allowed(settings)


def test_reset_allows_development_localhost() -> None:
    settings = Settings(
        app_env="development",
        database_url="postgresql+psycopg://postgres:postgres@localhost:5432/docfill",
    )
    assert_reset_allowed(settings)
