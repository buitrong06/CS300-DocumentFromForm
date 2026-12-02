import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from pytest import MonkeyPatch

from app.core.config import Settings
from app.core.models import User
from app.main import health_check
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.router import read_current_user


def test_health_ok(monkeypatch: MonkeyPatch) -> None:
    """Return 200 OK when PostgreSQL connectivity succeeds."""
    monkeypatch.setattr("app.main.check_db_connection", lambda: True)

    response = health_check()

    assert response.status_code == 200
    assert b'"status":"ok"' in response.body
    assert b'"database":"connected"' in response.body


def test_health_degraded_when_db_unavailable(monkeypatch: MonkeyPatch) -> None:
    """Return 503 Service Unavailable when PostgreSQL connectivity fails."""
    monkeypatch.setattr("app.main.check_db_connection", lambda: False)

    response = health_check()

    assert response.status_code == 503
    assert b'"status":"degraded"' in response.body
    assert b'"database":"disconnected"' in response.body


def test_auth_me_dev_bypass() -> None:
    """Return dev user identity when AUTH_DEV_BYPASS is enabled."""
    current_user = get_current_user(
        credentials=None,
        settings=Settings(
            auth_dev_bypass=True,
            auth_dev_user_email="dev@example.com",
        ),
    )
    active_user = User(
        id=1,
        firebase_uid="dev-user-001",
        email="dev@example.com",
        display_name="Dev User",
        is_active=True,
    )

    response = read_current_user(active_user=active_user, claims=current_user)

    assert response.model_dump() == {
        "id": 1,
        "firebase_uid": "dev-user-001",
        "email": "dev@example.com",
        "display_name": "Dev User",
        "auth_mode": "dev_bypass",
    }


def test_auth_dev_bypass_accepts_dev_persona_header() -> None:
    """Resolve custom persona from Bearer dev:<uid> when AUTH_DEV_BYPASS is enabled."""
    current_user = get_current_user(
        credentials=HTTPAuthorizationCredentials(scheme="Bearer", credentials="dev:dev-user-002"),
        settings=Settings(auth_dev_bypass=True),
    )
    assert current_user.firebase_uid == "dev-user-002"
    assert current_user.auth_mode == "dev_bypass"


def test_auth_dev_bypass_rejects_malformed_bearer_token() -> None:
    """Reject malformed dev bearer tokens with 401 instead of silently falling back."""
    with pytest.raises(HTTPException) as captured:
        get_current_user(
            credentials=HTTPAuthorizationCredentials(scheme="Bearer", credentials="invalid-token"),
            settings=Settings(auth_dev_bypass=True),
        )

    assert captured.value.status_code == 401


def test_auth_me_requires_token_when_bypass_disabled() -> None:
    """Reject unauthenticated requests with 401 when AUTH_DEV_BYPASS is disabled."""
    with pytest.raises(HTTPException) as captured:
        get_current_user(
            credentials=None,
            settings=Settings(auth_dev_bypass=False),
        )

    assert captured.value.status_code == 401
