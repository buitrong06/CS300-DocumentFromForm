"""Dev-only `<endpoint>/mock` routes that back the Group B demo screens (Owner: TV2)."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Literal

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import app

AppEnv = Literal["development", "test", "production"]


@pytest.fixture
def demo_client() -> Iterator[TestClient]:
    """TestClient whose settings can be re-pointed at a given environment."""
    with TestClient(app) as http:
        yield http
    app.dependency_overrides.clear()


def _settings(app_env: AppEnv = "development", *, bypass: bool = True) -> Settings:
    return Settings(
        app_env=app_env,
        auth_dev_bypass=bypass,
        firebase_project_id="test-project" if app_env == "production" else "",
    )


def test_inbox_mock_feed_is_labelled_and_dev_only(demo_client: TestClient) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()
    res = demo_client.get("/api/me/notifications/mock")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["mock_data"] is True
    assert body["mock_label"] == "MOCK_DATA"
    assert len(body["items"]) >= 3
    assert {item["kind"] for item in body["items"]} == {
        "assignment_created",
        "submission_reviewed",
        "task_cancelled",
    }

    app.dependency_overrides[get_settings] = lambda: _settings("test")
    hidden = demo_client.get("/api/me/notifications/mock")
    assert hidden.status_code == 404


def test_submissions_tab_and_detail_mocks(demo_client: TestClient) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()

    tab = demo_client.get("/api/tasks/5/submissions/mock")
    assert tab.status_code == 200, tab.text
    rows = tab.json()
    assert rows["mock_label"] == "MOCK_DATA"
    assert len(rows["items"]) >= 2
    assert {row["decision"] for row in rows["items"]} == {
        "approved",
        "revision_requested",
        None,
    }

    detail = demo_client.get("/api/submissions/902/mock")
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert body["submission"]["public_code"].startswith("SUB-")
    assert len(body["fields"]) >= 3
    assert body["findings"] and body["findings"][0]["status"] in {"passed", "failed", "warning"}


def test_apply_options_mock(demo_client: TestClient) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()
    res = demo_client.get("/api/tasks/5/apply-options/mock")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["mock_data"] is True
    assert len(body["sources"]) >= 2
    assert body["target_fields"]
    assert all({"field_key", "label"} <= set(field) for field in body["target_fields"])


def test_task_discussion_mock_has_two_channels(demo_client: TestClient) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()
    res = demo_client.get("/api/tasks/5/comments/mock")
    assert res.status_code == 200, res.text
    channels = res.json()["channels"]
    assert channels["shared"] and channels["private"]
    assert {"author_name", "body", "created_at", "mine"} <= set(channels["shared"][0])


def test_workspaces_and_members_mocks(demo_client: TestClient) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()

    workspaces = demo_client.get("/api/workspaces/mock")
    assert workspaces.status_code == 200, workspaces.text
    items = workspaces.json()["items"]
    assert len(items) >= 2
    assert {"id", "name", "role", "member_count"} <= set(items[0])

    detail = demo_client.get("/api/workspaces/1/mock")
    assert detail.status_code == 200, detail.text
    workspace = detail.json()
    assert workspace["mock_label"] == "MOCK_DATA"
    assert workspace["id"] == items[0]["id"] and workspace["name"] == items[0]["name"]
    assert workspace["membership"]["role"] == items[0]["role"]
    assert set(workspace["capabilities"]) == {"can_manage_members", "can_assign"}
    assert workspace["created_at"] == "2026-12-05T09:15:00Z"
    assert demo_client.get("/api/workspaces/999/mock").status_code == 404

    members = demo_client.get("/api/workspaces/1/members/mock")
    assert members.status_code == 200, members.text
    rows = members.json()["items"]
    assert len(rows) >= 3
    assert {"user_id", "display_name", "role", "can_assign", "is_active"} <= set(rows[0])


@pytest.mark.parametrize(
    ("app_env", "bypass"),
    [("test", True), ("production", False), ("development", False)],
)
def test_every_mock_route_disappears_outside_development(
    demo_client: TestClient, app_env: AppEnv, bypass: bool
) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings(app_env, bypass=bypass)
    for path in (
        "/api/me/notifications/mock",
        "/api/tasks/5/submissions/mock",
        "/api/submissions/902/mock",
        "/api/tasks/5/apply-options/mock",
        "/api/tasks/5/comments/mock",
        "/api/workspaces/mock",
        "/api/workspaces/1/mock",
        "/api/workspaces/1/members/mock",
    ):
        assert demo_client.get(path).status_code == 404, path


def test_demo_feeds_ship_twenty_rows_in_pages(demo_client: TestClient) -> None:
    """~20 rows per feed so the UI exercises scrolling and its load-more path."""
    app.dependency_overrides[get_settings] = lambda: _settings()

    def crawl(path: str) -> list[dict[str, object]]:
        rows: list[dict[str, object]] = []
        cursor: str | None = None
        for _ in range(10):
            res = demo_client.get(path, params={"cursor": cursor} if cursor else None)
            assert res.status_code == 200, res.text
            body = res.json()
            assert len(body["items"]) <= 8
            rows.extend(body["items"])
            cursor = body["next_cursor"]
            if cursor is None:
                return rows
        raise AssertionError("pagination never terminated")

    workspaces = crawl("/api/workspaces/mock")
    assert len(workspaces) == 20
    assert len({row["id"] for row in workspaces}) == 20

    members = crawl("/api/workspaces/1/members/mock")
    assert len(members) == 20
    assert {row["role"] for row in members} >= {"admin", "member"}
    assert any(row["is_active"] is False for row in members)
    # Different workspaces show different people.
    other = demo_client.get("/api/workspaces/2/members/mock").json()["items"]
    assert other[0]["display_name"] != members[0]["display_name"]

    tasks = crawl("/api/workspaces/1/tasks/mock")
    assert len(tasks) == 20
    assert {row["status"] for row in tasks} == {"active", "cancelled"}
    created = [str(row["created_at"]) for row in tasks]
    assert created == sorted(created, reverse=True)

    assert demo_client.get("/api/workspaces/20/mock").status_code == 200
    assert demo_client.get("/api/workspaces/21/mock").status_code == 404


def test_task_read_mocks_keep_the_contract_shape(demo_client: TestClient) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()

    mine = demo_client.get("/api/me/assignments/mock")
    assert mine.status_code == 200, mine.text
    page = mine.json()
    assert {"items", "next_cursor"} <= set(page)
    assert len(page["items"]) >= 2
    first = page["items"][0]
    assert {"task", "assignment"} <= set(first)
    assert first["task"]["assigner_display_name"]
    assert {"id", "title", "workspace_name", "template_name", "status", "due_at"} <= set(
        first["task"]
    )
    assert {"id", "assignee_display_name", "status", "overdue", "draft_id"} <= set(
        first["assignment"]
    )
    assert {item["assignment"]["status"] for item in page["items"]} >= {"in_progress", "assigned"}

    detail = demo_client.get("/api/tasks/1/mock")
    assert detail.status_code == 200, detail.text
    task_detail = detail.json()
    assert task_detail["task"]["id"] == 1
    assert task_detail["my_assignment"]["draft_id"] is not None
    assert set(task_detail["capabilities"]) == {
        "can_cancel",
        "can_view_progress",
        "can_view_submissions",
        "can_create_subtask",
        "can_apply",
        "can_view_discussion",
        "can_comment",
    }

    progress = demo_client.get("/api/tasks/1/progress/mock")
    assert progress.status_code == 200, progress.text
    progress_body = progress.json()
    assert set(progress_body["counts_by_status"]) == {
        "assigned",
        "in_progress",
        "submitted",
        "approved",
        "revision_needed",
        "cancelled",
    }
    assert sum(progress_body["counts_by_status"].values()) == len(progress_body["assignments"])
    assert progress_body["subtasks"]

    workspace_tasks = demo_client.get("/api/workspaces/1/tasks/mock")
    assert workspace_tasks.status_code == 200, workspace_tasks.text
    workspace_items = workspace_tasks.json()["items"]
    assert len(workspace_items) >= 2
    assert all(item["assigner_display_name"] for item in workspace_items)


def test_template_library_mock_lists_published_templates(demo_client: TestClient) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()
    res = demo_client.get("/api/templates/mock")
    assert res.status_code == 200, res.text
    rows = res.json()
    assert isinstance(rows, list) and len(rows) >= 2
    assert {"id", "name", "status"} <= set(rows[0])
    assert "published" in {row["status"] for row in rows}


@pytest.mark.parametrize(
    ("app_env", "bypass"),
    [("test", True), ("production", False), ("development", False)],
)
def test_task_read_mocks_disappear_outside_development(
    demo_client: TestClient, app_env: AppEnv, bypass: bool
) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings(app_env, bypass=bypass)
    for path in (
        "/api/me/assignments/mock",
        "/api/tasks/1/mock",
        "/api/tasks/1/progress/mock",
        "/api/workspaces/1/tasks/mock",
        "/api/templates/mock",
    ):
        assert demo_client.get(path).status_code == 404, path
