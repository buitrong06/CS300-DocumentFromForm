from typing import Annotated, cast

from app.contracts._base import ContractModel, EntityId
from app.contracts.workspace_workflow import (
    CommentMentionInput,
    MentionType,
    TaskCommentView,
)
from app.core.db import get_db
from app.modules.auth.dependencies import CurrentUserId
from app.modules.demo.guard import require_mock_mode
from app.modules.demo.mock_data import MockComments, comments_payload
from app.modules.tasks import comments_service
from app.modules.tasks.comments_service import MentionOption
from app.shared.errors import raise_api_error
from app.shared.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, Page
from fastapi import APIRouter, Depends, Query
from pydantic import Field, ValidationError, ValidatorFunctionWrapHandler, WrapValidator
from sqlalchemy.orm import Session

# Owner: TV1 (UC-B07 two-channel task comments & mention-options per DEC-026).
router = APIRouter(prefix="/api", tags=["task-comments"])

Database = Annotated[Session, Depends(get_db)]
PageLimit = Annotated[int, Query(ge=1, le=MAX_PAGE_LIMIT)]


def _validate_mention_inputs(
    value: object,
    handler: ValidatorFunctionWrapHandler,
) -> list[CommentMentionInput]:
    try:
        return cast(list[CommentMentionInput], handler(value))
    except ValidationError:
        raise_api_error(422, "INVALID_MENTION", "Invalid mention data.")


class CommentCreate(ContractModel):
    body: str
    assignment_id: EntityId | None = None
    mentions: Annotated[
        list[CommentMentionInput], WrapValidator(_validate_mention_inputs)
    ] = Field(default_factory=list)


@router.get("/tasks/{task_id}/comments")
def list_comments(
    db: Database,
    user_id: CurrentUserId,
    task_id: EntityId,
    assignment_id: EntityId | None = None,
    limit: PageLimit = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> Page[TaskCommentView]:
    return comments_service.list_comments(
        db, user_id, task_id, assignment_id, limit, cursor
    )


@router.post("/tasks/{task_id}/comments", status_code=201)
def create_comment(
    db: Database,
    user_id: CurrentUserId,
    task_id: EntityId,
    payload: CommentCreate,
) -> TaskCommentView:
    return comments_service.create_comment(
        db,
        user_id,
        task_id,
        payload.assignment_id,
        payload.body,
        payload.mentions,
    )


@router.get("/tasks/{task_id}/mention-options")
def list_mention_options(
    db: Database,
    user_id: CurrentUserId,
    task_id: EntityId,
    mention_type: Annotated[MentionType, Query(alias="type")],
    assignment_id: EntityId | None = None,
    q: str | None = None,
    limit: PageLimit = DEFAULT_PAGE_LIMIT,
    cursor: str | None = None,
) -> Page[MentionOption]:
    return comments_service.list_mention_options(
        db,
        user_id,
        task_id,
        assignment_id,
        mention_type,
        q,
        limit,
        cursor,
    )


# THIS IS MOCK. REMOVE BEFORE PRODUCTION.
MockMode = Annotated[None, Depends(require_mock_mode)]


@router.get("/tasks/{task_id}/comments/mock", response_model=MockComments)
def get_mock_task_comments(task_id: int, _: MockMode) -> MockComments:
    """Static shared/private discussion feed for local demos (404 unless AUTH_DEV_BYPASS)."""
    del task_id  # The demo payload is shared across tasks.
    return comments_payload()
