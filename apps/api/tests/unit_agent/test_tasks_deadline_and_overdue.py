from __future__ import annotations

from datetime import UTC, datetime

import pytest
from fastapi import HTTPException

from app.modules.tasks.service import _validate_due_at, compute_overdue


def test_compute_overdue_active_past_deadline() -> None:
    due = datetime(2023, 1, 1, 0, 0)
    now = datetime(2023, 1, 1, 1, 0)
    res = compute_overdue(
        task_status="active",
        due_at=due,
        assignment_status="assigned",
        now=now,
    )
    assert res is True


def test_compute_overdue_exact_boundary_due_at() -> None:
    due = datetime(2023, 1, 1, 0, 0)
    now = datetime(2023, 1, 1, 0, 0)
    res = compute_overdue(
        task_status="active",
        due_at=due,
        assignment_status="assigned",
        now=now,
    )
    assert res is False


def test_compute_overdue_null_due_at() -> None:
    now = datetime(2023, 1, 1, 1, 0)
    res = compute_overdue(
        task_status="active",
        due_at=None,
        assignment_status="assigned",
        now=now,
    )
    assert res is False


def test_compute_overdue_task_not_active() -> None:
    due = datetime(2023, 1, 1, 0, 0)
    now = datetime(2023, 1, 1, 1, 0)
    res = compute_overdue(
        task_status="completed",
        due_at=due,
        assignment_status="assigned",
        now=now,
    )
    assert res is False


def test_compute_overdue_assignment_approved() -> None:
    due = datetime(2023, 1, 1, 0, 0)
    now = datetime(2023, 1, 1, 1, 0)
    res = compute_overdue(
        task_status="active",
        due_at=due,
        assignment_status="approved",
        now=now,
    )
    assert res is False


def test_compute_overdue_assignment_cancelled() -> None:
    due = datetime(2023, 1, 1, 0, 0)
    now = datetime(2023, 1, 1, 1, 0)
    res = compute_overdue(
        task_status="active",
        due_at=due,
        assignment_status="cancelled",
        now=now,
    )
    assert res is False


def test_validate_due_at_none() -> None:
    now = datetime(2023, 1, 1, 0, 0, tzinfo=UTC)
    _validate_due_at(None, now)


def test_validate_due_at_no_tzinfo() -> None:
    now = datetime(2023, 1, 1, 0, 0, tzinfo=UTC)
    due = datetime(2023, 1, 2, 0, 0)
    with pytest.raises(HTTPException) as exc_info:
        _validate_due_at(due, now)
    assert exc_info.value.status_code == 422
    detail = exc_info.value.detail
    assert isinstance(detail, dict)
    assert detail["code"] == "INVALID_DEADLINE"


def test_validate_due_at_past_or_equal() -> None:
    now = datetime(2023, 1, 1, 1, 0, tzinfo=UTC)
    due = datetime(2023, 1, 1, 1, 0, tzinfo=UTC)
    with pytest.raises(HTTPException) as exc_info:
        _validate_due_at(due, now)
    assert exc_info.value.status_code == 422
    detail = exc_info.value.detail
    assert isinstance(detail, dict)
    assert detail["code"] == "INVALID_DEADLINE"


def test_validate_due_at_valid() -> None:
    now = datetime(2023, 1, 1, 0, 0, tzinfo=UTC)
    due = datetime(2023, 1, 2, 0, 0, tzinfo=UTC)
    _validate_due_at(due, now)
