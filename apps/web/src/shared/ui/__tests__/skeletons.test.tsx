import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SkeletonDetail, SkeletonForm, SkeletonList, SkeletonPreview } from "../index";

describe("shared loading skeletons", () => {
  it("keeps SkeletonList as a labelled status with shimmer rows", () => {
    const html = renderToString(<SkeletonList rows={3} label="Đang tải danh sách…" />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Đang tải danh sách…"');
    expect(html).toContain("ui-skeleton-list");
    expect(html.match(/ui-skeleton-row/g)?.length).toBe(3);
  });

  it("renders a detail skeleton that matches a title-and-card layout", () => {
    const html = renderToString(<SkeletonDetail label="Đang tải chi tiết công việc…" />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Đang tải chi tiết công việc…"');
    expect(html).toContain("ui-skeleton-detail");
    expect(html).toContain("ui-skeleton-title");
    expect(html).toContain("ui-skeleton-card");
  });

  it("renders a form skeleton with field blocks", () => {
    const html = renderToString(<SkeletonForm label="Đang tải dữ liệu giao việc…" fields={4} />);
    expect(html).toContain('role="status"');
    expect(html).toContain("ui-skeleton-form");
    expect(html.match(/ui-skeleton-field/g)?.length).toBe(4);
  });

  it("renders a preview skeleton that occupies the PDF frame", () => {
    const html = renderToString(<SkeletonPreview label="Đang tạo bản xem trước PDF…" />);
    expect(html).toContain('role="status"');
    expect(html).toContain("ui-skeleton-preview");
    expect(html).toContain("doc-pdf-frame");
  });
});
