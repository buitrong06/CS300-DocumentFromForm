from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, cast

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.contracts.workspace_workflow import FieldAccessItem
from app.core.models import Task, TaskFieldScope, TemplateField


@dataclass(frozen=True)
class TaskFieldScopeSet:
    is_scoped: bool
    editable_field_ids: frozenset[int]
    editable_field_keys: frozenset[str]
    readonly_field_ids: frozenset[int]
    readonly_field_keys: frozenset[str]
    field_access: tuple[FieldAccessItem, ...]

    @property
    def visible_field_ids(self) -> frozenset[int]:
        return self.editable_field_ids | self.readonly_field_ids

    @property
    def visible_field_keys(self) -> frozenset[str]:
        return self.editable_field_keys | self.readonly_field_keys


def resolve_task_field_scope(
    db: Session,
    task_id: int,
    template_id: int,
) -> TaskFieldScopeSet:
    """Resolve editable/readonly field scope for a Root Task or Subtask (Owner: TV4)."""
    task = db.scalar(select(Task).where(Task.id == task_id, Task.template_id == template_id))
    if task is None:
        raise ValueError(f"Task {task_id} with template {template_id} not found")

    fields = list(
        db.scalars(
            select(TemplateField)
            .where(TemplateField.template_id == template_id)
            .order_by(TemplateField.display_order.asc(), TemplateField.id.asc())
        )
    )

    if task.parent_assignment_id is None:
        editable_ids = frozenset(field.id for field in fields)
        editable_keys = frozenset(field.field_key for field in fields)
        field_access = tuple(
            FieldAccessItem(
                template_field_id=field.id,
                field_key=field.field_key,
                access_mode="editable",
            )
            for field in fields
        )
        return TaskFieldScopeSet(
            is_scoped=False,
            editable_field_ids=editable_ids,
            editable_field_keys=editable_keys,
            readonly_field_ids=frozenset(),
            readonly_field_keys=frozenset(),
            field_access=field_access,
        )

    scope_rows = list(
        db.scalars(
            select(TaskFieldScope).where(
                TaskFieldScope.task_id == task_id,
                TaskFieldScope.template_id == template_id,
            )
        )
    )
    mode_by_field_id: dict[int, Literal["editable", "readonly"]] = {
        row.template_field_id: cast(Literal["editable", "readonly"], row.access_mode)
        for row in scope_rows
    }

    editable_id_list: list[int] = []
    editable_key_list: list[str] = []
    readonly_id_list: list[int] = []
    readonly_key_list: list[str] = []
    access_items: list[FieldAccessItem] = []

    for field in fields:
        mode = mode_by_field_id.get(field.id)
        if mode is None:
            continue
        if mode == "editable":
            editable_id_list.append(field.id)
            editable_key_list.append(field.field_key)
        else:
            readonly_id_list.append(field.id)
            readonly_key_list.append(field.field_key)
        access_items.append(
            FieldAccessItem(
                template_field_id=field.id,
                field_key=field.field_key,
                access_mode=mode,
            )
        )

    return TaskFieldScopeSet(
        is_scoped=True,
        editable_field_ids=frozenset(editable_id_list),
        editable_field_keys=frozenset(editable_key_list),
        readonly_field_ids=frozenset(readonly_id_list),
        readonly_field_keys=frozenset(readonly_key_list),
        field_access=tuple(access_items),
    )
