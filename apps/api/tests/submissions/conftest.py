"""Local test fixtures for `tests/submissions/` while TV2/TV4 stubs are unmerged."""

from __future__ import annotations

import importlib
from collections.abc import Callable
from typing import Any, cast

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.workspace_workflow import FieldAccessItem
from app.core.models import (
    Task,
    TaskAssignment,
    TaskFieldScope,
    TemplateField,
    User,
    WorkspaceMember,
)
from app.modules.tasks import access as access_module
from app.modules.tasks import scope as scope_module
from app.modules.tasks.access import AssignmentAccess
from app.modules.tasks.scope import TaskFieldScopeSet


def _is_unimplemented(fn: Callable[..., object]) -> bool:
    try:
        fn(cast(Session, None), 0, 0)
    except NotImplementedError:
        return True
    except Exception:
        return False
    return False


def _assignment_access_double(
    db: Session, user_id: int, assignment_id: int
) -> AssignmentAccess | None:
    assignment = db.get(TaskAssignment, assignment_id)
    if assignment is None:
        return None
    task = db.get(Task, assignment.task_id)
    user = db.get(User, user_id)
    if task is None or user is None or not user.is_active:
        return None
    membership = db.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == task.workspace_id,
            WorkspaceMember.user_id == user_id,
        )
    )
    if membership is None:
        return None
    is_assigner = task.assigner_id == user_id
    is_assignee = assignment.assignee_id == user_id
    is_admin = membership.role == "admin"
    if not (is_assigner or is_assignee or is_admin):
        return None
    return AssignmentAccess(
        task=task,
        assignment=assignment,
        membership=membership,
        is_assigner=is_assigner,
        is_assignee=is_assignee,
        is_workspace_admin=is_admin,
    )


def _field_scope_double(db: Session, task_id: int, template_id: int) -> TaskFieldScopeSet:
    task = db.get(Task, task_id)
    fields = list(
        db.scalars(
            select(TemplateField)
            .where(TemplateField.template_id == template_id)
            .order_by(TemplateField.display_order, TemplateField.id)
        )
    )
    scoped = task is not None and task.parent_assignment_id is not None
    if scoped:
        scopes = db.scalars(
            select(TaskFieldScope).where(
                TaskFieldScope.task_id == task_id,
                TaskFieldScope.template_id == template_id,
            )
        )
        modes = {row.template_field_id: row.access_mode for row in scopes}
    else:
        modes = {field.id: "editable" for field in fields}

    editable_ids: list[int] = []
    editable_keys: list[str] = []
    readonly_ids: list[int] = []
    readonly_keys: list[str] = []
    items: list[FieldAccessItem] = []
    for field in fields:
        mode = modes.get(field.id)
        if mode not in {"editable", "readonly"}:
            continue
        items.append(
            FieldAccessItem(
                template_field_id=field.id,
                field_key=field.field_key,
                access_mode=cast(Any, mode),
            )
        )
        if mode == "editable":
            editable_ids.append(field.id)
            editable_keys.append(field.field_key)
        else:
            readonly_ids.append(field.id)
            readonly_keys.append(field.field_key)

    return TaskFieldScopeSet(
        is_scoped=scoped,
        editable_field_ids=frozenset(editable_ids),
        editable_field_keys=frozenset(editable_keys),
        readonly_field_ids=frozenset(readonly_ids),
        readonly_field_keys=frozenset(readonly_keys),
        field_access=tuple(items),
    )


def _patch_if_imported(
    monkeypatch: pytest.MonkeyPatch, module_name: str, attr: str, value: object
) -> None:
    try:
        module = importlib.import_module(module_name)
    except ModuleNotFoundError:
        return
    if hasattr(module, attr):
        monkeypatch.setattr(module, attr, value)


@pytest.fixture(autouse=True)
def stub_unmerged_task_collaborators(monkeypatch: pytest.MonkeyPatch) -> None:
    """Provide contract-accurate doubles until TV2 (`access.py`) and TV4 (`scope.py`) merge."""
    if _is_unimplemented(access_module.get_assignment_access):
        monkeypatch.setattr(access_module, "get_assignment_access", _assignment_access_double)
        for module_name in (
            "app.modules.submissions.router",
            "app.modules.submissions.service",
            "app.modules.rendering.router",
            "app.modules.rendering.service",
        ):
            _patch_if_imported(
                monkeypatch, module_name, "get_assignment_access", _assignment_access_double
            )

    if _is_unimplemented(scope_module.resolve_task_field_scope):
        monkeypatch.setattr(scope_module, "resolve_task_field_scope", _field_scope_double)
        for module_name in (
            "app.modules.submissions.router",
            "app.modules.submissions.service",
            "app.modules.rendering.router",
            "app.modules.rendering.service",
        ):
            _patch_if_imported(
                monkeypatch, module_name, "resolve_task_field_scope", _field_scope_double
            )
