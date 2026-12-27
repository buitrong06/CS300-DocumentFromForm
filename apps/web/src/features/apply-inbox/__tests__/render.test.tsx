import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { ApplyFieldCard } from "../ApplyFieldCard";
import { ApplyTab } from "../ApplyTab";
import { EVENT_LABELS, eventLabel } from "../eventLabels";
import { InboxPage } from "../InboxPage";
import type { ApplyFieldOption } from "../types";

const target = { id: 5, template_id: 1, version: 4 };

function field(current: string | null): ApplyFieldOption {
  return {
    template_field_id: 7,
    field_key: "kinh_phi_du_kien",
    label: "Kinh phí dự kiến",
    current_value: current,
    contributions: [
      { submission_id: 2, source_task_id: 20, public_code: "SUB-2026-0002", value: "15000000" },
    ],
  };
}

describe("ApplyFieldCard", () => {
  it("shows current vs incoming values and the source it comes from", () => {
    const html = renderToString(
      <ApplyFieldCard field={field("10000000")} target={target} onChanged={() => undefined} />,
    );

    expect(html).toContain("Giá trị hiện tại");
    expect(html).toContain("Giá trị sẽ ghi");
    expect(html).toContain("10000000");
    expect(html).toContain("15000000");
    expect(html).toContain("SUB-2026-0002");
  });

  it("requires explicit confirmation before overwriting a non-empty value", () => {
    const html = renderToString(
      <ApplyFieldCard field={field("10000000")} target={target} onChanged={() => undefined} />,
    );

    expect(html).toContain("Tôi xác nhận ghi đè");
    // Apply stays disabled until the checkbox is ticked.
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Áp dụng vào bản nháp/);
  });

  it("asks for no confirmation when the target field is empty", () => {
    const html = renderToString(
      <ApplyFieldCard field={field(null)} target={target} onChanged={() => undefined} />,
    );

    expect(html).not.toContain("Tôi xác nhận ghi đè");
    expect(html).toContain("(trống)");
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>Áp dụng vào bản nháp/);
  });

  it("offers the three apply modes", () => {
    const html = renderToString(
      <ApplyFieldCard field={field(null)} target={target} onChanged={() => undefined} />,
    );

    for (const label of ["Lấy nguyên giá trị", "Kết hợp nhiều nguồn", "Viết lại"]) {
      expect(html).toContain(label);
    }
  });
});

describe("InboxPage and ApplyTab shells", () => {
  it("renders the Inbox loading state without a read/unread indicator", () => {
    const html = renderToString(
      <MemoryRouter>
        <InboxPage />
      </MemoryRouter>,
    );

    expect(html).toContain("Thông báo");
    expect(html).toContain("Đang tải thông báo");
    expect(html).toContain("ui-skeleton-list");
    expect(html).not.toMatch(/chưa đọc|unread/i);
  });

  it("labels all seven Inbox event types", () => {
    expect(Object.keys(EVENT_LABELS).sort()).toEqual(
      [
        "AssignmentCancelled",
        "AssignmentCreated",
        "RevisionRequested",
        "SubmissionApproved",
        "SubmissionCreated",
        "TaskCancelled",
        "TaskCommentCreated",
      ].sort(),
    );
    expect(eventLabel("Unknown")).toBe("Cập nhật");
  });

  it("renders the Apply tab loading shell", () => {
    const html = renderToString(<MemoryRouter><ApplyTab taskId={9} /></MemoryRouter>);

    expect(html).toContain("Tích hợp kết quả");
    expect(html).toContain("Đang tải");
    expect(html).toContain("ui-skeleton-list");
  });
});
