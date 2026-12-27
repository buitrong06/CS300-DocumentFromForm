"""Static Task payloads behind the TV2 read routes' `/mock` twins (Owner: TV2).

These mirror the real contract shapes exactly (``Page``, ``TaskSummary``,
``AssignmentView``, ``TaskDetail``) so the frontend types are unchanged; the
``MOCK_DATA`` badge in the UI is driven by the demo switch, not by the payload.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import cast

from pydantic import BaseModel

from app.contracts.workspace_workflow import (
    AssignmentStatus,
    AssignmentView,
    TaskCapabilities,
    TaskDetail,
    TaskStatus,
    TaskSummary,
)
from app.modules.demo.mock_data import page_mock
from app.modules.templates.lifecycle import TemplateSummary
from app.shared.pagination import Page

REFERENCE_NOW = datetime(2026, 12, 5, 9, 15, tzinfo=UTC)

WORKSPACE_ID = 1
WORKSPACE_NAME = "Ban Tổ chức"
ASSIGNER_ID = 1
TEMPLATE_ID = 11
TEMPLATE_NAME = "Tờ trình kinh phí"
MY_ASSIGNEE_ID = 2
MY_ASSIGNEE_NAME = "Phó ban Chi"
OTHER_ASSIGNEE_ID = 3
OTHER_ASSIGNEE_NAME = "Phó ban Khánh"
MY_DRAFT_ID = 501
OTHER_DRAFT_ID = 502
MY_SUBMISSION_ID = 902

ALL_STATUSES = (
    "assigned",
    "in_progress",
    "submitted",
    "approved",
    "revision_needed",
    "cancelled",
)


def _at(hours_before: int) -> datetime:
    return REFERENCE_NOW - timedelta(hours=hours_before)


class MockTaskSummary(TaskSummary):
    """Assigner identity used by the same cards as the real list response."""

    assigner_id: int
    assigner_display_name: str


class MyAssignmentItemMock(BaseModel):
    task: MockTaskSummary
    assignment: AssignmentView


class SubtaskProgressMock(BaseModel):
    task_id: int
    counts_by_status: dict[str, int]
    overdue_count: int


class TaskProgressMock(BaseModel):
    assignments: list[AssignmentView]
    counts_by_status: dict[str, int]
    overdue_count: int
    subtasks: list[SubtaskProgressMock]


def _summary(
    *,
    task_id: int,
    title: str,
    status: str,
    due_at: datetime | None,
    created_hours_ago: int,
) -> TaskSummary:
    return TaskSummary(
        id=task_id,
        workspace_id=WORKSPACE_ID,
        workspace_name=WORKSPACE_NAME,
        template_id=TEMPLATE_ID,
        template_name=TEMPLATE_NAME,
        title=title,
        kind="task",
        status=cast(TaskStatus, status),
        due_at=due_at,
        created_at=_at(created_hours_ago),
    )


def _card_summary(
    *,
    task_id: int,
    title: str,
    status: str,
    due_at: datetime | None,
    created_hours_ago: int,
) -> MockTaskSummary:
    summary = _summary(
        task_id=task_id,
        title=title,
        status=status,
        due_at=due_at,
        created_hours_ago=created_hours_ago,
    )
    return MockTaskSummary(
        **summary.model_dump(),
        assigner_id=ASSIGNER_ID,
        assigner_display_name="Trưởng ban Bình",
    )


def _assignment(
    *,
    assignment_id: int,
    task_id: int,
    assignee_id: int,
    assignee_name: str,
    status: str,
    overdue: bool,
    draft_id: int | None,
    latest_submission_id: int | None = None,
) -> AssignmentView:
    return AssignmentView(
        id=assignment_id,
        task_id=task_id,
        assignee_id=assignee_id,
        assignee_display_name=assignee_name,
        status=cast(AssignmentStatus, status),
        overdue=overdue,
        updated_at=_at(3),
        draft_id=draft_id,
        latest_submission_id=latest_submission_id,
    )


def _my_task_summary() -> MockTaskSummary:
    return _card_summary(
        task_id=1,
        title="Lập tờ trình kinh phí MHX",
        status="active",
        due_at=REFERENCE_NOW + timedelta(days=2),
        created_hours_ago=30,
    )


def my_assignments_payload() -> Page[MyAssignmentItemMock]:
    return Page[MyAssignmentItemMock](
        items=[
            MyAssignmentItemMock(
                task=_my_task_summary(),
                assignment=_assignment(
                    assignment_id=101,
                    task_id=1,
                    assignee_id=MY_ASSIGNEE_ID,
                    assignee_name=MY_ASSIGNEE_NAME,
                    status="in_progress",
                    overdue=False,
                    draft_id=MY_DRAFT_ID,
                ),
            ),
            MyAssignmentItemMock(
                task=_card_summary(
                    task_id=2,
                    title="Kế hoạch truyền thông quý IV",
                    status="active",
                    due_at=_at(24),
                    created_hours_ago=80,
                ),
                assignment=_assignment(
                    assignment_id=102,
                    task_id=2,
                    assignee_id=MY_ASSIGNEE_ID,
                    assignee_name=MY_ASSIGNEE_NAME,
                    status="assigned",
                    overdue=True,
                    draft_id=503,
                ),
            ),
            MyAssignmentItemMock(
                task=_card_summary(
                    task_id=3,
                    title="Báo cáo tổng kết năm",
                    status="active",
                    due_at=REFERENCE_NOW + timedelta(days=9),
                    created_hours_ago=200,
                ),
                assignment=_assignment(
                    assignment_id=103,
                    task_id=3,
                    assignee_id=MY_ASSIGNEE_ID,
                    assignee_name=MY_ASSIGNEE_NAME,
                    status="approved",
                    overdue=False,
                    draft_id=504,
                    latest_submission_id=MY_SUBMISSION_ID,
                ),
            ),
        ],
        next_cursor=None,
    )


def task_detail_payload(task_id: int) -> TaskDetail:
    summary = _my_task_summary() if task_id == 1 else _summary(
        task_id=task_id,
        title="Lập tờ trình kinh phí MHX",
        status="active",
        due_at=REFERENCE_NOW + timedelta(days=2),
        created_hours_ago=30,
    )
    return TaskDetail(
        task=summary,
        instructions="Hoàn thiện đầy đủ nội dung tờ trình; mục kinh phí do việc con cung cấp.",
        assigner_id=ASSIGNER_ID,
        assigner_display_name="Trưởng ban Bình",
        my_assignment=_assignment(
            assignment_id=101,
            task_id=summary.id,
            assignee_id=MY_ASSIGNEE_ID,
            assignee_name=MY_ASSIGNEE_NAME,
            status="in_progress",
            overdue=False,
            draft_id=MY_DRAFT_ID,
        ),
        capabilities=TaskCapabilities(
            can_cancel=True,
            can_view_progress=True,
            can_view_submissions=True,
            can_create_subtask=True,
            can_apply=True,
            can_view_discussion=True,
            can_comment=True,
        ),
    )


def _assignments_for_progress(task_id: int) -> list[AssignmentView]:
    return [
        _assignment(
            assignment_id=101,
            task_id=task_id,
            assignee_id=MY_ASSIGNEE_ID,
            assignee_name=MY_ASSIGNEE_NAME,
            status="in_progress",
            overdue=False,
            draft_id=MY_DRAFT_ID,
        ),
        _assignment(
            assignment_id=102,
            task_id=task_id,
            assignee_id=OTHER_ASSIGNEE_ID,
            assignee_name=OTHER_ASSIGNEE_NAME,
            status="assigned",
            overdue=False,
            draft_id=OTHER_DRAFT_ID,
        ),
        _assignment(
            assignment_id=103,
            task_id=task_id,
            assignee_id=4,
            assignee_name="Thành viên Dũng",
            status="submitted",
            overdue=False,
            draft_id=505,
            latest_submission_id=903,
        ),
    ]


def task_progress_payload(task_id: int) -> TaskProgressMock:
    assignments = _assignments_for_progress(task_id)
    counts = {status: 0 for status in ALL_STATUSES}
    for assignment in assignments:
        counts[assignment.status] += 1
    return TaskProgressMock(
        assignments=assignments,
        counts_by_status=counts,
        overdue_count=0,
        subtasks=[
            SubtaskProgressMock(
                task_id=51,
                counts_by_status={
                    **{status: 0 for status in ALL_STATUSES},
                    "approved": 1,
                },
                overdue_count=0,
            )
        ],
    )


_MOCK_TASK_TITLES: list[tuple[str, str]] = [
    ("Lập tờ trình kinh phí MHX", "active"),
    ("Kế hoạch truyền thông quý IV", "active"),
    ("Báo cáo tổng kết năm", "cancelled"),
    ("Dự thảo quy chế chi tiêu nội bộ", "active"),
    ("Tờ trình mua sắm thiết bị", "active"),
    ("Kế hoạch tổ chức hội thảo", "active"),
    ("Báo cáo tài chính quý III", "active"),
    ("Đề án chuyển đổi số", "active"),
    ("Biên bản họp Ban Thường vụ", "active"),
    ("Kế hoạch kiểm tra nội bộ", "cancelled"),
    ("Tờ trình bổ nhiệm nhân sự", "active"),
    ("Báo cáo thực hiện nhiệm vụ", "active"),
    ("Dự thảo thông báo nghỉ lễ", "active"),
    ("Kế hoạch đào tạo cán bộ", "active"),
    ("Tờ trình thanh quyết toán", "active"),
    ("Báo cáo đánh giá chỉ số hài lòng", "cancelled"),
    ("Kế hoạch phối hợp liên ngành", "active"),
    ("Tờ trình điều chỉnh dự toán", "active"),
    ("Báo cáo rà soát văn bản", "active"),
    ("Kế hoạch tuyên truyền pháp luật", "active"),
]

MOCK_WORKSPACE_TASK_COUNT = 20


def mock_workspace_task_rows(workspace_id: int) -> list[MockTaskSummary]:
    """The full demo Task list of one Workspace, newest first and varied per id."""
    shift = max(workspace_id - 1, 0) % len(_MOCK_TASK_TITLES)
    rotated = _MOCK_TASK_TITLES[shift:] + _MOCK_TASK_TITLES[:shift]
    rows: list[MockTaskSummary] = []
    for index, (title, status) in enumerate(rotated):
        # Newest first: the first row was created an hour ago, then +13h each.
        rows.append(
            _card_summary(
                task_id=workspace_id * 100 + index + 1,
                title=title,
                status=status,
                due_at=(REFERENCE_NOW + timedelta(days=3 + (index % 9))) if index % 4 else None,
                created_hours_ago=1 + index * 13,
            )
        )
    return rows


def workspace_tasks_payload(
    workspace_id: int, cursor: str | None = None, limit: int = 8
) -> Page[MockTaskSummary]:
    page, next_cursor = page_mock(mock_workspace_task_rows(workspace_id), cursor, limit)
    return Page[MockTaskSummary](items=page, next_cursor=next_cursor)


def templates_payload() -> list[TemplateSummary]:
    return [
        TemplateSummary(
            id=TEMPLATE_ID,
            name=TEMPLATE_NAME,
            version=1,
            status="published",
            source_type="preset",
            created_at=_at(400),
            published_at=_at(390),
            updated_at=_at(390),
        ),
        TemplateSummary(
            id=12,
            name="Kế hoạch truyền thông",
            version=2,
            status="published",
            source_type="uploaded_docx",
            created_at=_at(300),
            published_at=_at(290),
            updated_at=_at(290),
        ),
        TemplateSummary(
            id=13,
            name="Báo cáo tổng kết (bản nháp)",
            version=1,
            status="draft",
            source_type="preset",
            created_at=_at(100),
            published_at=None,
            updated_at=_at(100),
        ),
    ]
