// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { apiDownload } from "../../../shared/api/http";
import { getDraft, requestPreview, runSemanticCheck } from "../api";
import { DraftFieldInput } from "../components/DraftFieldInput";
import { DraftEditorPage } from "../DraftEditorPage";
import type { SemanticCheckResult } from "../types";

vi.mock("../api", () => ({
  getDraft: vi.fn(),
  requestPreview: vi.fn(),
  saveDraft: vi.fn(),
  exportDraft: vi.fn(),
  runSemanticCheck: vi.fn(),
}));

vi.mock("../../../shared/api/http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../shared/api/http")>();
  return {
    ...actual,
    apiDownload: vi.fn(),
  };
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("DraftEditorPage", () => {
  it("renders a clear loading state for the canonical Draft route", () => {
    const html = renderToString(
      <MemoryRouter initialEntries={["/drafts/42"]}>
        <Routes>
          <Route path="/drafts/:draftId" element={<DraftEditorPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(html).toContain("Đang tải Bản nháp…");
    expect(html).toContain("ui-skeleton-form");
    expect(html).toContain("ui-skeleton-preview");
    expect(html).toContain("doc-pdf-frame");
    // Internal requirement IDs are not shown to people filling a form.
    expect(html).not.toMatch(/UC-[ABC]\d/);
  });

  it("shows a load error without leaving the draft skeletons on screen", async () => {
    vi.mocked(getDraft).mockRejectedValue(new Error("Không tìm thấy bản nháp."));

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      vi.useFakeTimers();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={["/drafts/42"]}>
            <Routes>
              <Route path="/drafts/:draftId" element={<DraftEditorPage />} />
            </Routes>
          </MemoryRouter>,
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(container.textContent).toContain("Không tìm thấy bản nháp.");
      expect(container.querySelector(".ui-skeleton-form")).toBeNull();
      expect(container.querySelector(".ui-skeleton-preview")).toBeNull();
    } finally {
      vi.useRealTimers();
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("renders readonly DraftFieldInput as disabled", () => {
    const html = renderToString(
      <DraftFieldInput
        field={{
          id: 1,
          field_key: "ten_chuong_trinh",
          label: "Tên chương trình",
          field_type: "short_text",
          is_required: true,
          instructions: null,
          display_order: 0,
          bindings: [],
          choice_options: [],
          automatic_rules: [],
          semantic_criteria: [],
        }}
        value="Chiến dịch MHX 2026"
        findings={[]}
        disabled={true}
        onChange={() => {}}
      />,
    );

    expect(html).toContain("disabled");
    expect(html.toLowerCase()).toContain("readonly");
    expect(html).toContain("Chiến dịch MHX 2026");
  });

  it("renders warning and uncertain findings inline under the field", () => {
    const html = renderToString(
      <DraftFieldInput
        field={{
          id: 2,
          field_key: "muc_dich",
          label: "Mục đích",
          field_type: "short_text",
          is_required: false,
          instructions: null,
          display_order: 1,
          bindings: [],
          choice_options: [],
          automatic_rules: [],
          semantic_criteria: [],
        }}
        value="Tổ chức giao lưu"
        findings={[
          {
            field_key: "muc_dich",
            kind: "semantic_criterion",
            status: "warning",
            code: "semantic.purpose",
            message: "Chưa nêu rõ đối tượng tham gia.",
            criterion: null,
            evidence_quote: null,
          },
        ]}
        onChange={() => {}}
      />,
    );

    expect(html).toContain("doc-field-warning");
    expect(html).toContain("Chưa nêu rõ đối tượng tham gia.");
  });

  it("shows a Vietnamese administrative date preview under date fields", () => {
    const html = renderToString(
      <DraftFieldInput
        field={{
          id: 3,
          field_key: "ngay_ky",
          label: "Ngày ký",
          field_type: "date",
          is_required: false,
          instructions: null,
          display_order: 2,
          bindings: [],
          choice_options: [],
          automatic_rules: [],
          semantic_criteria: [],
        }}
        value="2026-12-18"
        findings={[]}
        onChange={() => {}}
      />,
    );

    expect(html.replace(/<!-- -->/g, "")).toContain(
      "Định dạng văn bản: ngày 18 tháng 12 năm 2026",
    );
  });

  it("remounts the PDF preview iframe when the blob URL changes so Back history is not polluted", async () => {
    vi.mocked(getDraft).mockResolvedValue({
      draft: {
        id: 42,
        template_id: 1,
        title: "Tờ trình mẫu",
        is_personal: true,
        field_values: {},
        version: 1,
        updated_at: "2026-12-16T00:00:00Z",
      },
      template_name: "Mẫu",
      fields: [],
      validation: {
        draft_id: 42,
        draft_version: 1,
        checked_field_keys: [],
        findings: [],
        gate: {
          final_export_allowed: true,
          submit_allowed: true,
          blocking_codes: [],
          warning_codes: [],
        },
      },
      required_complete: 0,
      required_total: 0,
      assignment_context: null,
    });
    vi.mocked(requestPreview)
      .mockResolvedValueOnce({
        id: 10,
        draft_id: 42,
        source_draft_version: 1,
        format: "pdf",
        purpose: "preview",
        artifact_id: 100,
        sha256: "abc",
        filename: "preview-v1.pdf",
        rendered_at: "2026-12-16T00:00:00Z",
        content_url: "/api/drafts/42/renders/10",
      })
      .mockResolvedValueOnce({
        id: 11,
        draft_id: 42,
        source_draft_version: 1,
        format: "pdf",
        purpose: "preview",
        artifact_id: 101,
        sha256: "def",
        filename: "preview-v2.pdf",
        rendered_at: "2026-12-16T00:01:00Z",
        content_url: "/api/drafts/42/renders/11",
      });
    vi.mocked(apiDownload)
      .mockResolvedValueOnce({
        blob: new Blob(["pdf-1"], { type: "application/pdf" }),
        filename: "preview-v1.pdf",
        headers: new Headers(),
      })
      .mockResolvedValueOnce({
        blob: new Blob(["pdf-2"], { type: "application/pdf" }),
        filename: "preview-v2.pdf",
        headers: new Headers(),
      });

    let blobCounter = 0;
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => `blob:http://localhost/pdf-${++blobCounter}`);
    URL.revokeObjectURL = vi.fn();

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      vi.useFakeTimers();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={["/drafts/42"]}>
            <Routes>
              <Route path="/drafts/:draftId" element={<DraftEditorPage />} />
            </Routes>
          </MemoryRouter>,
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      const firstIframe = container.querySelector("iframe.doc-pdf-frame");
      expect(firstIframe).not.toBeNull();
      expect(firstIframe?.getAttribute("src")).toBe("blob:http://localhost/pdf-1");

      const refreshButton = Array.from(container.querySelectorAll("button")).find((btn) =>
        btn.textContent?.includes("Cập nhật preview"),
      );
      expect(refreshButton).toBeDefined();

      await act(async () => {
        refreshButton?.click();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      const secondIframe = container.querySelector("iframe.doc-pdf-frame");
      expect(secondIframe).not.toBeNull();
      expect(secondIframe?.getAttribute("src")).toBe("blob:http://localhost/pdf-2");
      expect(secondIframe).not.toBe(firstIframe);
      expect(container.textContent).toContain("Không có trường bắt buộc");
      expect(container.textContent).toContain("Xuất văn bản");
      expect(container.textContent).not.toContain("0/0 bắt buộc");

      expect(firstIframe?.isConnected).toBe(false);
    } finally {
      vi.useRealTimers();
      await act(async () => {
        root.unmount();
      });
      container.remove();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it("renders passed and uncertain badges with evidence quotes under fields", () => {
    const html = renderToString(
      <DraftFieldInput
        field={{
          id: 9,
          field_key: "noi_dung",
          label: "Nội dung",
          field_type: "short_text",
          is_required: false,
          instructions: null,
          display_order: 0,
          bindings: [],
          choice_options: [],
          automatic_rules: [],
          semantic_criteria: [{ id: "chi_dan_phu_luc", description: "Chỉ dẫn nêu rõ số phụ lục." }],
        }}
        value="Dự toán chi tiết tại Phụ lục I."
        findings={[
          {
            field_key: "noi_dung",
            kind: "semantic_criterion",
            status: "passed",
            code: "semantic.noi_dung.chi_dan_phu_luc",
            message: "Đã nêu rõ phụ lục được viện dẫn.",
            criterion: "Chỉ dẫn nêu rõ tên hoặc số phụ lục.",
            evidence_quote: "Phụ lục I",
          },
          {
            field_key: "noi_dung",
            kind: "semantic_criterion",
            status: "uncertain",
            code: "semantic.noi_dung.c2",
            message: "Cần tự rà soát lại.",
            criterion: "Nêu rõ mục đích hoạt động.",
            evidence_quote: null,
          },
        ]}
        onChange={() => {}}
      />,
    );

    expect(html).toContain("doc-field-passed");
    expect(html).toContain("<strong>Chỉ dẫn phụ lục</strong>");
    expect(html).toContain("<strong>Nêu rõ mục đích hoạt động.</strong>");
    expect(html).toContain("Đạt");
    expect(html).toContain("<q class=\"doc-finding-quote\">Phụ lục I</q>");
    expect(html).toContain("doc-field-uncertain");
    expect(html).toContain("Chưa chắc chắn");
  });

  it.each([
    { state: "before the first AI check", staleCheck: false },
    { state: "with a stale AI check", staleCheck: true },
  ])("shows only current AI results $state without blocking final export", async ({ staleCheck }) => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:http://localhost/pdf-ai");
    URL.revokeObjectURL = vi.fn();
    vi.useFakeTimers();

    const result: SemanticCheckResult = {
      draft_version: 1,
      cache_key: "hash-1",
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      guard_provider: "gemini_decision",
      prompt_version: "1.1.0",
      checked_at: "2026-12-19T00:00:01Z",
      findings: [
        {
          field_key: "noi_dung",
          kind: "semantic_criterion",
          status: "warning",
          code: "semantic.noi_dung.c1",
          message: "Thiếu thời gian tổ chức.",
          criterion: "Phải nêu rõ thời gian.",
          evidence_quote: "Đề xuất hội thảo.",
        },
      ],
      diagnostics: [],
      cached: false,
      is_stale: false,
    };

    vi.mocked(getDraft).mockResolvedValue({
      draft: {
        id: 10,
        template_id: 5,
        title: "Tờ trình AI",
        is_personal: true,
        field_values: { noi_dung: "Đề xuất hội thảo." },
        version: 1,
        updated_at: "2026-12-19T00:00:00Z",
      },
      template_name: "Tờ trình",
      fields: [
        {
          id: 1,
          field_key: "noi_dung",
          label: "Nội dung",
          field_type: "short_text",
          is_required: false,
          instructions: null,
          display_order: 0,
          bindings: [],
          choice_options: [],
          automatic_rules: [],
          semantic_criteria: [{ id: "c1", description: "Phải nêu rõ thời gian." }],
        },
      ],
      validation: {
        draft_id: 10,
        draft_version: 1,
        checked_field_keys: ["noi_dung"],
        findings: [
          {
            field_key: "noi_dung",
            kind: "semantic_criterion",
            status: "uncertain",
            code: "semantic.noi_dung.c1",
            message: "Chưa chạy kiểm tra ngữ nghĩa AI cho tiêu chí này.",
            criterion: "Phải nêu rõ thời gian.",
            evidence_quote: null,
          },
          {
            field_key: "noi_dung",
            kind: "automatic_rule",
            status: "warning",
            code: "rule.noi_dung.example",
            message: "Lưu ý định dạng.",
            criterion: null,
            evidence_quote: null,
          },
        ],
        gate: {
          final_export_allowed: true,
          submit_allowed: true,
          blocking_codes: [],
          warning_codes: ["semantic.noi_dung.c1"],
        },
      },
      required_complete: 0,
      required_total: 0,
      semantic_check: staleCheck ? { ...result, is_stale: true, cached: true } : null,
    });
    vi.mocked(requestPreview).mockResolvedValue({
      id: 1,
      draft_id: 10,
      source_draft_version: 1,
      format: "pdf",
      purpose: "preview",
      artifact_id: 1,
      sha256: "abc",
      filename: "preview.pdf",
      rendered_at: "2026-12-19T00:00:00Z",
      content_url: "/api/render-snapshots/1/content",
    });
    vi.mocked(apiDownload).mockResolvedValue({
      blob: new Blob(["%PDF-1.4"], { type: "application/pdf" }),
      filename: "preview.pdf",
      headers: new Headers(),
    });
    vi.mocked(runSemanticCheck).mockResolvedValue(result);

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={["/drafts/10"]}>
            <Routes>
              <Route path="/drafts/:draftId" element={<DraftEditorPage />} />
            </Routes>
          </MemoryRouter>,
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(runSemanticCheck).not.toHaveBeenCalled();
      expect(container.textContent).not.toContain("Chưa chắc chắn");
      expect(container.textContent).not.toContain("Chưa chạy kiểm tra ngữ nghĩa AI");
      expect(container.textContent).not.toContain("Thiếu thời gian tổ chức.");
      expect(container.textContent).toContain("Lưu ý định dạng.");
      if (staleCheck) expect(container.textContent).toContain("AI: cần kiểm tra lại");

      const aiButton = Array.from(container.querySelectorAll("button")).find((btn) =>
        btn.textContent?.includes("Kiểm tra ngữ nghĩa (AI)"),
      );
      expect(aiButton).toBeDefined();
      expect(aiButton?.disabled).toBe(false);

      await act(async () => {
        aiButton?.click();
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(runSemanticCheck).toHaveBeenCalledWith(10, { force: false });
      expect(container.textContent).toContain("AI: 1 lưu ý");
      expect(container.textContent).toContain("Thiếu thời gian tổ chức.");
      expect(container.textContent).toContain("Đề xuất hội thảo.");
      expect(container.textContent).toContain("Đạt điều kiện xuất bản cuối");

      const expandButton = container.querySelector("button.doc-export-toggle") as HTMLButtonElement;
      await act(async () => {
        expandButton.click();
      });
      const finalDocxBtn = Array.from(container.querySelectorAll("button")).find((btn) =>
        btn.textContent?.includes("Tải DOCX bản cuối"),
      );
      expect(finalDocxBtn?.disabled).toBe(false);
    } finally {
      vi.useRealTimers();
      await act(async () => {
        root.unmount();
      });
      container.remove();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});
