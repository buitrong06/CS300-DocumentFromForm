from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.contracts.workspace_workflow import FieldAccessItem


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
    raise NotImplementedError("Implemented by TV4 in feat/b-subtasks-scope")
