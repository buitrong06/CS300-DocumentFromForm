"""Static demo payloads for the Group B placeholder screens (Owner: TV2).

Every response is tagged with ``mock_data`` / ``mock_label`` so the UI can show a
``MOCK_DATA`` badge and nobody mistakes the records for real ones. Values are
fixed (no ``datetime.now()``) so tests stay deterministic.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel

from app.contracts.workspace_workflow import WorkspaceCapabilities, WorkspaceMembershipView

MOCK_LABEL = "MOCK_DATA"

ReferenceNow = datetime(2026, 12, 5, 9, 15, tzinfo=UTC)


def _at(hours_before: int) -> datetime:
    from datetime import timedelta

    return ReferenceNow - timedelta(hours=hours_before)


def parse_mock_cursor(cursor: str | None) -> int:
    """Offset carried by a demo ``next_cursor``; anything else starts at 0."""
    if cursor is None or cursor == "":
        return 0
    prefix, _, value = cursor.partition(":")
    if prefix != "mock" or not value.isdigit():
        raise ValueError("invalid mock cursor")
    return int(value)


def page_mock[T](items: list[T], cursor: str | None, per_page: int) -> tuple[list[T], str | None]:
    """One keyset-free page of a demo list plus the cursor of the next one."""
    start = parse_mock_cursor(cursor)
    page = items[start : start + per_page]
    next_cursor = f"mock:{start + per_page}" if start + per_page < len(items) else None
    return page, next_cursor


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
    next_cursor: str | None = None


class MockWorkspaceDetail(MockEnvelope):
    """`WorkspaceView` shape for one demo workspace, so list -> detail needs no DB."""

    id: int
    slug: str
    name: str
    created_at: datetime
    membership: WorkspaceMembershipView
    capabilities: WorkspaceCapabilities
    member_count: int


class MemberRowMock(BaseModel):
    user_id: int
    display_name: str
    role: str
    can_assign: bool
    is_active: bool


class MockMembers(MockEnvelope):
    items: list[MemberRowMock]
    next_cursor: str | None = None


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


MOCK_WORKSPACE_COUNT = 20
MOCK_MEMBERS_PER_WORKSPACE = 20

# (name, role, member_count) — realistic Vietnamese organizational units.
_MOCK_WORKSPACE_SEED: list[tuple[str, str, int]] = [
    ("Ban Tổ chức", "admin", 5),
    ("Đội Kinh phí", "member", 3),
    ("Ban Truyền thông", "member", 4),
    ("Phòng Hành chính", "admin", 8),
    ("Ban Thi đua Khen thưởng", "member", 6),
    ("Đoàn Thanh niên Khoa Kinh tế", "admin", 12),
    ("Phòng Đào tạo", "member", 7),
    ("Ban Kiểm tra", "member", 2),
    ("Hội Sinh viên", "admin", 9),
    ("Phòng Công tác Sinh viên", "member", 5),
    ("Ban Thư ký", "member", 3),
    ("Đội Quản lý Tài sản", "admin", 4),
    ("Phòng Kế hoạch Tài chính", "member", 10),
    ("Ban Đối ngoại", "member", 6),
    ("Phòng Công nghệ Thông tin", "admin", 11),
    ("Ban Tuyên giáo", "member", 4),
    ("Đội Tổ chức Sự kiện", "member", 7),
    ("Phòng Nghiên cứu Khoa học", "member", 5),
    ("Ban Vận động Quỹ", "member", 3),
    ("Phòng Quản trị Cơ sở", "admin", 6),
]


def mock_workspace_cards() -> list[WorkspaceCardMock]:
    """The full demo workspace list, generated from the seed (no randomness)."""
    return [
        WorkspaceCardMock(id=index + 1, name=name, role=role, member_count=count)
        for index, (name, role, count) in enumerate(_MOCK_WORKSPACE_SEED)
    ]


def workspaces_payload(cursor: str | None = None, limit: int = 8) -> MockWorkspaces:
    """One page of demo workspace cards; ``next_cursor`` pulls the following page."""
    page, next_cursor = page_mock(mock_workspace_cards(), cursor, limit)
    return MockWorkspaces(items=page, next_cursor=next_cursor)


def workspace_detail_payload(workspace_id: int) -> MockWorkspaceDetail | None:
    """Demo workspace detail; ``None`` when the id is not one of the demo cards."""
    card = next((item for item in mock_workspace_cards() if item.id == workspace_id), None)
    if card is None:
        return None
    return MockWorkspaceDetail(
        id=card.id,
        slug=f"mock-workspace-{card.id}",
        name=card.name,
        created_at=ReferenceNow,
        membership=WorkspaceMembershipView(
            role="admin" if card.role == "admin" else "member",
            can_assign=card.role == "admin",
        ),
        capabilities=WorkspaceCapabilities(can_manage_members=True, can_assign=True),
        member_count=card.member_count,
    )


_MOCK_MEMBER_SEED: list[tuple[str, str, bool, bool]] = [
    ("Trưởng ban Bình", "admin", True, True),
    ("Phó ban Chi", "member", False, True),
    ("Phó ban Khánh", "member", True, True),
    ("Thành viên Dũng", "member", False, True),
    ("Thành viên Hoa", "member", False, True),
    ("Thành viên Lan", "member", True, True),
    ("Thành viên Minh", "member", False, True),
    ("Thành viên Ngọc", "member", False, True),
    ("Thành viên Phúc", "member", False, True),
    ("Thành viên Quyên", "member", False, True),
    ("Thành viên Sơn", "member", True, True),
    ("Thành viên Trang", "member", False, True),
    ("Thành viên Tuấn", "member", False, True),
    ("Thành viên Vân", "member", False, True),
    ("Thành viên Vy", "member", False, True),
    ("Thành viên Anh", "member", False, True),
    ("Thành viên Bảo", "member", False, True),
    ("Thành viên Cường", "member", False, False),
    ("Thành viên Hà", "member", False, True),
    ("Thành viên Khoa", "member", False, False),
]


def mock_member_rows(workspace_id: int) -> list[MemberRowMock]:
    """The full demo member list of one workspace, shifted per id so lists differ."""
    shift = max(workspace_id - 1, 0) % len(_MOCK_MEMBER_SEED)
    rotated = _MOCK_MEMBER_SEED[shift:] + _MOCK_MEMBER_SEED[:shift]
    return [
        MemberRowMock(
            user_id=workspace_id * 100 + index,
            display_name=name,
            role=role,
            can_assign=can_assign,
            is_active=is_active,
        )
        for index, (name, role, can_assign, is_active) in enumerate(rotated, start=1)
    ]


def members_payload(
    workspace_id: int = 1, cursor: str | None = None, limit: int = 8
) -> MockMembers:
    """One page of demo members; ``next_cursor`` pulls the following page."""
    page, next_cursor = page_mock(mock_member_rows(workspace_id), cursor, limit)
    return MockMembers(items=page, next_cursor=next_cursor)
