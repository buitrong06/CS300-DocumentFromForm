from collections.abc import Iterator
from typing import Any, Literal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.schema import CreateSchema, DropSchema

from app.core.config import Settings, get_settings
from app.core.db import Base, get_db
from app.core.models import User
from app.main import app


@pytest.fixture
def auth_sessions() -> Iterator[sessionmaker[Session]]:
    schema = f"auth_test_{uuid4().hex}"
    engine = create_engine(
        get_settings().database_url,
        connect_args={"options": f"-csearch_path={schema}", "connect_timeout": 3},
    )
    with engine.begin() as connection:
        connection.execute(CreateSchema(schema))
        Base.metadata.create_all(connection)
    try:
        yield sessionmaker(engine, autoflush=False, expire_on_commit=False)
    finally:
        with engine.begin() as connection:
            connection.execute(DropSchema(schema, cascade=True))
        engine.dispose()


@pytest.fixture
def seeded_users(auth_sessions: sessionmaker[Session]) -> dict[str, User]:
    with auth_sessions.begin() as db:
        dev_user = User(
            firebase_uid="dev-user-001",
            email="dev@example.com",
            display_name="Dev User",
            is_active=True,
        )
        member_a = User(
            firebase_uid="dev-user-002",
            email="member-a@example.com",
            display_name="Member A",
            is_active=True,
        )
        inactive = User(
            firebase_uid="inactive-user",
            email="inactive@example.com",
            display_name="Inactive User",
            is_active=False,
        )
        db.add_all([dev_user, member_a, inactive])
        db.flush()
        return {
            "dev-user-001": dev_user,
            "dev-user-002": member_a,
            "inactive-user": inactive,
        }


def _client_for(
    auth_sessions: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
    *,
    auth_dev_bypass: bool,
    app_env: Literal["development", "test", "production"] = "development",
) -> TestClient:
    def test_db() -> Iterator[Session]:
        with auth_sessions() as db:
            yield db

    def test_settings() -> Settings:
        return Settings(auth_dev_bypass=auth_dev_bypass, app_env=app_env)

    overrides: dict[Any, Any] = app.dependency_overrides
    monkeypatch.setitem(overrides, get_db, test_db)
    monkeypatch.setitem(overrides, get_settings, test_settings)
    return TestClient(app)


def test_auth_me_defaults_and_switches_dev_persona(
    auth_sessions: sessionmaker[Session],
    seeded_users: dict[str, User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with _client_for(auth_sessions, monkeypatch, auth_dev_bypass=True) as client:
        default_res = client.get("/api/auth/me")
        assert default_res.status_code == 200
        assert default_res.json() == {
            "id": seeded_users["dev-user-001"].id,
            "firebase_uid": "dev-user-001",
            "email": "dev@example.com",
            "display_name": "Dev User",
            "auth_mode": "dev_bypass",
        }

        persona_res = client.get(
            "/api/auth/me",
            headers={"Authorization": "Bearer dev:dev-user-002"},
        )
        assert persona_res.status_code == 200
        assert persona_res.json() == {
            "id": seeded_users["dev-user-002"].id,
            "firebase_uid": "dev-user-002",
            "email": "member-a@example.com",
            "display_name": "Member A",
            "auth_mode": "dev_bypass",
        }
    app.dependency_overrides.clear()


def test_auth_me_rejects_inactive_user_and_malformed_token(
    auth_sessions: sessionmaker[Session],
    seeded_users: dict[str, User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with _client_for(auth_sessions, monkeypatch, auth_dev_bypass=True) as client:
        inactive_res = client.get(
            "/api/auth/me",
            headers={"Authorization": "Bearer dev:inactive-user"},
        )
        assert inactive_res.status_code == 403

        malformed_res = client.get(
            "/api/auth/me",
            headers={"Authorization": "Bearer bad-token"},
        )
        assert malformed_res.status_code == 401
    app.dependency_overrides.clear()


def test_dev_personas_lists_active_users_and_hides_outside_development(
    auth_sessions: sessionmaker[Session],
    seeded_users: dict[str, User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with _client_for(auth_sessions, monkeypatch, auth_dev_bypass=True) as client:
        res = client.get("/api/auth/dev-personas")
        assert res.status_code == 200
        uids = [item["firebase_uid"] for item in res.json()]
        assert uids == ["dev-user-001", "dev-user-002"]
        assert "inactive-user" not in uids
    app.dependency_overrides.clear()

    with _client_for(auth_sessions, monkeypatch, auth_dev_bypass=False) as client:
        hidden_res = client.get("/api/auth/dev-personas")
        assert hidden_res.status_code == 404
    app.dependency_overrides.clear()

    with _client_for(
        auth_sessions, monkeypatch, auth_dev_bypass=True, app_env="test"
    ) as client:
        hidden_env = client.get("/api/auth/dev-personas")
        assert hidden_env.status_code == 404
    app.dependency_overrides.clear()
