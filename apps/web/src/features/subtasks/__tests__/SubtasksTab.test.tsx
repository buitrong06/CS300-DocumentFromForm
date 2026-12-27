import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { SubtasksTab } from "../SubtasksTab";
import { previewSubtaskWarnings } from "../warnings";

describe("previewSubtaskWarnings", () => {
  it("emits FIELD_OVERLAP and DUE_AFTER_PARENT when sibling editable fields or due date conflict", () => {
    const warnings = previewSubtaskWarnings({
      editableFieldIds: [20],
      siblingSubtasks: [
        {
          task_id: 99,
          workspace_id: 5,
          title: "Tính mục kinh phí dự kiến",
          editable_template_field_ids: [20],
        },
      ],
      dueAt: "2026-12-20T10:00",
      parentDueAt: "2026-12-10T10:00:00Z",
    });

    expect(warnings.map((w) => w.code)).toEqual(["FIELD_OVERLAP", "DUE_AFTER_PARENT"]);
    expect(warnings[0]?.task_ids).toEqual([99]);
    expect(warnings[0]?.template_field_ids).toEqual([20]);
  });

  it("emits no warnings when fields are disjoint and due date is before parent", () => {
    const warnings = previewSubtaskWarnings({
      editableFieldIds: [30],
      siblingSubtasks: [
        {
          task_id: 99,
          workspace_id: 5,
          title: "Tính mục kinh phí dự kiến",
          editable_template_field_ids: [20],
        },
      ],
      dueAt: "2026-12-08T10:00",
      parentDueAt: "2026-12-10T10:00:00Z",
    });

    expect(warnings).toEqual([]);
  });

  it("does not warn when the Subtask is due exactly when its parent is", () => {
    const due = "2026-12-10T10:00:00Z";
    expect(
      previewSubtaskWarnings({
        editableFieldIds: [],
        siblingSubtasks: [],
        dueAt: due,
        parentDueAt: due,
      }),
    ).toEqual([]);
  });

  it.each([
    ["an unreadable due date", "không phải ngày", "2026-12-10T10:00:00Z"],
    ["a parent without a due date", "2026-12-20T10:00", null],
    ["no due date", "  ", "2026-12-10T10:00:00Z"],
  ])("does not warn for %s", (_name, dueAt, parentDueAt) => {
    expect(
      previewSubtaskWarnings({ editableFieldIds: [], siblingSubtasks: [], dueAt, parentDueAt }),
    ).toEqual([]);
  });
});

describe("SubtasksTab", () => {
  it("renders a clean Vietnamese message when parentAssignmentId is null", () => {
    const html = renderToString(
      <MemoryRouter>
        <SubtasksTab taskId={12} parentAssignmentId={null} canCreate={false} />
      </MemoryRouter>,
    );

    expect(html.replace(/<!-- -->/g, "")).toContain("Việc con của công việc #12");
    expect(html).toContain("Chỉ người được giao phân công");
    expect(html).not.toMatch(/UC-[ABC]\d|TV\d/);
  });

  it("renders the Create Subtask action when parentAssignmentId is present", () => {
    const html = renderToString(
      <MemoryRouter>
        <SubtasksTab taskId={12} parentAssignmentId={44} canCreate />
      </MemoryRouter>,
    );

    expect(html).toContain("Tạo việc con");
    expect(html).not.toMatch(/UC-[ABC]\d|TV\d/);
  });

  it("keeps Subtask history visible without a Create action when delegation is unavailable", () => {
    const html = renderToString(
      <MemoryRouter><SubtasksTab taskId={12} parentAssignmentId={44} canCreate={false} /></MemoryRouter>,
    );
    expect(html).toContain("Lọc trạng thái việc con");
    expect(html).not.toContain("Tạo việc con");
  });
});
