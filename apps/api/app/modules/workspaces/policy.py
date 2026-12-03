from __future__ import annotations

from sqlalchemy.orm import Session

from app.core.models import WorkspaceMember


def require_workspace_member(
    db: Session,
    user_id: int,
    workspace_id: int,
) -> WorkspaceMember:
    """Return the active WorkspaceMember or raise 404 if outside scope (Owner: TV1)."""
    raise NotImplementedError("Implemented by TV1 in feat/b-workspaces-discussion")


def require_can_assign(
    db: Session,
    user_id: int,
    workspace_id: int,
) -> WorkspaceMember:
    """Return WorkspaceMember with assign rights (admin or can_assign) or raise (Owner: TV1)."""
    raise NotImplementedError("Implemented by TV1 in feat/b-workspaces-discussion")
