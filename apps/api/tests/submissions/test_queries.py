"""Step 1 tests for `app.modules.submissions.queries` (TV3)."""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import delete
from sqlalchemy.orm import Session, sessionmaker

from app.core.models import (
    DocumentDraft,
    DocumentTemplate,
    Submission,
    SubmissionReview,
    Task,
    TaskAssignment,
    User,
    WorkspaceMember,
)
from app.modules.submissions.queries import (
    get_visible_submission,
    list_approved_apply_sources,
)
from tests.fixtures.workspace_workflow import (
    WorkflowScenario,
    workflow_scenario,
    workflow_sessions,
)

__all__ = ["workflow_scenario", "workflow_sessions"]


def _seed_approved_submission(
    db: Session,
    *,
    public_code: str,
    task: Task,
    assignment: TaskAssignment,
    reviewer_id: int,
) -> Submission:
    submission = Submission(
        public_code=public_code,
        task_id=task.id,
        assignment_id=assignment.id,
        submitted_by=assignment.assignee_id,
        template_id=task.template_id,
        source_draft_version=1,
        field_values_snapshot={"kinh_phi_du_kien": "11000000"},
        verification_summary={"gate": {"submit_allowed": True}},
    )
    db.add(submission)
    db.flush()
    assignment.latest_submission_id = submission.id
    assignment.status = "approved"
    db.add(
        SubmissionReview(
            submission_id=submission.id,
            assignment_id=assignment.id,
            reviewer_id=reviewer_id,
            decision="approved",
            feedback="Approved",
        )
    )
    db.flush()
    return submission


def test_get_visible_submission_allows_assigner_and_assignee(
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
) -> None:
    with workflow_sessions() as db:
        for actor in (workflow_scenario.assignee_a, workflow_scenario.subtask_assignee):
            for expected in (
                workflow_scenario.sub_revision_requested,
                workflow_scenario.sub_approved,
            ):
                found = get_visible_submission(db, actor.id, expected.id)
                assert found is not None
                assert found.id == expected.id


def test_get_visible_submission_hides_from_non_participants_and_unknown_ids(
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
) -> None:
    with workflow_sessions() as db:
        for actor in (
            workflow_scenario.assigner,
            workflow_scenario.admin,
            workflow_scenario.assignee_b,
            workflow_scenario.outsider,
        ):
            assert get_visible_submission(db, actor.id, workflow_scenario.sub_approved.id) is None

        assert get_visible_submission(db, workflow_scenario.assignee_a.id, 999_999) is None


def test_get_visible_submission_requires_active_caller_but_preserves_departed_submitter(
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
) -> None:
    # Submitter leaves workspace and is deactivated (DEC-012): historical submission stays readable
    # to the active Assigner, while the departed submitter can no longer access it.
    with workflow_sessions() as db:
        db.execute(
            delete(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workflow_scenario.ws_internal.id,
                WorkspaceMember.user_id == workflow_scenario.subtask_assignee.id,
            )
        )
        submitter = db.get(User, workflow_scenario.subtask_assignee.id)
        assert submitter is not None
        submitter.is_active = False
        db.commit()

    with workflow_sessions() as db:
        assert (
            get_visible_submission(
                db, workflow_scenario.subtask_assignee.id, workflow_scenario.sub_approved.id
            )
            is None
        )
        preserved = get_visible_submission(
            db, workflow_scenario.assignee_a.id, workflow_scenario.sub_approved.id
        )
        assert preserved is not None
        assert preserved.id == workflow_scenario.sub_approved.id

        assignee_a = db.get(User, workflow_scenario.assignee_a.id)
        assert assignee_a is not None
        assignee_a.is_active = False
        db.commit()

    with workflow_sessions() as db:
        assert (
            get_visible_submission(
                db, workflow_scenario.assignee_a.id, workflow_scenario.sub_approved.id
            )
            is None
        )


def test_list_approved_apply_sources_parent_assignee_isolation_ordering_and_empty_filter(
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
) -> None:
    with workflow_sessions() as db:
        # 1. Own root_task submission is approved -> MUST NOT leak into assignee_a's subtask sources
        _seed_approved_submission(
            db,
            public_code="SUB-2026-9101",
            task=workflow_scenario.root_task,
            assignment=workflow_scenario.parent_assignment_a,
            reviewer_id=workflow_scenario.assigner.id,
        )

        # 2. Sibling assignee_b delegates their own subtask -> MUST NOT leak into assignee_a's list
        db.add_all(
            [
                WorkspaceMember(
                    workspace_id=workflow_scenario.ws_internal.id,
                    user_id=workflow_scenario.assignee_b.id,
                    role="admin",
                    can_assign=True,
                ),
            ]
        )
        sibling_subtask = Task(
            workspace_id=workflow_scenario.ws_internal.id,
            assigner_id=workflow_scenario.assignee_b.id,
            template_id=workflow_scenario.template.id,
            parent_assignment_id=workflow_scenario.assignment_b.id,
            title="Subtask của Khánh",
            status="active",
        )
        second_subtask_a = Task(
            workspace_id=workflow_scenario.ws_internal.id,
            assigner_id=workflow_scenario.assignee_a.id,
            template_id=workflow_scenario.template.id,
            parent_assignment_id=workflow_scenario.parent_assignment_a.id,
            title="Subtask thứ 2 của Chi",
            status="active",
        )
        sibling_draft = DocumentDraft(
            template_id=workflow_scenario.template.id,
            owner_id=workflow_scenario.subtask_assignee.id,
            title="Nháp subtask Khánh",
            is_personal=False,
            field_values={},
        )
        second_draft_a = DocumentDraft(
            template_id=workflow_scenario.template.id,
            owner_id=workflow_scenario.subtask_assignee.id,
            title="Nháp subtask 2 của Chi",
            is_personal=False,
            field_values={},
        )
        db.add_all([sibling_subtask, second_subtask_a, sibling_draft, second_draft_a])
        db.flush()

        sibling_assignment = TaskAssignment(
            task_id=sibling_subtask.id,
            assignee_id=workflow_scenario.subtask_assignee.id,
            draft_id=sibling_draft.id,
            status="in_progress",
        )
        second_assignment_a = TaskAssignment(
            task_id=second_subtask_a.id,
            assignee_id=workflow_scenario.subtask_assignee.id,
            draft_id=second_draft_a.id,
            status="in_progress",
        )
        db.add_all([sibling_assignment, second_assignment_a])
        db.flush()

        _seed_approved_submission(
            db,
            public_code="SUB-2026-9102",
            task=sibling_subtask,
            assignment=sibling_assignment,
            reviewer_id=workflow_scenario.assignee_b.id,
        )
        sub_approved_2 = _seed_approved_submission(
            db,
            public_code="SUB-2026-9103",
            task=second_subtask_a,
            assignment=second_assignment_a,
            reviewer_id=workflow_scenario.assignee_a.id,
        )
        db.commit()
        second_sub_id = sub_approved_2.id
        second_task_id = second_subtask_a.id
        sibling_task_id = sibling_subtask.id

    with workflow_sessions() as db:
        sources = list_approved_apply_sources(
            db,
            workflow_scenario.assignee_a.id,
            workflow_scenario.root_task.id,
        )
        source_ids = [item.id for item in sources]
        # Deterministic ascending ID order & strictly subtasks under parent_assignment_a
        assert source_ids == [workflow_scenario.sub_approved.id, second_sub_id]
        assert source_ids == sorted(source_ids)

        # Explicit empty sequence `[]` must return `[]` (not treated as `None`)
        assert (
            list_approved_apply_sources(
                db,
                workflow_scenario.assignee_a.id,
                workflow_scenario.root_task.id,
                source_task_ids=[],
            )
            == []
        )

        # Filtering by one valid + one out-of-scope task ID returns only the authorized one
        filtered = list_approved_apply_sources(
            db,
            workflow_scenario.assignee_a.id,
            workflow_scenario.root_task.id,
            source_task_ids=[second_task_id, sibling_task_id, 999_999],
        )
        assert [item.id for item in filtered] == [second_sub_id]


def test_list_approved_apply_sources_root_assigner_multi_task_and_template_isolation(
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
) -> None:
    with workflow_sessions() as db:
        assert (
            list_approved_apply_sources(
                db,
                workflow_scenario.assigner.id,
                workflow_scenario.root_task.id,
            )
            == []
        )

        # Approved submission on root_task #1
        sub_root_1 = _seed_approved_submission(
            db,
            public_code="SUB-2026-9201",
            task=workflow_scenario.root_task,
            assignment=workflow_scenario.assignment_b,
            reviewer_id=workflow_scenario.assigner.id,
        )

        # Root task #2 by same assigner + same template_id -> ELIGIBLE (DEC-017)
        root_task_2 = Task(
            workspace_id=workflow_scenario.ws_superior.id,
            assigner_id=workflow_scenario.assigner.id,
            template_id=workflow_scenario.template.id,
            title="Lập tờ trình kinh phí đợt 2",
            status="active",
        )
        # Root task #3 by different assigner (admin) on same template_id -> EXCLUDED
        root_task_other_assigner = Task(
            workspace_id=workflow_scenario.ws_superior.id,
            assigner_id=workflow_scenario.admin.id,
            template_id=workflow_scenario.template.id,
            title="Tờ trình của Admin",
            status="active",
        )
        # Root task #4 by same assigner on DIFFERENT template_id -> EXCLUDED
        other_template = DocumentTemplate(
            owner_id=workflow_scenario.assigner.id,
            slug="bao-cao-khac",
            version=1,
            name="Báo cáo khác",
            source_type="preset",
            preset_id=workflow_scenario.template.preset_id,
            document_type_key="to_trinh",
            status="published",
            published_at=datetime.now(UTC),
        )
        db.add(other_template)
        db.flush()
        root_task_other_template = Task(
            workspace_id=workflow_scenario.ws_superior.id,
            assigner_id=workflow_scenario.assigner.id,
            template_id=other_template.id,
            title="Báo cáo khác template",
            status="active",
        )
        db.add_all([root_task_2, root_task_other_assigner, root_task_other_template])
        db.flush()

        drafts = [
            DocumentDraft(
                template_id=t.template_id,
                owner_id=workflow_scenario.assignee_a.id,
                title=f"Nháp {idx}",
                is_personal=False,
                field_values={},
            )
            for idx, t in enumerate(
                (root_task_2, root_task_other_assigner, root_task_other_template)
            )
        ]
        db.add_all(drafts)
        db.flush()

        assignments = [
            TaskAssignment(
                task_id=t.id,
                assignee_id=workflow_scenario.assignee_a.id,
                draft_id=d.id,
                status="in_progress",
            )
            for t, d in zip(
                (root_task_2, root_task_other_assigner, root_task_other_template),
                drafts,
                strict=True,
            )
        ]
        db.add_all(assignments)
        db.flush()

        sub_root_2 = _seed_approved_submission(
            db,
            public_code="SUB-2026-9202",
            task=root_task_2,
            assignment=assignments[0],
            reviewer_id=workflow_scenario.assigner.id,
        )
        _seed_approved_submission(
            db,
            public_code="SUB-2026-9203",
            task=root_task_other_assigner,
            assignment=assignments[1],
            reviewer_id=workflow_scenario.admin.id,
        )
        _seed_approved_submission(
            db,
            public_code="SUB-2026-9204",
            task=root_task_other_template,
            assignment=assignments[2],
            reviewer_id=workflow_scenario.assigner.id,
        )
        db.commit()
        expected_ids = [sub_root_1.id, sub_root_2.id]
        root_task_2_id = root_task_2.id

    with workflow_sessions() as db:
        sources = list_approved_apply_sources(
            db,
            workflow_scenario.assigner.id,
            workflow_scenario.root_task.id,
        )
        assert [item.id for item in sources] == expected_ids

        filtered = list_approved_apply_sources(
            db,
            workflow_scenario.assigner.id,
            workflow_scenario.root_task.id,
            source_task_ids=[root_task_2_id],
        )
        assert [item.id for item in filtered] == [expected_ids[1]]

        assert (
            list_approved_apply_sources(
                db,
                workflow_scenario.assigner.id,
                workflow_scenario.root_task.id,
                source_task_ids=[],
            )
            == []
        )


def test_list_approved_apply_sources_membership_and_continuity_guards(
    workflow_sessions: sessionmaker[Session],
    workflow_scenario: WorkflowScenario,
) -> None:
    with workflow_sessions() as db:
        for actor in (
            workflow_scenario.assignee_b,
            workflow_scenario.admin,
            workflow_scenario.outsider,
            workflow_scenario.subtask_assignee,
        ):
            assert (
                list_approved_apply_sources(db, actor.id, workflow_scenario.root_task.id) == []
            )
        assert list_approved_apply_sources(db, workflow_scenario.assignee_a.id, 999_999) == []

        # Submitter deactivated after approval (DEC-012): still eligible for Parent Assignee Apply
        submitter = db.get(User, workflow_scenario.subtask_assignee.id)
        assert submitter is not None
        submitter.is_active = False
        db.commit()

    with workflow_sessions() as db:
        preserved = list_approved_apply_sources(
            db, workflow_scenario.assignee_a.id, workflow_scenario.root_task.id
        )
        assert [item.id for item in preserved] == [workflow_scenario.sub_approved.id]

        # Caller removed from root_task workspace -> immediately loses access
        db.execute(
            delete(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workflow_scenario.ws_superior.id,
                WorkspaceMember.user_id == workflow_scenario.assignee_a.id,
            )
        )
        db.commit()

    with workflow_sessions() as db:
        assert (
            list_approved_apply_sources(
                db, workflow_scenario.assignee_a.id, workflow_scenario.root_task.id
            )
            == []
        )
