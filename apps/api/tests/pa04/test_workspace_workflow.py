from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi import Request
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.core.models import ActivityEvent, DocumentDraft, Task, User, WorkspaceMember
from app.main import app
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.schemas import CurrentUser
from tests.pa04.test_drafts_and_exports import published_template


def body(response: Any, expected_status: int) -> Any:
    assert response.status_code == expected_status, response.text
    return response.json()


def test_uc_b01_b02_assign_one_task_with_isolated_drafts(
    client: TestClient,
    owner: User,
    postgres_sessions: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    actors = {"assigner": owner}
    with postgres_sessions.begin() as db:
        for name in ("a", "b", "outsider"):
            user = User(firebase_uid=name, email=f"{name}@example.test", display_name=name)
            db.add(user)
            actors[name] = user

    def test_identity(request: Request) -> CurrentUser:
        user = actors[request.headers.get("X-Test-Actor", "assigner")]
        return CurrentUser(
            id=user.firebase_uid,
            email=user.email,
            display_name=user.display_name,
            auth_mode="firebase",
        )

    monkeypatch.setitem(app.dependency_overrides, get_current_user, test_identity)
    template_id, field_key = published_template(client)
    workspace = body(client.post("/api/workspaces", json={"name": "Workspace thử"}), 201)
    assert workspace["role"] == "admin"
    url = f"/api/workspaces/{workspace['id']}"

    def as_actor(name: str) -> dict[str, str]:
        return {"X-Test-Actor": name}

    assert body(client.get("/api/workspaces", headers=as_actor("outsider")), 200) == []
    assert client.get(url, headers=as_actor("outsider")).status_code == 404
    for recipient in ("a", "b"):
        body(client.post(f"{url}/members", json={"email": actors[recipient].email}), 200)
    assert (
        client.post(
            f"{url}/members", headers=as_actor("a"), json={"email": actors["outsider"].email}
        ).status_code
        == 403
    )

    task_input = {
        "title": "Tờ trình năm tới",
        "instructions": "Điền ngày ký",
        "due_at": (datetime.now(UTC) + timedelta(days=1)).isoformat(),
        "template_id": template_id,
        "assignee_ids": [actors["a"].id, actors["b"].id],
    }
    assert client.post(f"{url}/tasks", headers=as_actor("a"), json=task_input).status_code == 403
    assert (
        client.post(
            f"{url}/tasks",
            json={
                **task_input,
                "assignee_ids": [actors["a"].id, actors["outsider"].id],
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"{url}/tasks",
            json={
                **task_input,
                "assignee_ids": [actors["a"].id, actors["a"].id],
            },
        ).status_code
        == 422
    )
    with postgres_sessions.begin() as db:
        assert db.scalar(select(func.count()).select_from(Task)) == 0
        assert db.scalar(select(func.count()).select_from(DocumentDraft)) == 0

    result = body(client.post(f"{url}/tasks", json=task_input), 201)
    assert result["recipient_count"] == 2
    assert "draft_id" not in result
    draft_ids = {}
    for recipient in ("a", "b"):
        headers = as_actor(recipient)
        detail = body(client.get(url, headers=headers), 200)
        assert detail["outgoing_tasks"] == []
        assert len(detail["assigned_tasks"]) == 1
        task = detail["assigned_tasks"][0]
        assert task["id"] == result["id"]
        assert task["status"] == "assigned"
        draft_ids[recipient] = task["draft_id"]
        assert body(client.get("/api/drafts", headers=headers), 200) == []
    assert draft_ids["a"] != draft_ids["b"]

    render_input = {"expected_version": 1, "purpose": "draft_export", "format": "docx"}
    for recipient, other, date in (("a", "b", "2026-11-12"), ("b", "a", "2026-11-13")):
        own_url = f"/api/drafts/{draft_ids[recipient]}"
        other_url = f"/api/drafts/{draft_ids[other]}"
        headers = as_actor(recipient)
        editor = body(client.get(own_url, headers=headers), 200)
        assert editor["draft"]["field_values"] == {}
        assert editor["draft"]["is_personal"] is False
        saved = body(
            client.put(
                own_url,
                headers=headers,
                json={
                    "expected_version": 1,
                    "field_values": {field_key: date},
                },
            ),
            200,
        )
        assert saved["draft"]["field_values"] == {field_key: date}
        assert saved["draft"]["version"] == 2
        detail = body(client.get(url, headers=headers), 200)
        assert detail["assigned_tasks"][0]["status"] == "in_progress"
        assert client.get(other_url, headers=headers).status_code == 404
        assert (
            client.put(
                other_url,
                headers=headers,
                json={
                    "expected_version": 1,
                    "field_values": {field_key: date},
                },
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"{other_url}/renders/preview",
                headers=headers,
                json={
                    "expected_version": 1,
                },
            ).status_code
            == 404
        )
        assert (
            client.post(f"{other_url}/exports", headers=headers, json=render_input).status_code
            == 404
        )
        assert client.get(own_url).status_code == 404
        exported = client.post(
            f"{own_url}/exports",
            headers=headers,
            json={
                **render_input,
                "expected_version": 2,
            },
        )
        assert exported.status_code == 200, exported.text
        snapshot_url = f"/api/render-snapshots/{exported.headers['X-Render-Snapshot-Id']}/content"
        assert client.get(snapshot_url, headers=headers).status_code == 200
        assert client.get(snapshot_url, headers=as_actor(other)).status_code == 404

    with postgres_sessions.begin() as db:
        events = list(db.scalars(select(ActivityEvent.event_type).order_by(ActivityEvent.id)))
        assert events == [
            "TaskAssigned",
            "AssignmentCreated",
            "AssignmentCreated",
            "DraftSaved",
            "DraftSaved",
        ]
        db.execute(
            delete(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace["id"],
                WorkspaceMember.user_id == actors["a"].id,
            )
        )
    assert client.get(f"/api/drafts/{draft_ids['a']}", headers=as_actor("a")).status_code == 404


def test_development_profile_switch_is_opt_in(monkeypatch: pytest.MonkeyPatch) -> None:
    overrides: dict[Any, Any] = app.dependency_overrides
    with TestClient(app) as browser:
        monkeypatch.setitem(
            overrides,
            get_settings,
            lambda: Settings(
                app_env="development",
                auth_dev_bypass=True,
                auth_dev_profiles=False,
            ),
        )
        assert (
            browser.post("/api/auth/dev-profiles", json={"key": "recipient-a"}).status_code == 404
        )
        assert body(browser.get("/api/auth/me"), 200)["id"] == "dev-user-001"
        monkeypatch.setitem(
            overrides,
            get_settings,
            lambda: Settings(
                app_env="development",
                auth_dev_bypass=True,
                auth_dev_profiles=True,
            ),
        )
        selected = body(browser.post("/api/auth/dev-profiles", json={"key": "recipient-a"}), 200)
        assert body(browser.get("/api/auth/me"), 200)["id"] == selected["id"]
        body(browser.post("/api/auth/dev-profiles", json={"key": "default"}), 200)
        assert body(browser.get("/api/auth/me"), 200)["id"] == "dev-user-001"
