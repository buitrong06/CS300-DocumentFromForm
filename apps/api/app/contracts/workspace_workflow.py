from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import Field

from app.contracts._base import ContractModel, EntityId
from app.contracts.submissions import SubmissionSnapshot

WorkspaceRole = Literal["admin", "member"]
TaskKind = Literal["task", "subtask"]
TaskStatus = Literal["active", "cancelled"]
AssignmentStatus = Literal[
    "assigned",
    "in_progress",
    "submitted",
    "approved",
    "revision_needed",
    "cancelled",
]
FieldAccessMode = Literal["editable", "readonly"]
ReviewDecision = Literal["approved", "revision_requested"]
MentionType = Literal["field", "submission"]


class WorkspaceMembershipView(ContractModel):
    role: WorkspaceRole
    can_assign: bool


class WorkspaceCapabilities(ContractModel):
    can_manage_members: bool
    can_assign: bool


class WorkspaceView(ContractModel):
    id: EntityId
    slug: str = Field(min_length=1, max_length=255)
    name: str = Field(min_length=1, max_length=255)
    created_at: datetime
    membership: WorkspaceMembershipView
    capabilities: WorkspaceCapabilities


class WorkspaceMemberView(ContractModel):
    user_id: EntityId
    display_name: str
    role: WorkspaceRole
    can_assign: bool
    is_active: bool


class TaskSummary(ContractModel):
    id: EntityId
    workspace_id: EntityId
    workspace_name: str
    template_id: EntityId
    template_name: str
    title: str
    kind: TaskKind
    status: TaskStatus
    due_at: datetime | None = None
    created_at: datetime


class AssignmentView(ContractModel):
    id: EntityId
    task_id: EntityId
    assignee_id: EntityId
    assignee_display_name: str
    status: AssignmentStatus
    overdue: bool
    updated_at: datetime
    draft_id: EntityId | None = None
    latest_submission_id: EntityId | None = None


class TaskCapabilities(ContractModel):
    can_cancel: bool
    can_view_progress: bool
    can_view_submissions: bool
    can_create_subtask: bool
    can_apply: bool
    can_view_discussion: bool
    can_comment: bool


class TaskDetail(ContractModel):
    task: TaskSummary
    instructions: str | None = None
    assigner_id: EntityId
    assigner_display_name: str
    my_assignment: AssignmentView | None = None
    capabilities: TaskCapabilities


class FieldAccessItem(ContractModel):
    template_field_id: EntityId
    field_key: str
    access_mode: FieldAccessMode


class AssignmentEditorContext(ContractModel):
    task_id: EntityId
    assignment_id: EntityId
    workspace_id: EntityId
    can_submit: bool
    field_access: list[FieldAccessItem]


class ReviewView(ContractModel):
    id: EntityId
    submission_id: EntityId
    reviewer_id: EntityId
    decision: ReviewDecision
    feedback: str | None = None
    created_at: datetime


class SubmissionCapabilities(ContractModel):
    can_review: bool
    can_export: bool


class SubmissionDetail(ContractModel):
    submission: SubmissionSnapshot
    review: ReviewView | None = None
    is_latest: bool
    capabilities: SubmissionCapabilities


class CommentMentionInput(ContractModel):
    offset: int = Field(ge=0)
    length: int = Field(gt=0)
    type: MentionType
    id: EntityId


class CommentMentionView(CommentMentionInput):
    field_key: str | None = None
    label: str | None = None
    public_code: str | None = None


class TaskCommentView(ContractModel):
    id: EntityId
    task_id: EntityId
    assignment_id: EntityId | None = None
    author_id: EntityId
    author_display_name: str
    body: str
    mentions: list[CommentMentionView] = Field(default_factory=list)
    created_at: datetime


class WarningView(ContractModel):
    code: str
    message: str
    template_field_ids: list[EntityId] | None = None
    task_ids: list[EntityId] | None = None


class NotificationView(ContractModel):
    id: EntityId
    event_type: str
    task_id: EntityId | None = None
    submission_id: EntityId | None = None
    title: str
    occurred_at: datetime
    href: str
