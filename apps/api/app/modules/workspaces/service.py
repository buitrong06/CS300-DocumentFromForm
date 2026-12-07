from __future__ import annotations

import re
import unicodedata
from datetime import UTC
from typing import cast
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.contracts.workspace_workflow import (
    WorkspaceCapabilities,
    WorkspaceMembershipView,
    WorkspaceMemberView,
    WorkspaceRole,
    WorkspaceView,
)
from app.core.models import User, Workspace, WorkspaceMember
from app.modules.workspaces.policy import require_workspace_admin, require_workspace_member
from app.shared.errors import FieldError, raise_api_error
from app.shared.pagination import Page, build_page, decode_cursor


def _workspace_view(workspace: Workspace, membership: WorkspaceMember) -> WorkspaceView:
    admin = membership.role == "admin"
    return WorkspaceView(
        id=workspace.id,
        slug=workspace.slug,
        name=workspace.name,
        created_at=workspace.created_at.astimezone(UTC),
        membership=WorkspaceMembershipView(
            role=cast(WorkspaceRole, membership.role), can_assign=membership.can_assign
        ),
        capabilities=WorkspaceCapabilities(
            can_manage_members=admin, can_assign=admin or membership.can_assign
        ),
    )


def _member_view(member: WorkspaceMember, user: User) -> WorkspaceMemberView:
    return WorkspaceMemberView(
        user_id=user.id,
        display_name=user.display_name,
        role=cast(WorkspaceRole, member.role),
        can_assign=member.can_assign,
        is_active=user.is_active,
    )


def _after_id(cursor: str | None, context: dict[str, object]) -> int:
    if cursor is None:
        return 0
    payload = decode_cursor(cursor)
    after = payload.pop("id", None)
    if payload != context or type(after) is not int or not 0 < after <= 2**63 - 1:
        raise_api_error(422, "INVALID_CURSOR", "Invalid cursor for this list.")
    return after


def list_workspaces(
    db: Session, actor_id: int, limit: int, cursor: str | None
) -> Page[WorkspaceView]:
    context: dict[str, object] = {"list": "workspaces", "actor": actor_id}
    after = _after_id(cursor, context)
    with db.begin():
        rows = db.execute(
            select(Workspace, WorkspaceMember)
            .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
            .join(User, User.id == WorkspaceMember.user_id)
            .where(WorkspaceMember.user_id == actor_id, User.is_active, Workspace.id > after)
            .order_by(Workspace.id)
            .limit(limit + 1)
        )
        items = [_workspace_view(workspace, member) for workspace, member in rows]
        return build_page(items, limit, lambda view: {**context, "id": view.id})


def create_workspace(db: Session, actor_id: int, name: str) -> WorkspaceView:
    name = name.strip()
    if not 1 <= len(name) <= 255 or "\x00" in name:
        code = "INVALID_WORKSPACE_NAME"
        message = "Enter a Workspace name (1–255 characters)."
        raise_api_error(
            422, code, message, field_errors=[FieldError(field="name", code=code, message=message)]
        )
    ascii_name = unicodedata.normalize("NFKD", name.casefold().replace("đ", "d"))
    slug_base = re.sub(r"[^a-z0-9]+", "-", ascii_name.encode("ascii", "ignore").decode())
    slug_base = slug_base[:220].strip("-") or "workspace"
    slug = slug_base
    with db.begin():
        while True:
            workspace = db.scalar(
                insert(Workspace)
                .values(name=name, slug=slug, created_by=actor_id)
                .on_conflict_do_nothing(index_elements=[Workspace.slug])
                .returning(Workspace)
            )
            if workspace is not None:
                break
            slug = f"{slug_base}-{uuid4().hex}"
        membership = WorkspaceMember(
            workspace_id=workspace.id, user_id=actor_id, role="admin", can_assign=True
        )
        db.add(membership)
        return _workspace_view(workspace, membership)


def get_workspace(db: Session, actor_id: int, workspace_id: int) -> WorkspaceView:
    with db.begin():
        membership = require_workspace_member(db, actor_id, workspace_id)
        workspace = db.get(Workspace, membership.workspace_id)
        if workspace is None:
            raise_api_error(404, "WORKSPACE_NOT_FOUND", "Workspace not found.")
        return _workspace_view(workspace, membership)


def list_members(
    db: Session,
    actor_id: int,
    workspace_id: int,
    active: bool | None,
    limit: int,
    cursor: str | None,
) -> Page[WorkspaceMemberView]:
    context: dict[str, object] = {
        "list": "members",
        "actor": actor_id,
        "workspace": workspace_id,
        "active": active,
    }
    with db.begin():
        require_workspace_member(db, actor_id, workspace_id)
        after = _after_id(cursor, context)
        stmt = (
            select(WorkspaceMember, User)
            .join(User, User.id == WorkspaceMember.user_id)
            .where(WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.id > after)
        )
        if active is not None:
            stmt = stmt.where(User.is_active.is_(active))
        rows = db.execute(stmt.order_by(WorkspaceMember.id).limit(limit + 1)).all()
        page = build_page(rows, limit, lambda row: {**context, "id": row[0].id})
        return Page(
            items=[_member_view(member, user) for member, user in page.items],
            next_cursor=page.next_cursor,
        )


def _lock_workspace_for_admin(db: Session, actor_id: int, workspace_id: int) -> None:
    require_workspace_admin(db, actor_id, workspace_id)
    # Serialize membership writes to preserve the last admin across concurrent removals.
    locked_id = db.scalar(
        select(Workspace.id).where(Workspace.id == workspace_id).with_for_update()
    )
    if locked_id is None:
        raise_api_error(404, "WORKSPACE_NOT_FOUND", "Workspace not found.")
    require_workspace_admin(db, actor_id, workspace_id)


def add_member(
    db: Session, actor_id: int, workspace_id: int, email: str, can_assign: bool
) -> WorkspaceMemberView:
    with db.begin():
        _lock_workspace_for_admin(db, actor_id, workspace_id)
        email = email.strip()
        user = None
        if "\x00" not in email and re.fullmatch(r"[^@\s]+@[^@\s]+", email):
            user = db.scalar(
                select(User)
                .where(func.lower(User.email) == email.lower(), User.is_active)
                .order_by((User.email != email), User.id)
                .limit(1)
            )
        if user is None:
            message = "Enter the email of an existing active account."
            raise_api_error(
                422,
                "MEMBER_NOT_ELIGIBLE",
                message,
                field_errors=[
                    FieldError(field="email", code="MEMBER_NOT_ELIGIBLE", message=message)
                ],
            )
        existing = db.scalar(
            select(WorkspaceMember.id).where(
                WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.user_id == user.id
            )
        )
        if existing is not None:
            raise_api_error(409, "MEMBER_ALREADY_EXISTS", "This user is already a member.")
        member = WorkspaceMember(
            workspace_id=workspace_id, user_id=user.id, role="member", can_assign=can_assign
        )
        db.add(member)
        return _member_view(member, user)


def _get_member(db: Session, workspace_id: int, user_id: int) -> tuple[WorkspaceMember, User]:
    row = db.execute(
        select(WorkspaceMember, User)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.user_id == user_id)
    ).one_or_none()
    if row is None:
        raise_api_error(404, "WORKSPACE_MEMBER_NOT_FOUND", "Workspace member not found.")
    return row[0], row[1]


def update_member(
    db: Session, actor_id: int, workspace_id: int, user_id: int, can_assign: bool
) -> WorkspaceMemberView:
    with db.begin():
        _lock_workspace_for_admin(db, actor_id, workspace_id)
        member, user = _get_member(db, workspace_id, user_id)
        member.can_assign = can_assign
        return _member_view(member, user)


def remove_member(db: Session, actor_id: int, workspace_id: int, user_id: int) -> None:
    with db.begin():
        _lock_workspace_for_admin(db, actor_id, workspace_id)
        member, _ = _get_member(db, workspace_id, user_id)
        if member.role == "admin":
            other_admin = db.scalar(
                select(WorkspaceMember.id)
                .join(User, User.id == WorkspaceMember.user_id)
                .where(
                    WorkspaceMember.workspace_id == workspace_id,
                    WorkspaceMember.role == "admin",
                    WorkspaceMember.user_id != user_id,
                    User.is_active,
                )
                .limit(1)
            )
            if other_admin is None:
                raise_api_error(
                    409, "LAST_WORKSPACE_ADMIN", "The last Workspace admin cannot be removed."
                )
        db.delete(member)
