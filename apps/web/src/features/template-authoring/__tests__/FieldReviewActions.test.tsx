import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { FieldReviewActions } from "../components/FieldReviewActions";
import { manualField } from "../reviewEditing";

const field = manualField("field-1", "Kính gửi", {
  block_id: "paragraph-1",
  start: 0,
  end: 3,
  path: "paragraph-1",
  excerpt: "...",
});

describe("Field review actions", () => {
  it("shows visible approval and fixed-text controls for the pending Field", () => {
    const html = renderToStaticMarkup(
      <FieldReviewActions field={{ ...field, status: "proposed" }} disabled={false} onReview={vi.fn()} />,
    );

    expect(html).toContain('aria-pressed="false">Duyệt Field</button>');
    expect(html).toContain('aria-pressed="false">Giữ cố định</button>');
    expect(html).not.toContain("Đưa về chờ duyệt");
  });

  it("shows acceptance and a way to return an approved Field to pending", () => {
    const html = renderToStaticMarkup(
      <FieldReviewActions field={field} disabled={false} onReview={vi.fn()} />,
    );

    expect(html).toContain('aria-pressed="true">Duyệt Field</button>');
    expect(html).toContain("Đưa về chờ duyệt");
  });

  it("blocks approval of choice Fields until an option exists", () => {
    const html = renderToStaticMarkup(
      <FieldReviewActions
        field={{ ...field, type: "choice", status: "proposed" }}
        disabled={false}
        onReview={vi.fn()}
      />,
    );

    expect(html).toMatch(/<button[^>]+disabled[^>]+>Duyệt Field<\/button>/);
    expect(html).toContain("Thêm ít nhất một lựa chọn trước khi duyệt.");
    expect(html).toContain('aria-pressed="false">Giữ cố định</button>');
  });
});
