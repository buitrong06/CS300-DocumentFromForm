from datetime import datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator

UserId = Annotated[int, Field(gt=0)]


class WorkspaceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=160)


class MemberRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    email: str = Field(min_length=1, max_length=255)
    can_assign: bool = False


class TaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=500)
    template_id: int = Field(gt=0)
    assignee_ids: list[UserId] = Field(min_length=1)
    instructions: str = Field(default="", max_length=4000)
    due_at: AwareDatetime

    @field_validator("assignee_ids")
    @classmethod
    def distinct_recipients(cls, ids: list[int]) -> list[int]:
        if len(set(ids)) != len(ids):
            raise ValueError("Each recipient may be selected only once")
        return ids


class WorkspaceView(BaseModel):
    id: int
    name: str
    role: Literal["admin", "member"]
    can_assign: bool


class MemberView(BaseModel):
    id: int
    display_name: str
    email: str
    role: Literal["admin", "member"]
    can_assign: bool


class TaskView(BaseModel):
    id: int
    title: str
    instructions: str | None
    due_at: datetime | None
    status: str


class AssignedTaskView(TaskView):
    assignment_id: int
    draft_id: int


class OutgoingTaskView(TaskView):
    recipient_count: int


class WorkspaceDetail(WorkspaceView):
    members: list[MemberView]
    assigned_tasks: list[AssignedTaskView]
    outgoing_tasks: list[OutgoingTaskView]
