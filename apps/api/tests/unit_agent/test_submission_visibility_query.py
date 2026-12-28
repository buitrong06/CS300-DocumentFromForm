from __future__ import annotations

from typing import Any, cast

from sqlalchemy.orm import Session

from app.modules.submissions.queries import get_visible_submission


class FakeSession:
    def __init__(self, return_value: Any) -> None:
        self.return_value = return_value
        self.captured_statement: Any = None

    def scalar(self, stmt: Any) -> Any:
        self.captured_statement = stmt
        return self.return_value


def _compile_sql(stmt: Any) -> str:
    compiled = stmt.compile(compile_kwargs={'literal_binds': True})
    return ' '.join(str(compiled).split())


def test_get_visible_submission_authorized_participant() -> None:
    fake_sub = object()
    db = FakeSession(fake_sub)
    result = get_visible_submission(cast(Session, db), user_id=10, submission_id=100)

    assert result is fake_sub
    assert db.captured_statement is not None
    sql = _compile_sql(db.captured_statement)
    assert 'SELECT submissions.id' in sql
    assert 'FROM submissions' in sql
    assert 'JOIN tasks ON tasks.id = submissions.task_id' in sql
    assert 'JOIN task_assignments ON task_assignments.id = submissions.assignment_id' in sql
    assert 'JOIN workspace_members ON workspace_members.workspace_id = tasks.workspace_id' in sql
    assert 'workspace_members.user_id = 10' in sql
    assert 'JOIN users ON users.id = 10 AND users.is_active IS true' in sql
    assert 'submissions.id = 100' in sql
    assert 'tasks.assigner_id = 10' in sql
    assert 'task_assignments.assignee_id = 10' in sql


def test_get_visible_submission_workspace_admin_unauthorized() -> None:
    db = FakeSession(None)
    result = get_visible_submission(cast(Session, db), user_id=20, submission_id=100)

    assert result is None
    assert db.captured_statement is not None
    sql = _compile_sql(db.captured_statement)
    assert 'SELECT submissions.id' in sql
    assert 'workspace_members.user_id = 20' in sql
    assert 'tasks.assigner_id = 20' in sql
    assert 'task_assignments.assignee_id = 20' in sql


def test_get_visible_submission_cross_recipient_isolation() -> None:
    db = FakeSession(None)
    result = get_visible_submission(cast(Session, db), user_id=30, submission_id=100)

    assert result is None
    assert db.captured_statement is not None
    sql = _compile_sql(db.captured_statement)
    assert 'SELECT submissions.id' in sql
    assert 'workspace_members.user_id = 30' in sql
    assert 'tasks.assigner_id = 30' in sql
    assert 'task_assignments.assignee_id = 30' in sql


def test_get_visible_submission_non_existent() -> None:
    db = FakeSession(None)
    result = get_visible_submission(cast(Session, db), user_id=10, submission_id=9999)

    assert result is None
    assert db.captured_statement is not None
    sql = _compile_sql(db.captured_statement)
    assert 'SELECT submissions.id' in sql
    assert 'submissions.id = 9999' in sql
    assert 'workspace_members.user_id = 10' in sql
