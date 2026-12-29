import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SubmissionDetail } from "../../../shared/api/contracts";

const PERSONA_KEY = "docfill.dev_persona_uid";

function detail(capabilities: { can_review: boolean; can_export: boolean }): SubmissionDetail {
  return {
    submission: {
      id: 2,
      public_code: "SUB-2026-0002",
      task_id: 8,
      assignment_id: 4,
      submitted_by: 3,
      template_id: 1,
      source_draft_version: 3,
      field_values_snapshot: { kinh_phi_du_kien: "15000000" },
      field_labels_snapshot: { kinh_phi_du_kien: "Kinh phí dự kiến" },
      verification_summary: {
        draft_id: 6,
        draft_version: 3,
        checked_field_keys: ["kinh_phi_du_kien"],
        findings: [
          {
            field_key: "kinh_phi_du_kien",
            kind: "semantic_criterion",
            status: "uncertain",
            code: "semantic.kinh_phi_du_kien.budget",
            message: "Kiểm tra ngữ nghĩa chưa được cấu hình.",
            criterion: "Kinh phí phải phù hợp quy mô.",
            evidence_quote: null,
          },
        ],
        gate: {
          final_export_allowed: true,
          submit_allowed: true,
          blocking_codes: [],
          warning_codes: ["semantic.kinh_phi_du_kien.budget"],
        },
      },
      created_at: "2026-12-03T08:00:00Z",
    },
    review: {
      id: 1,
      submission_id: 2,
      reviewer_id: 2,
      decision: "approved",
      feedback: "Đã đủ số liệu.",
      created_at: "2026-12-03T09:00:00Z",
    },
    is_latest: true,
    capabilities,
  };
}

function rememberPersona(): void {
  const storage = new Map<string, string>([[PERSONA_KEY, "ws-assigner"]]);
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
  });
  vi.stubGlobal("localStorage", window.localStorage);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("UC-B05 / UC-A09 submission detail", () => {
  it("renders the snapshot and hides review and export when those capabilities are off", async () => {
    const { SubmissionDetailView } = await import("../SubmissionDetailView");
    const html = renderToString(
      <SubmissionDetailView detail={detail({ can_review: false, can_export: false })} feedback="" />,
    );

    expect(html).toContain("SUB-2026-0002");
    expect(html).toContain('data-latest="true"');
    expect(html).toContain("approved");
    expect(html).toContain("Đã đủ số liệu.");
    expect(html).toContain("15000000");
    // The snapshot field title is the Field's label, not its key/identifier.
    expect(html).toContain("Kinh phí dự kiến");
    expect(html).not.toContain("kinh_phi_du_kien");
    expect(html).toContain("Kiểm tra ngữ nghĩa chưa được cấu hình.");
    expect(html).not.toContain("Phê duyệt");
    expect(html).not.toContain("Yêu cầu chỉnh sửa");
    expect(html).not.toContain("Tải DOCX");
    expect(html).not.toContain("Tải PDF");
  });

  it("shows review and export actions when the Assigner is allowed to use them", async () => {
    const { SubmissionDetailView } = await import("../SubmissionDetailView");
    const html = renderToString(
      <SubmissionDetailView
        detail={detail({ can_review: true, can_export: true })}
        feedback="Cần bổ sung in ấn"
      />,
    );

    expect(html).toContain("Phê duyệt");
    expect(html).toContain("Yêu cầu chỉnh sửa");
    expect(html).toContain("Tải DOCX");
    expect(html).toContain("Tải PDF");
    expect(html).toContain("Cần bổ sung in ấn");
  });

  it("renders stored Tiptap rich-text JSON snapshots as readable plain text", async () => {
    const { SubmissionDetailView } = await import("../SubmissionDetailView");
    const sample = detail({ can_review: false, can_export: false });
    sample.submission.field_values_snapshot = {
      noi_nhan: JSON.stringify({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "ADmin" }] }],
      }),
      noi_dung_de_xuat: JSON.stringify({
        type: "doc",
        content: [
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [{ type: "paragraph", content: [{ type: "text", text: "Tôi đề nghị dời deadline" }] }],
              },
            ],
          },
          { type: "paragraph" },
        ],
      }),
    };

    const html = renderToString(<SubmissionDetailView detail={sample} feedback="" />);
    expect(html).toContain("ADmin");
    expect(html).toContain("• Tôi đề nghị dời deadline");
    expect(html).not.toContain('"type":"doc"');
  });

  it("loads a Submission through the typed API client", async () => {
    const api = await import("../api");
    rememberPersona();
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer dev:ws-assigner");
      return new Response(JSON.stringify(detail({ can_review: false, can_export: false })), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetch);

    const loaded = await api.fetchSubmissionDetail(2);

    expect(loaded.submission.public_code).toBe("SUB-2026-0002");
    expect(String(fetch.mock.calls[0]?.[0])).toBe("http://localhost:8000/api/submissions/2");
  });

  it("UC-A09 TC04/TC05 downloads the preview with Authorization and revokes the previous blob URL", async () => {
    const { openSubmissionPreview } = await import("../submissionDetail");
    rememberPersona();
    const created: string[] = [];
    const revoked: string[] = [];
    Object.assign(URL, {
      createObjectURL: (blob: Blob) => {
        const url = `blob:preview-${blob.size}-${created.length + 1}`;
        created.push(url);
        return url;
      },
      revokeObjectURL: (url: string) => {
        revoked.push(url);
      },
    });
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer dev:ws-assigner");
      if (String(url).endsWith("/renders/preview")) {
        return new Response(
          JSON.stringify({
            id: 3,
            submission_id: 2,
            format: "pdf",
            purpose: "preview",
            content_url: "/api/render-snapshots/3/content",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("%PDF-preview", {
        status: 200,
        headers: { "Content-Type": "application/pdf" },
      });
    });
    vi.stubGlobal("fetch", fetch);

    const first = await openSubmissionPreview(2);
    const second = await openSubmissionPreview(2);

    expect(first.objectUrl).not.toBe(second.objectUrl);
    expect(revoked).toContain(first.objectUrl);
    expect(String(fetch.mock.calls[0]?.[0])).toContain("/api/submissions/2/renders/preview");
    expect(String(fetch.mock.calls[1]?.[0])).toContain("/api/render-snapshots/3/content");
    second.release();
    expect(revoked).toContain(second.objectUrl);
  });

  it("UC-A09 TC04/TC05 surfaces a retryable error when export drops off the network", async () => {
    const { exportSubmission } = await import("../submissionDetail");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const result = await exportSubmission({ submissionId: 2, format: "pdf" });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.retryable).toBe(true);
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it("UC-B05 keeps typed revision feedback when the Submission is no longer latest", async () => {
    const { submitReview } = await import("../submissionDetail");
    const fetch = vi.fn<() => Promise<Response>>(async () =>
      new Response(
        JSON.stringify({
          detail: { code: "SUBMISSION_NOT_LATEST", message: "Đã có bài nộp mới hơn." },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetch);

    const result = await submitReview({
      submissionId: 2,
      decision: "revision_requested",
      feedback: "Cần bổ sung in ấn",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.feedback).toBe("Cần bổ sung in ấn");
      expect(result.reload).toBe(true);
    }
    expect(String((fetch.mock.calls as unknown[][])[0]?.[0])).toContain("/api/submissions/2/review");
  });
});
