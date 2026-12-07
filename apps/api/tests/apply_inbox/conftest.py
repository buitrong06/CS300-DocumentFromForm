"""Local fixtures for `tests/apply_inbox/` while TV4 (`scope.py`) is unmerged.

`resolve_task_field_scope` is owned by TV4; until it lands, tests use a contract-accurate
double (same rules as `tests/submissions/conftest.py`: Root Tasks are all-editable, Subtasks
follow `task_field_scopes`). The double switches itself off once the real function exists.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, cast

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.workspace_workflow import FieldAccessItem
from app.core.models import Task, TaskFieldScope, TemplateField
from app.modules.submissions import apply_service
from app.modules.tasks import scope as scope_module
from app.modules.tasks.scope import TaskFieldScopeSet


def _is_unimplemented(fn: Callable[..., object]) -> bool:
    try:
        fn(cast(Session, None), 0, 0)
    except NotImplementedError:
        return True
    except Exception:
        return False
    return False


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
        modes = {
            row.template_field_id: row.access_mode
            for row in db.scalars(
                select(TaskFieldScope).where(
                    TaskFieldScope.task_id == task_id, TaskFieldScope.template_id == template_id
                )
            )
        }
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
                template_field_id=field.id, field_key=field.field_key, access_mode=cast(Any, mode)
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


@pytest.fixture(autouse=True)
def stub_unmerged_field_scope(monkeypatch: pytest.MonkeyPatch) -> None:
    if _is_unimplemented(scope_module.resolve_task_field_scope):
        monkeypatch.setattr(scope_module, "resolve_task_field_scope", _field_scope_double)
        monkeypatch.setattr(apply_service, "resolve_task_field_scope", _field_scope_double)
