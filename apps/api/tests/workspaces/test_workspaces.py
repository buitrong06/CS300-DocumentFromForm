from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from threading import Event, get_ident

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import event, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import User, Workspace, WorkspaceMember
from app.modules.workspaces.policy import require_can_assign
from tests.fixtures.workspace_workflow import (
    WorkflowScenario,
    auth_headers,
    workflow_client,
    workflow_scenario,
    workflow_sessions,
)

__all__ = ["workflow_client", "workflow_scenario", "workflow_sessions"]


def test_uc_b01_create_workspace_and_page_authorized_memberships(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
) -> None:
    actor = auth_headers(workflow_scenario.outsider)
    first = workflow_client.post("/api/workspaces", headers=actor, json={"name": "Đội Cộng Tác"})
    second = workflow_client.post("/api/workspaces", headers=actor, json={"name": "Đội Cộng Tác"})
    assert first.status_code == second.status_code == 201
    workspace = first.json()
    assert workspace["slug"] == "doi-cong-tac"
    assert second.json()["slug"] != workspace["slug"]
    assert workspace["membership"] == {"role": "admin", "can_assign": True}
    assert workspace["capabilities"] == {"can_manage_members": True, "can_assign": True}
    path = f"/api/workspaces/{workspace['id']}"
    assert workflow_client.get(path, headers=actor).json() == workspace
    assert (
        workflow_client.get(path, headers=auth_headers(workflow_scenario.admin)).status_code == 404
    )
    result = workflow_client.get("/api/workspaces", headers=actor, params={"limit": 1}).json()
    assert result["items"] == [workspace]
    page2 = workflow_client.get(
        "/api/workspaces",
        headers=actor,
        params={"limit": 1, "cursor": result["next_cursor"]},
    ).json()
    assert page2 == {"items": [second.json()], "next_cursor": None}


def test_uc_b01_invalid_workspace_name_reports_the_field(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
) -> None:
    response = workflow_client.post(
        "/api/workspaces",
        headers=auth_headers(workflow_scenario.outsider),
        json={"name": " \t "},
    )
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "INVALID_WORKSPACE_NAME"
    assert detail["field_errors"] == [
        {"field": "name", "code": detail["code"], "message": detail["message"]},
    ]


def test_uc_b01_admin_assignment_capability_comes_from_the_role(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    workspace_id = scenario.ws_superior.id
    actor = auth_headers(scenario.admin)
    path = f"/api/workspaces/{workspace_id}"
    changed = workflow_client.patch(
        f"{path}/members/{scenario.admin.id}",
        headers=actor,
        json={"can_assign": False},
    )
    assert changed.status_code == 200
    assert changed.json()["role"] == "admin" and changed.json()["can_assign"] is False
    workspace = workflow_client.get(path, headers=actor).json()
    assert workspace["membership"]["can_assign"] is False
    assert workspace["capabilities"]["can_assign"] is True
    with workflow_sessions() as db:
        assert require_can_assign(db, scenario.admin.id, workspace_id).role == "admin"


def test_uc_b01_can_assign_checks_the_target_workspace(
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    with workflow_sessions() as db:
        assert require_can_assign(db, scenario.assigner.id, scenario.ws_superior.id).can_assign
        assert (
            require_can_assign(db, scenario.assignee_a.id, scenario.ws_internal.id).role == "admin"
        )
        with pytest.raises(HTTPException) as forbidden:
            require_can_assign(db, scenario.assignee_a.id, scenario.ws_superior.id)
        assert forbidden.value.status_code == 403
        with pytest.raises(HTTPException) as outside:
            require_can_assign(db, scenario.assigner.id, scenario.ws_internal.id)
        assert outside.value.status_code == 404


def test_uc_b01_manage_members_permissions_and_revoke_workspace_access(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    workspace = f"/api/workspaces/{scenario.ws_superior.id}"
    members = f"{workspace}/members"
    target = f"{members}/{scenario.outsider.id}"
    admin = auth_headers(scenario.admin)
    assigner = auth_headers(scenario.assigner)
    outsider = auth_headers(scenario.outsider)
    payload = {"email": scenario.outsider.email}

    assert workflow_client.get(members, headers=assigner).status_code == 200
    assert workflow_client.get(members, headers=outsider).status_code == 404
    assert workflow_client.post(members, headers=assigner, json=payload).status_code == 403
    assert workflow_client.post(members, headers=outsider, json=payload).status_code == 404
    assert (
        workflow_client.patch(target, headers=assigner, json={"can_assign": True}).status_code
        == 403
    )
    assert workflow_client.delete(target, headers=assigner).status_code == 403

    for email in ("not-an-email", "unknown@example.test"):
        response = workflow_client.post(members, headers=admin, json={"email": email})
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "MEMBER_NOT_ELIGIBLE"
    with workflow_sessions.begin() as db:
        db.execute(update(User).where(User.id == scenario.outsider.id).values(is_active=False))
    inactive = workflow_client.post(members, headers=admin, json=payload)
    assert inactive.status_code == 422
    assert inactive.json()["detail"]["code"] == "MEMBER_NOT_ELIGIBLE"
    with workflow_sessions.begin() as db:
        db.execute(update(User).where(User.id == scenario.outsider.id).values(is_active=True))

    added = workflow_client.post(members, headers=admin, json=payload)
    assert added.status_code == 201
    assert added.json() == {
        "user_id": scenario.outsider.id,
        "display_name": scenario.outsider.display_name,
        "role": "member",
        "can_assign": False,
        "is_active": True,
    }
    duplicate = workflow_client.post(members, headers=admin, json=payload)
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"]["code"] == "MEMBER_ALREADY_EXISTS"
    assert workflow_client.get(workspace, headers=outsider).json()["capabilities"] == {
        "can_manage_members": False,
        "can_assign": False,
    }
    updated = workflow_client.patch(target, headers=admin, json={"can_assign": True})
    assert updated.status_code == 200 and updated.json()["can_assign"] is True
    assert workflow_client.get(workspace, headers=outsider).json()["capabilities"]["can_assign"]
    last_admin = workflow_client.delete(f"{members}/{scenario.admin.id}", headers=admin)
    assert last_admin.status_code == 409
    assert last_admin.json()["detail"]["code"] == "LAST_WORKSPACE_ADMIN"

    removed = workflow_client.delete(target, headers=admin)
    assert removed.status_code == 204 and removed.content == b""
    assert workflow_client.get(workspace, headers=outsider).status_code == 404
    assert workflow_client.get(members, headers=outsider).status_code == 404


def test_uc_b01_member_cursor_is_bound_to_workspace_actor_and_active_filter(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    with workflow_sessions.begin() as db:
        db.execute(update(User).where(User.id == scenario.assignee_b.id).values(is_active=False))
    members = f"/api/workspaces/{scenario.ws_superior.id}/members"
    admin = auth_headers(scenario.admin)
    page = workflow_client.get(members, headers=admin, params={"active": True, "limit": 1}).json()
    cursor = page["next_cursor"]
    next_page = workflow_client.get(
        members, headers=admin, params={"active": True, "cursor": cursor}
    )
    assert next_page.status_code == 200
    assert all(row["is_active"] for row in next_page.json()["items"])
    assert workflow_client.get(members, headers=admin, params={"active": False}).json()[
        "items"
    ] == [
        {
            "user_id": scenario.assignee_b.id,
            "display_name": scenario.assignee_b.display_name,
            "role": "member",
            "can_assign": False,
            "is_active": False,
        },
    ]
    for headers, params in (
        (admin, {"cursor": cursor}),
        (auth_headers(scenario.assignee_a), {"active": True, "cursor": cursor}),
        (admin, {"active": True, "cursor": "broken"}),
    ):
        response = workflow_client.get(members, headers=headers, params=params)
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "INVALID_CURSOR"


def test_uc_b01_concurrent_admin_removal_preserves_an_admin(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    workspace_id = scenario.ws_superior.id
    with workflow_sessions.begin() as db:
        db.execute(
            update(WorkspaceMember)
            .where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == scenario.assigner.id,
            )
            .values(role="admin")
        )

    def remove(actor: User, target: User) -> int:
        response = workflow_client.delete(
            f"/api/workspaces/{workspace_id}/members/{target.id}",
            headers=auth_headers(actor),
        )
        return int(response.status_code)

    with ThreadPoolExecutor(max_workers=2) as workers:
        first = workers.submit(remove, scenario.admin, scenario.assigner)
        second = workers.submit(remove, scenario.assigner, scenario.admin)
        assert sorted([first.result(), second.result()]) == [204, 404]
    with workflow_sessions() as db:
        assert (
            len(
                db.scalars(
                    select(WorkspaceMember).where(
                        WorkspaceMember.workspace_id == workspace_id,
                        WorkspaceMember.role == "admin",
                    )
                ).all()
            )
            == 1
        )


def test_uc_b01_membership_write_rechecks_admin_role_after_workspace_lock(
    workflow_client: TestClient,
    workflow_scenario: WorkflowScenario,
    workflow_sessions: sessionmaker[Session],
) -> None:
    scenario = workflow_scenario
    workspace_id = scenario.ws_superior.id
    waiting = Event()
    guard_thread = get_ident()

    def observe_lock(_conn: object, _cursor: object, statement: str, *_args: object) -> None:
        if get_ident() != guard_thread and "FOR UPDATE" in statement:
            waiting.set()

    with workflow_sessions() as db:
        engine = db.get_bind()
        event.listen(engine, "before_cursor_execute", observe_lock)
        try:
            with ThreadPoolExecutor(max_workers=1) as worker:
                with db.begin():
                    db.scalar(
                        select(Workspace.id).where(Workspace.id == workspace_id).with_for_update()
                    )
                    # Publish the role changes while the API request waits for this lock.
                    db.execute(
                        update(WorkspaceMember)
                        .where(
                            WorkspaceMember.workspace_id == workspace_id,
                            WorkspaceMember.user_id == scenario.assigner.id,
                        )
                        .values(role="admin")
                    )
                    db.execute(
                        update(WorkspaceMember)
                        .where(
                            WorkspaceMember.workspace_id == workspace_id,
                            WorkspaceMember.user_id == scenario.admin.id,
                        )
                        .values(role="member")
                    )
                    pending = worker.submit(
                        workflow_client.patch,
                        f"/api/workspaces/{workspace_id}/members/{scenario.assignee_b.id}",
                        headers=auth_headers(scenario.admin),
                        json={"can_assign": True},
                    )
                    assert waiting.wait(timeout=10)
                response = pending.result(timeout=10)
        finally:
            event.remove(engine, "before_cursor_execute", observe_lock)
    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "WORKSPACE_ADMIN_REQUIRED"
    with workflow_sessions() as db:
        target = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == scenario.assignee_b.id,
            )
        )
        assert target is not None and not target.can_assign

