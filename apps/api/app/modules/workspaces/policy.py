from __future__ import annotations

from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from app.core.models import User, WorkspaceMember
from app.shared.errors import raise_api_error


def _active_membership(user_id: int, workspace_id: int) -> Select[WorkspaceMember]:
    return (
        select(WorkspaceMember)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == user_id,
            User.is_active.is_(True),
        )
    )


def require_workspace_member(
    db: Session,
    user_id: int,
    workspace_id: int,
) -> WorkspaceMember:
    """Return the active WorkspaceMember or raise 404 if outside scope (Owner: TV1)."""
    membership = db.scalar(_active_membership(user_id, workspace_id))
    if membership is None:
        raise_api_error(404, "WORKSPACE_NOT_FOUND", "Workspace not found.")
    return membership


def require_workspace_admin(db: Session, user_id: int, workspace_id: int) -> None:
    # Read the role from the database even if a membership is already in the session.
    role = db.scalar(
        _active_membership(user_id, workspace_id).with_only_columns(WorkspaceMember.role)
    )
    if role is None:
        raise_api_error(404, "WORKSPACE_NOT_FOUND", "Workspace not found.")
    if role != "admin":
        raise_api_error(403, "WORKSPACE_ADMIN_REQUIRED", "Only Workspace admins manage members.")


def require_can_assign(
    db: Session,
    user_id: int,
    workspace_id: int,
) -> WorkspaceMember:
    """Return WorkspaceMember with assign rights (admin or can_assign) or raise (Owner: TV1)."""
    membership = require_workspace_member(db, user_id, workspace_id)
    if membership.role != "admin" and not membership.can_assign:
        raise_api_error(403, "WORKSPACE_CANNOT_ASSIGN", "You cannot assign work here.")
    return membership
