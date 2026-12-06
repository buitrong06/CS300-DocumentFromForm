"""Static demo payloads for the Group B placeholder screens (Owner: TV2).

Every response is tagged with ``mock_data`` / ``mock_label`` so the UI can show a
``MOCK_DATA`` badge and nobody mistakes the records for real ones. Values are
fixed (no ``datetime.now()``) so tests stay deterministic.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel

MOCK_LABEL = "MOCK_DATA"

ReferenceNow = datetime(2026, 12, 5, 9, 15, tzinfo=UTC)


def _at(hours_before: int) -> datetime:
    from datetime import timedelta

    return ReferenceNow - timedelta(hours=hours_before)


class MockEnvelope(BaseModel):
    mock_data: bool = True
    mock_label: str = MOCK_LABEL


NotificationKind = Literal["assignment_created", "submission_reviewed", "task_cancelled"]


class NotificationItemMock(BaseModel):
    id: int
    kind: NotificationKind
    title: str
    body: str
    created_at: datetime
    read: bool


class MockNotifications(MockEnvelope):
    items: list[NotificationItemMock]


def notifications_payload() -> MockNotifications:
    return MockNotifications(
        items=[
            NotificationItemMock(
                id=901,
                kind="assignment_created",
                title="Bạn được giao việc mới",
                body="Lập tờ trình kinh phí MHX · Hạn 12/12/2026",
                created_at=_at(2),
                read=False,
            ),
            NotificationItemMock(
                id=902,
                kind="submission_reviewed",
                title="Bài nộp đã được duyệt",
                body="Việc con “Tính mục kinh phí dự kiến” đã được Phó ban Chi duyệt.",
                created_at=_at(20),
                read=False,
            ),
            NotificationItemMock(
                id=903,
                kind="task_cancelled",
                title="Công việc đã bị hủy",
                body="“Tờ trình kinh phí quý III” đã bị Trưởng ban Bình hủy.",
                created_at=_at(50),
                read=True,
            ),
        ]
    )


ReviewDecisionLiteral = Literal["approved", "revision_requested"]


class SubmissionRowMock(BaseModel):
    id: int
    public_code: str
    submitter_name: str
    submitted_at: datetime
    decision: ReviewDecisionLiteral | None


class MockSubmissionList(MockEnvelope):
    task_id: int
    items: list[SubmissionRowMock]


class SubmissionSummaryMock(BaseModel):
    id: int
    public_code: str
    task_title: str
    submitter_name: str
    submitted_at: datetime
    decision: ReviewDecisionLiteral | None


class SnapshotFieldMock(BaseModel):
    field_key: str
    label: str
    value: str


class FindingMock(BaseModel):
    code: str
    status: Literal["passed", "failed", "warning"]
    message: str


class MockSubmissionDetail(MockEnvelope):
    submission: SubmissionSummaryMock
    fields: list[SnapshotFieldMock]
    findings: list[FindingMock]


class ApplySourceMock(BaseModel):
    submission_id: int
    label: str
    approved_at: datetime
    field_keys: list[str]


class TargetFieldMock(BaseModel):
    field_key: str
    label: str


class MockApplyOptions(MockEnvelope):
    sources: list[ApplySourceMock]
    target_fields: list[TargetFieldMock]


class CommentMessageMock(BaseModel):
    id: int
    author_name: str
    body: str
    created_at: datetime
    mine: bool


class MockCommentChannels(BaseModel):
    shared: list[CommentMessageMock]
    private: list[CommentMessageMock]


class MockComments(MockEnvelope):
    channels: MockCommentChannels


class WorkspaceCardMock(BaseModel):
    id: int
    name: str
    role: str
    member_count: int


class MockWorkspaces(MockEnvelope):
    items: list[WorkspaceCardMock]


class MemberRowMock(BaseModel):
    user_id: int
    display_name: str
    role: str
    can_assign: bool
    is_active: bool


class MockMembers(MockEnvelope):
    items: list[MemberRowMock]


def submissions_payload(task_id: int) -> MockSubmissionList:
    return MockSubmissionList(
        task_id=task_id,
        items=[
            SubmissionRowMock(
                id=901,
                public_code="SUB-2026-0001",
                submitter_name="Thành viên Dũng",
                submitted_at=_at(30),
                decision="revision_requested",
            ),
            SubmissionRowMock(
                id=902,
                public_code="SUB-2026-0002",
                submitter_name="Thành viên Dũng",
                submitted_at=_at(6),
                decision="approved",
            ),
            SubmissionRowMock(
                id=903,
                public_code="SUB-2026-0003",
                submitter_name="Phó ban Khánh",
                submitted_at=_at(1),
                decision=None,
            ),
        ],
    )


def submission_detail_payload(submission_id: int) -> MockSubmissionDetail:
    return MockSubmissionDetail(
        submission=SubmissionSummaryMock(
            id=submission_id,
            public_code="SUB-2026-0002",
            task_title="Tính mục kinh phí dự kiến",
            submitter_name="Thành viên Dũng",
            submitted_at=_at(6),
            decision="approved",
        ),
        fields=[
            SnapshotFieldMock(
                field_key="ten_chuong_trinh",
                label="Tên chương trình",
                value="Chiến dịch MHX 2026",
            ),
            SnapshotFieldMock(
                field_key="kinh_phi_du_kien",
                label="Kinh phí dự kiến",
                value="15000000",
            ),
            SnapshotFieldMock(
                field_key="de_xuat_lanh_dao",
                label="Đề xuất trình lãnh đạo",
                value="Bổ sung 2 buổi tập huấn tại cơ sở.",
            ),
        ],
        findings=[
            FindingMock(
                code="required.fields",
                status="passed",
                message="Đã điền đủ các trường bắt buộc trong phạm vi được giao.",
            ),
            FindingMock(
                code="money.format",
                status="warning",
                message="Nên ghi kèm đơn vị “đồng” khi trình lãnh đạo.",
            ),
        ],
    )


def apply_options_payload() -> MockApplyOptions:
    return MockApplyOptions(
        sources=[
            ApplySourceMock(
                submission_id=901,
                label="SUB-2026-0001 · Thành viên Dũng",
                approved_at=_at(28),
                field_keys=["kinh_phi_du_kien"],
            ),
            ApplySourceMock(
                submission_id=902,
                label="SUB-2026-0002 · Thành viên Dũng",
                approved_at=_at(5),
                field_keys=["kinh_phi_du_kien", "de_xuat_lanh_dao"],
            ),
        ],
        target_fields=[
            TargetFieldMock(field_key="kinh_phi_du_kien", label="Kinh phí dự kiến"),
            TargetFieldMock(
                field_key="de_xuat_lanh_dao", label="Đề xuất trình lãnh đạo"
            ),
        ],
    )


def comments_payload() -> MockComments:
    return MockComments(
        channels=MockCommentChannels(
            shared=[
                CommentMessageMock(
                    id=801,
                    author_name="Trưởng ban Bình",
                    body="Cả nhóm chốt số liệu trước thứ Sáu nhé.",
                    created_at=_at(26),
                    mine=False,
                ),
                CommentMessageMock(
                    id=802,
                    author_name="Phó ban Chi",
                    body="Mục kinh phí mình đã tách cho việc con.",
                    created_at=_at(24),
                    mine=True,
                ),
                CommentMessageMock(
                    id=803,
                    author_name="Phó ban Khánh",
                    body="Đã ghi chú thêm phần in ấn.",
                    created_at=_at(4),
                    mine=False,
                ),
            ],
            private=[
                CommentMessageMock(
                    id=811,
                    author_name="Trưởng ban Bình",
                    body="Em bổ sung giúp anh bảng dự toán chi tiết.",
                    created_at=_at(12),
                    mine=False,
                ),
                CommentMessageMock(
                    id=812,
                    author_name="Phó ban Chi",
                    body="Dạ em cập nhật trong bản nháp rồi ạ.",
                    created_at=_at(11),
                    mine=True,
                ),
            ],
        )
    )


def workspaces_payload() -> MockWorkspaces:
    return MockWorkspaces(
        items=[
            WorkspaceCardMock(id=1, name="Ban Tổ chức", role="admin", member_count=5),
            WorkspaceCardMock(id=2, name="Đội Kinh phí", role="member", member_count=3),
            WorkspaceCardMock(id=3, name="Ban Truyền thông", role="member", member_count=4),
        ]
    )


def members_payload() -> MockMembers:
    return MockMembers(
        items=[
            MemberRowMock(
                user_id=1,
                display_name="Trưởng ban Bình",
                role="admin",
                can_assign=True,
                is_active=True,
            ),
            MemberRowMock(
                user_id=2,
                display_name="Phó ban Chi",
                role="member",
                can_assign=False,
                is_active=True,
            ),
            MemberRowMock(
                user_id=3,
                display_name="Phó ban Khánh",
                role="member",
                can_assign=True,
                is_active=True,
            ),
            MemberRowMock(
                user_id=4,
                display_name="Thành viên Dũng",
                role="member",
                can_assign=False,
                is_active=True,
            ),
        ]
    )
