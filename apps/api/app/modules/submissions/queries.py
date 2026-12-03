from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy.orm import Session

from app.core.models import Submission


def get_visible_submission(
    db: Session,
    user_id: int,
    submission_id: int,
) -> Submission | None:
    """Return a Submission readable by user_id (Assigner or Assignee), else None (Owner: TV3)."""
    raise NotImplementedError("Implemented by TV3 in feat/b-submit-review-export")


def list_approved_apply_sources(
    db: Session,
    user_id: int,
    task_id: int,
    source_task_ids: Sequence[int] | None = None,
) -> list[Submission]:
    """Return approved Submissions eligible as Apply sources for the caller (Owner: TV3)."""
    raise NotImplementedError("Implemented by TV3 in feat/b-submit-review-export")
