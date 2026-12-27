from pytest import MonkeyPatch

from app.main import health_check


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
