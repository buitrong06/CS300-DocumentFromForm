from datetime import UTC, datetime
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core.models import (
    ActivityEvent,
    DocumentDraft,
    DocumentTemplate,
    Task,
    TaskAssignment,
    User,
    Workspace,
    WorkspaceMember,
)
from app.modules.auth.dependencies import ActiveUserId, Database
from app.modules.workspaces.schemas import (
    AssignedTaskView,
    MemberRequest,
    MemberView,
    OutgoingTaskView,
    TaskRequest,
    WorkspaceDetail,
    WorkspaceRequest,
    WorkspaceView,
)

router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])


def membership_view(workspace: Workspace, member: WorkspaceMember) -> WorkspaceView:
    return WorkspaceView(
        id=workspace.id,
        name=workspace.name,
        role="admin" if member.role == "admin" else "member",
        can_assign=member.role == "admin" or member.can_assign,
    )


def require_membership(db: Session, workspace_id: int, user_id: int) -> WorkspaceView:
    row = db.execute(
        select(Workspace, WorkspaceMember)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(Workspace.id == workspace_id, WorkspaceMember.user_id == user_id)
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Workspace not found")
    return membership_view(row.Workspace, row.WorkspaceMember)


@router.get("")
def list_workspaces(user_id: ActiveUserId, db: Database) -> list[WorkspaceView]:
    with db.begin():
        rows = db.execute(
            select(Workspace, WorkspaceMember)
            .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
            .where(WorkspaceMember.user_id == user_id)
            .order_by(Workspace.name, Workspace.id)
        )
        return [membership_view(workspace, member) for workspace, member in rows]


@router.post("", status_code=201)
def create_workspace(
    payload: WorkspaceRequest, user_id: ActiveUserId, db: Database
) -> WorkspaceView:
    with db.begin():
        workspace = Workspace(name=payload.name, slug=uuid4().hex, created_by=user_id)
        db.add(workspace)
        db.flush()
        member = WorkspaceMember(
            workspace_id=workspace.id, user_id=user_id, role="admin", can_assign=True
        )
        db.add(member)
        return membership_view(workspace, member)


@router.get("/{workspace_id}")
def get_workspace(workspace_id: int, user_id: ActiveUserId, db: Database) -> WorkspaceDetail:
    with db.begin():
        workspace = require_membership(db, workspace_id, user_id)
        members = []
        if workspace.can_assign:
            rows = db.execute(
                select(User, WorkspaceMember)
                .join(WorkspaceMember, WorkspaceMember.user_id == User.id)
                .where(WorkspaceMember.workspace_id == workspace_id, User.is_active)
                .order_by(User.display_name, User.id)
            )
            members = [
                MemberView(
                    id=user.id,
                    display_name=user.display_name,
                    email=user.email,
                    role="admin" if member.role == "admin" else "member",
                    can_assign=member.can_assign,
                )
                for user, member in rows
            ]
        assigned = db.execute(
            select(Task, TaskAssignment)
            .join(TaskAssignment, TaskAssignment.task_id == Task.id)
            .join(DocumentDraft, DocumentDraft.id == TaskAssignment.draft_id)
            .where(
                Task.workspace_id == workspace_id,
                Task.parent_assignment_id.is_(None),
                TaskAssignment.assignee_id == user_id,
                DocumentDraft.owner_id == user_id,
                DocumentDraft.template_id == Task.template_id,
                DocumentDraft.is_personal.is_(False),
                DocumentDraft.deleted_at.is_(None),
                Task.status == "active",
                TaskAssignment.status != "cancelled",
            )
            .order_by(Task.created_at.desc(), Task.id.desc())
        )
        outgoing = db.execute(
            select(Task, func.count(TaskAssignment.id))
            .join(TaskAssignment, TaskAssignment.task_id == Task.id)
            .where(
                Task.workspace_id == workspace_id,
                Task.parent_assignment_id.is_(None),
                Task.assigner_id == user_id,
            )
            .group_by(Task.id)
            .order_by(Task.created_at.desc(), Task.id.desc())
        )
        return WorkspaceDetail(
            **workspace.model_dump(),
            members=members,
            assigned_tasks=[
                AssignedTaskView(
                    id=task.id,
                    title=task.title,
                    instructions=task.instructions,
                    due_at=task.due_at,
                    status=assignment.status,
                    assignment_id=assignment.id,
                    draft_id=assignment.draft_id,
                )
                for task, assignment in assigned
            ],
            outgoing_tasks=[
                OutgoingTaskView(
                    id=task.id,
                    title=task.title,
                    instructions=task.instructions,
                    due_at=task.due_at,
                    status=task.status,
                    recipient_count=count,
                )
                for task, count in outgoing
            ],
        )


@router.post("/{workspace_id}/members")
def add_member(
    workspace_id: int, payload: MemberRequest, user_id: ActiveUserId, db: Database
) -> MemberView:
    with db.begin():
        workspace = require_membership(db, workspace_id, user_id)
        if workspace.role != "admin":
            raise HTTPException(status_code=403, detail="Workspace admin access required")
        user = db.scalar(select(User).where(User.email == payload.email, User.is_active))
        if user is None:
            raise HTTPException(
                status_code=404, detail="An active account with this email was not found"
            )
        db.execute(
            insert(WorkspaceMember)
            .values(
                workspace_id=workspace.id,
                user_id=user.id,
                role="member",
                can_assign=payload.can_assign,
            )
            .on_conflict_do_nothing(index_elements=["workspace_id", "user_id"])
        )
        member = db.scalars(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == user.id,
            )
        ).one()
        return MemberView(
            id=user.id,
            display_name=user.display_name,
            email=user.email,
            role="admin" if member.role == "admin" else "member",
            can_assign=member.can_assign,
        )


@router.post("/{workspace_id}/tasks", status_code=201)
def create_task(
    workspace_id: int, payload: TaskRequest, user_id: ActiveUserId, db: Database
) -> OutgoingTaskView:
    with db.begin():
        workspace = require_membership(db, workspace_id, user_id)
        if not workspace.can_assign:
            raise HTTPException(status_code=403, detail="Task assignment permission required")
        if payload.due_at <= datetime.now(UTC):
            raise HTTPException(status_code=422, detail="The deadline must be in the future")
        template_id = db.scalar(
            select(DocumentTemplate.id).where(
                DocumentTemplate.id == payload.template_id,
                DocumentTemplate.owner_id == user_id,
                DocumentTemplate.status == "published",
            )
        )
        if template_id is None:
            raise HTTPException(status_code=422, detail="Select a published Template you own")
        member_ids = set(
            db.scalars(
                select(WorkspaceMember.user_id)
                .join(User, WorkspaceMember.user_id == User.id)
                .where(
                    WorkspaceMember.workspace_id == workspace_id,
                    WorkspaceMember.user_id.in_(payload.assignee_ids),
                    User.is_active,
                )
            )
        )
        if member_ids != set(payload.assignee_ids):
            raise HTTPException(status_code=422, detail="Select active Workspace members only")

        task = Task(
            workspace_id=workspace_id,
            assigner_id=user_id,
            template_id=template_id,
            title=payload.title,
            instructions=payload.instructions or None,
            due_at=payload.due_at,
        )
        drafts = [
            DocumentDraft(
                template_id=template_id, owner_id=assignee, title=task.title, is_personal=False
            )
            for assignee in payload.assignee_ids
        ]
        db.add_all([task, *drafts])
        db.flush()
        assignments = [
            TaskAssignment(task_id=task.id, assignee_id=draft.owner_id, draft_id=draft.id)
            for draft in drafts
        ]
        db.add_all(assignments)
        db.flush()
        db.add(
            ActivityEvent(
                workspace_id=workspace_id,
                task_id=task.id,
                actor_id=user_id,
                event_type="TaskAssigned",
                entity_type="task",
                entity_id=task.id,
            )
        )
        db.add_all(
            [
                ActivityEvent(
                    workspace_id=workspace_id,
                    task_id=task.id,
                    actor_id=user_id,
                    event_type="AssignmentCreated",
                    entity_type="assignment",
                    entity_id=assignment.id,
                )
                for assignment in assignments
            ]
        )
        return OutgoingTaskView(
            id=task.id,
            title=task.title,
            instructions=task.instructions,
            due_at=task.due_at,
            status=task.status,
            recipient_count=len(assignments),
        )
