from __future__ import annotations

from typing import Any, cast

import pytest


def test_create_subtask_rejects_naive_due_at_instead_of_500(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from contextlib import nullcontext
    from datetime import datetime
    from types import SimpleNamespace

    from fastapi import HTTPException

    from app.modules.tasks import subtasks_service

    monkeypatch.setattr(subtasks_service, "_tx", lambda _db: nullcontext())
    parent_access = SimpleNamespace(
        assignment=SimpleNamespace(id=1, status="assigned", assignee_id=10, draft_id=5),
        task=SimpleNamespace(id=2, template_id=3, due_at=None, workspace_id=1),
        workspace=SimpleNamespace(id=1, name="WS"),
        viewer_role="member",
    )
    monkeypatch.setattr(
        subtasks_service, "_require_parent_access", lambda *_args, **_kwargs: parent_access
    )
    monkeypatch.setattr(subtasks_service, "require_can_assign", lambda *_args, **_kwargs: None)

    req = subtasks_service.CreateSubtaskRequest(
        workspace_id=1,
        title="Subtask naive due date",
        assignee_ids=[11],
        editable_template_field_ids=[1],
        readonly_template_field_ids=[],
        due_at=datetime(2099, 12, 31, 12, 0),
    )

    with pytest.raises(HTTPException) as exc_info:
        subtasks_service.create_subtask(
            cast(Any, object()), user_id=10, parent_assignment_id=1, request=req
        )

    assert exc_info.value.status_code == 422



def test_get_task_progress_batches_subtask_assignments_in_one_query(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from contextlib import nullcontext
    from datetime import UTC, datetime
    from types import SimpleNamespace

    from app.modules.tasks import service as task_service

    now = datetime.now(UTC)
    parent_task = SimpleNamespace(id=1, status="active", due_at=None, assigner_id=1)
    access = SimpleNamespace(
        task=parent_task,
        capabilities=SimpleNamespace(can_view_progress=True),
    )
    parent_assignment = SimpleNamespace(
        id=10,
        task_id=1,
        assignee_id=2,
        status="assigned",
        updated_at=now,
        draft_id=100,
        latest_submission_id=None,
    )
    subtasks = [
        SimpleNamespace(id=101, status="active", due_at=None),
        SimpleNamespace(id=102, status="active", due_at=None),
        SimpleNamespace(id=103, status="active", due_at=None),
    ]
    sub_assignments = [
        SimpleNamespace(task_id=101, status="submitted"),
        SimpleNamespace(task_id=101, status="approved"),
        SimpleNamespace(task_id=102, status="in_progress"),
    ]

    class BatchCheckDb:
        def __init__(self) -> None:
            self.scalar_queries = 0

        def execute(self, *_args: Any, **_kwargs: Any) -> Any:
            return SimpleNamespace(all=lambda: [(parent_assignment, "Assignee 2")])

        def scalars(self, *_args: Any, **_kwargs: Any) -> list[Any]:
            self.scalar_queries += 1
            if self.scalar_queries == 1:
                return subtasks
            if self.scalar_queries == 2:
                return sub_assignments
            raise AssertionError(f"Expected 2 scalar queries, got {self.scalar_queries}")

    monkeypatch.setattr(task_service, "_tx", lambda _db: nullcontext())
    monkeypatch.setattr(task_service, "get_task_access", lambda *_a, **_k: access)

    db = BatchCheckDb()
    progress = task_service.get_task_progress(cast(Any, db), user_id=1, task_id=1)

    assert db.scalar_queries == 2
    assert [s.task_id for s in progress.subtasks] == [101, 102, 103]
    assert progress.subtasks[0].counts_by_status["submitted"] == 1
    assert progress.subtasks[0].counts_by_status["approved"] == 1
    assert progress.subtasks[1].counts_by_status["in_progress"] == 1
    assert sum(progress.subtasks[2].counts_by_status.values()) == 0

