from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from firebase_admin import auth as firebase_auth
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.schema import CreateSchema, DropSchema

from app.core.config import Settings, get_settings
from app.core.db import Base, get_db
from app.core.models import User
from app.main import app
from app.modules.auth import dependencies as auth_dependencies
from app.modules.auth import firebase_verifier
from app.modules.auth.firebase_verifier import FirebaseClaims, verify_firebase_id_token


@pytest.fixture
def auth_sessions() -> Iterator[sessionmaker[Session]]:
    schema = f"auth_fb_test_{uuid4().hex}"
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


def _firebase_client(
    auth_sessions: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
    *,
    project_id: str = "docfill-test-proj",
    auth_dev_bypass: bool = False,
) -> TestClient:
    def test_db() -> Iterator[Session]:
        with auth_sessions() as db:
            yield db

    def test_settings() -> Settings:
        return Settings(
            auth_dev_bypass=auth_dev_bypass,
            firebase_project_id=project_id,
        )

    overrides: dict[Any, Any] = app.dependency_overrides
    monkeypatch.setitem(overrides, get_db, test_db)
    monkeypatch.setitem(overrides, get_settings, test_settings)
    return TestClient(app)


def test_production_settings_guards() -> None:
    with pytest.raises(ValueError, match="AUTH_DEV_BYPASS"):
        Settings(app_env="production", auth_dev_bypass=True, firebase_project_id="proj-1")

    with pytest.raises(ValueError, match="FIREBASE_PROJECT_ID"):
        Settings(app_env="production", auth_dev_bypass=False, firebase_project_id="   ")

    valid = Settings(app_env="production", auth_dev_bypass=False, firebase_project_id="proj-1")
    assert valid.firebase_project_id == "proj-1"


def test_verify_firebase_id_token_maps_sdk_outcomes(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(firebase_verifier, "_get_firebase_app", lambda project_id: object())

    monkeypatch.setattr(
        firebase_auth,
        "verify_id_token",
        lambda token, app=None, **kwargs: {
            "uid": "fb-uid-123",
            "email": "alice@example.com",
            "name": "Alice Nguyen",
        },
    )
    claims = verify_firebase_id_token("valid.jwt.token", "docfill-test")
    assert claims == FirebaseClaims(
        firebase_uid="fb-uid-123",
        email="alice@example.com",
        display_name="Alice Nguyen",
    )

    def raise_expired(token: str, app: Any = None, **kwargs: Any) -> dict[str, Any]:
        raise firebase_auth.ExpiredIdTokenError("Token expired", cause=None)

    monkeypatch.setattr(firebase_auth, "verify_id_token", raise_expired)
    with pytest.raises(HTTPException) as expired_exc:
        verify_firebase_id_token("expired.jwt.token", "docfill-test")
    assert expired_exc.value.status_code == 401

    def raise_invalid(token: str, app: Any = None, **kwargs: Any) -> dict[str, Any]:
        raise firebase_auth.InvalidIdTokenError("Wrong audience")

    monkeypatch.setattr(firebase_auth, "verify_id_token", raise_invalid)
    with pytest.raises(HTTPException) as invalid_exc:
        verify_firebase_id_token("wrong-aud.jwt.token", "docfill-test")
    assert invalid_exc.value.status_code == 401

    def raise_cert_error(token: str, app: Any = None, **kwargs: Any) -> dict[str, Any]:
        raise firebase_auth.CertificateFetchError("JWKS unreachable", cause=None)

    monkeypatch.setattr(firebase_auth, "verify_id_token", raise_cert_error)
    with pytest.raises(HTTPException) as cert_exc:
        verify_firebase_id_token("any.jwt.token", "docfill-test")
    assert cert_exc.value.status_code == 503

    with pytest.raises(HTTPException) as unconfigured_exc:
        verify_firebase_id_token("any.jwt.token", "   ")
    assert unconfigured_exc.value.status_code == 503


def test_real_firebase_app_init_verifies_without_service_account_adc() -> None:
    with pytest.raises(HTTPException) as exc:
        verify_firebase_id_token("not-a-jwt", "docfill-no-adc-test")
    assert exc.value.status_code == 401


def test_firebase_sync_provisions_idempotently_and_unlocks_auth_me(
    auth_sessions: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fake_verify(token: str, project_id: str) -> FirebaseClaims:
        assert project_id == "docfill-test-proj"
        if token == "token-initial":
            return FirebaseClaims(
                firebase_uid="fb-new-001",
                email="new.user@example.com",
                display_name="",
            )
        if token == "token-with-profile":
            return FirebaseClaims(
                firebase_uid="fb-new-001",
                email="new.user@example.com",
                display_name="Nguyen Van A",
            )
        raise HTTPException(status_code=401, detail="Invalid token")

    monkeypatch.setattr(auth_dependencies, "verify_firebase_id_token", fake_verify)

    with _firebase_client(auth_sessions, monkeypatch) as client:
        before_sync = client.get(
            "/api/auth/me",
            headers={"Authorization": "Bearer token-initial"},
        )
        assert before_sync.status_code == 403

        first_sync = client.post(
            "/api/auth/sync",
            headers={"Authorization": "Bearer token-initial"},
        )
        assert first_sync.status_code == 200
        first_body = first_sync.json()
        assert first_body["firebase_uid"] == "fb-new-001"
        assert first_body["email"] == "new.user@example.com"
        assert first_body["display_name"] == "new.user"
        assert first_body["auth_mode"] == "firebase"

        second_sync = client.post(
            "/api/auth/sync",
            headers={"Authorization": "Bearer token-with-profile"},
            json={"display_name": "Nguyen Van A"},
        )
        assert second_sync.status_code == 200
        assert second_sync.json()["id"] == first_body["id"]
        assert second_sync.json()["display_name"] == "Nguyen Van A"

        me_res = client.get(
            "/api/auth/me",
            headers={"Authorization": "Bearer token-with-profile"},
        )
        assert me_res.status_code == 200
        assert me_res.json() == second_sync.json()

        with auth_sessions() as db:
            count = db.scalar(select(func.count()).select_from(User))
            assert count == 1
    app.dependency_overrides.clear()


def test_firebase_sync_rejects_email_conflict_and_inactive_account(
    auth_sessions: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with auth_sessions.begin() as db:
        db.add_all(
            [
                User(
                    firebase_uid="seeded-uid",
                    email="conflict@example.com",
                    display_name="Seeded User",
                    is_active=True,
                ),
                User(
                    firebase_uid="disabled-fb-uid",
                    email="disabled@example.com",
                    display_name="Disabled User",
                    is_active=False,
                ),
            ]
        )

    def fake_verify(token: str, project_id: str) -> FirebaseClaims:
        if token == "conflict-token":
            return FirebaseClaims(
                firebase_uid="different-fb-uid",
                email="conflict@example.com",
                display_name="Other Person",
            )
        if token == "disabled-token":
            return FirebaseClaims(
                firebase_uid="disabled-fb-uid",
                email="disabled@example.com",
                display_name="Disabled User",
            )
        raise HTTPException(status_code=401, detail="Invalid token")

    monkeypatch.setattr(auth_dependencies, "verify_firebase_id_token", fake_verify)

    with _firebase_client(auth_sessions, monkeypatch) as client:
        conflict_res = client.post(
            "/api/auth/sync",
            headers={"Authorization": "Bearer conflict-token"},
        )
        assert conflict_res.status_code == 409
        assert conflict_res.json()["detail"]["code"] == "AUTH_EMAIL_CONFLICT"

        disabled_res = client.post(
            "/api/auth/sync",
            headers={"Authorization": "Bearer disabled-token"},
        )
        assert disabled_res.status_code == 403

        missing_token_res = client.post("/api/auth/sync")
        assert missing_token_res.status_code == 401

        bad_token_res = client.get(
            "/api/auth/me",
            headers={"Authorization": "Bearer bad"},
        )
        assert bad_token_res.status_code == 401
    app.dependency_overrides.clear()
