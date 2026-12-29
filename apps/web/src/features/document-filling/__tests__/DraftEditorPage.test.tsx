// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiDownload, ApiError } from "../../../shared/api/http";
import { createSubmission, type SubmissionCreateResponse } from "../../submissions/api";
import { exportDraft, getDraft, requestPreview, runSemanticCheck, saveDraft } from "../api";
import { DraftFieldInput } from "../components/DraftFieldInput";
import { DraftEditorPage } from "../DraftEditorPage";
import type { DraftEditor, SemanticCheckResult } from "../types";

vi.mock("../api", () => ({
  getDraft: vi.fn(),
  requestPreview: vi.fn(),
  saveDraft: vi.fn(),
  exportDraft: vi.fn(),
  runSemanticCheck: vi.fn(),
  requestCorrectionSuggestions: vi.fn(),
}));

vi.mock("../../submissions/api", () => ({ createSubmission: vi.fn() }));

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

describe("DraftEditorPage saving", () => {
  const editorAt = (version: number, value: string, assigned = false): DraftEditor => ({
    draft: {
      id: 42,
      template_id: 1,
      title: "Tờ trình mẫu",
      is_personal: !assigned,
      field_values: { ten: value },
      version,
      updated_at: "2026-12-26T00:00:00Z",
    },
    template_name: "Mẫu",
    fields: [
      {
        id: 1,
        field_key: "ten",
        label: "Tên",
        field_type: "short_text",
        is_required: false,
        instructions: null,
        display_order: 0,
        bindings: [],
        choice_options: [],
        automatic_rules: [],
        semantic_criteria: [],
      },
    ],
    validation: {
      draft_id: 42,
      draft_version: version,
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
    assignment_context: assigned
      ? {
          assignment_id: 9,
          task_id: 3,
          workspace_id: 1,
          can_submit: true,
          field_access: [{ template_field_id: 1, field_key: "ten", access_mode: "editable" }],
        }
      : null,
  });

  const conflict = () => new ApiError("Draft changed", 409, { code: "DRAFT_VERSION_CONFLICT" });
  const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
  const input = () => screen.getByLabelText<HTMLInputElement>(/Tên/);
  const type = (value: string) => fireEvent.change(input(), { target: { value } });
  const savedRequests = () => vi.mocked(saveDraft).mock.calls.map(([, request]) => request);

  async function openEditor() {
    const page = render(
      <MemoryRouter initialEntries={["/drafts/42"]}>
        <Routes>
          <Route path="/drafts/:draftId" element={<DraftEditorPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await wait(10);
    return page;
  }

  /** Autosave hits a 409, then the user loads the version saved by someone else. */
  async function openConflictOnNewVersion() {
    vi.mocked(getDraft).mockResolvedValueOnce(editorAt(1, "Gốc"));
    vi.mocked(getDraft).mockResolvedValue(editorAt(7, "Người khác sửa"));
    vi.mocked(saveDraft).mockRejectedValueOnce(conflict());
    vi.mocked(saveDraft).mockResolvedValue(editorAt(8, "Của tôi, sửa tiếp"));
    const page = await openEditor();
    type("Của tôi");
    await wait(750);
    fireEvent.click(screen.getByRole("button", { name: "Tải phiên bản mới" }));
    await wait();
    expect(screen.getByText("Bản nháp v7")).toBeTruthy();
    vi.mocked(saveDraft).mockClear();
    return page;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(requestPreview).mockReturnValue(new Promise(() => {}));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it("saves the latest edit once when the page is left before autosave fires", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc"));
    vi.mocked(saveDraft).mockResolvedValue(editorAt(2, "Vừa gõ"));
    const page = await openEditor();
    type("Vừa");
    type("Vừa gõ");
    await wait(300);

    page.unmount();
    await wait(5_000);

    expect(savedRequests()).toEqual([{ expected_version: 1, field_values: { ten: "Vừa gõ" } }]);
  });

  it("saves edits typed during a running save when the page is left", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc"));
    vi.mocked(saveDraft).mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return editorAt(2, "Lần một");
    });
    vi.mocked(saveDraft).mockResolvedValue(editorAt(3, "Lần hai"));
    const page = await openEditor();
    type("Lần một");
    await wait(800);
    type("Lần hai");

    page.unmount();
    await wait(5_000);

    expect(savedRequests()).toEqual([
      { expected_version: 1, field_values: { ten: "Lần một" } },
      { expected_version: 2, field_values: { ten: "Lần hai" } },
    ]);
  });

  it("does not save when an unchanged page is left", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc"));
    const page = await openEditor();

    page.unmount();
    await wait(5_000);

    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("does not save when the page is left during a version conflict", async () => {
    const page = await openConflictOnNewVersion();
    type("Của tôi, sửa tiếp");

    page.unmount();
    await wait(5_000);

    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("overwrites a newer version only after the user chooses to save", async () => {
    vi.mocked(requestPreview).mockRejectedValue(new Error("Không tạo được PDF"));
    await openConflictOnNewVersion();

    type("Của tôi, sửa tiếp");
    await wait(5_000);
    fireEvent.click(screen.getByRole("button", { name: "Cập nhật preview" }));
    await wait(5_000);
    expect(saveDraft).not.toHaveBeenCalled();
    expect(input().value).toBe("Của tôi, sửa tiếp");

    fireEvent.click(screen.getByRole("button", { name: "Lưu thay đổi của tôi" }));
    await wait();
    expect(savedRequests()).toEqual([
      { expected_version: 7, field_values: { ten: "Của tôi, sửa tiếp" } },
    ]);
    expect(screen.queryByRole("button", { name: "Lưu thay đổi của tôi" })).toBeNull();
  });

  it("reloads the Draft after a stale Submit so the next Submit sends the new version", async () => {
    vi.mocked(getDraft).mockResolvedValueOnce(editorAt(1, "Gốc", true));
    vi.mocked(getDraft).mockResolvedValue(editorAt(2, "Sửa ở tab khác", true));
    vi.mocked(createSubmission).mockRejectedValue(conflict());
    await openEditor();
    fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));

    fireEvent.click(screen.getByRole("button", { name: "Xác nhận nộp" }));
    await wait();
    expect(input().value).toBe("Sửa ở tab khác");

    fireEvent.click(screen.getByRole("button", { name: "Xác nhận nộp" }));
    await wait();
    expect(
      vi.mocked(createSubmission).mock.calls.map(([request]) => request.expected_draft_version),
    ).toEqual([1, 2]);
  });

  it("keeps an edit made while a stale Submit was running", async () => {
    vi.mocked(getDraft).mockResolvedValueOnce(editorAt(1, "Gốc", true));
    vi.mocked(getDraft).mockResolvedValue(editorAt(2, "Sửa ở tab khác", true));
    vi.mocked(createSubmission).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      throw conflict();
    });
    await openEditor();
    fireEvent.click(screen.getByRole("button", { name: "Nộp bài" }));
    fireEvent.click(screen.getByRole("button", { name: "Xác nhận nộp" }));
    await wait(100);

    type("Tôi đang gõ");
    await wait(300);

    expect(input().value).toBe("Tôi đang gõ");
    expect(screen.getByRole("button", { name: "Lưu thay đổi của tôi" })).toBeTruthy();
    expect(saveDraft).not.toHaveBeenCalled();
  });

  const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
  const submitted = { submission: { public_code: "SUB-1" } } as SubmissionCreateResponse;

  function confirmSubmit() {
    fireEvent.click(button("Nộp bài"));
    fireEvent.click(button("Xác nhận nộp"));
  }

  it("locks final export while the gate is closed but still allows draft export", async () => {
    const editor = editorAt(1, "Gốc");
    editor.validation.gate.final_export_allowed = false;
    vi.mocked(getDraft).mockResolvedValue(editor);
    await openEditor();
    fireEvent.click(button("Mở thanh kiểm tra và xuất"));

    expect(button("Tải DOCX bản cuối").disabled).toBe(true);
    expect(button("Tải PDF bản cuối").disabled).toBe(true);
    expect(button("Tải DOCX bản nháp").disabled).toBe(false);
    expect(button("Tải PDF bản nháp").disabled).toBe(false);
  });

  it("locks every export until the visible text is saved", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc"));
    vi.mocked(saveDraft).mockResolvedValue(editorAt(2, "Mới"));
    await openEditor();
    fireEvent.click(button("Mở thanh kiểm tra và xuất"));
    const exports = () => screen.getAllByRole<HTMLButtonElement>("button", { name: /^Tải (DOCX|PDF)/ });

    type("Mới");
    expect(exports().map((item) => item.disabled)).toEqual([true, true, true, true]);

    await wait(750);
    expect(exports().map((item) => item.disabled)).toEqual([false, false, false, false]);
  });

  it("disables readonly Fields and saves only the editable ones of an assigned Draft", async () => {
    const withReadonly = (version: number, value: string) => {
      const editor = editorAt(version, value, true);
      editor.fields.push({ ...editor.fields[0], id: 2, field_key: "nen", label: "Bối cảnh" });
      editor.draft.field_values.nen = "Không được sửa";
      editor.assignment_context!.field_access.push({
        template_field_id: 2,
        field_key: "nen",
        access_mode: "readonly",
      });
      return editor;
    };
    vi.mocked(getDraft).mockResolvedValue(withReadonly(1, "Gốc"));
    vi.mocked(saveDraft).mockResolvedValue(withReadonly(2, "Mới"));
    await openEditor();
    expect(screen.getByLabelText<HTMLInputElement>(/Bối cảnh/).disabled).toBe(true);
    expect(input().disabled).toBe(false);

    type("Mới");
    await wait(750);

    expect(savedRequests()).toEqual([{ expected_version: 1, field_values: { ten: "Mới" } }]);
  });

  it("refuses to submit while a version conflict is unresolved", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc", true));
    vi.mocked(saveDraft).mockRejectedValueOnce(conflict());
    vi.mocked(saveDraft).mockResolvedValue(editorAt(2, "Mới", true));
    vi.mocked(createSubmission).mockResolvedValue(submitted);
    await openEditor();
    type("Mới");
    await wait(750);

    confirmSubmit();
    await wait();

    expect(screen.getByRole("dialog").textContent).toContain("Hãy xử lý xung đột");
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(createSubmission).not.toHaveBeenCalled();
  });

  it("does not submit when the last edits cannot be saved", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc", true));
    vi.mocked(saveDraft).mockRejectedValue(new ApiError("Giá trị không hợp lệ", 422));
    vi.mocked(createSubmission).mockResolvedValue(submitted);
    await openEditor();
    type("Sai");

    confirmSubmit();
    await wait();

    expect(screen.getByRole("dialog").textContent).toContain("Không thể lưu bản nháp trước khi nộp");
    expect(createSubmission).not.toHaveBeenCalled();
  });

  it("retries a failed autosave after 2 seconds, then 4, keeping the typed text", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc"));
    vi.mocked(saveDraft).mockRejectedValueOnce(new ApiError("Bận", 503));
    vi.mocked(saveDraft).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.mocked(saveDraft).mockResolvedValue(editorAt(2, "Mới"));
    await openEditor();
    type("Mới");
    await wait(750);
    expect(saveDraft).toHaveBeenCalledTimes(1);

    await wait(1_999);
    expect(saveDraft).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(saveDraft).toHaveBeenCalledTimes(2);
    expect(input().value).toBe("Mới");

    await wait(3_999);
    expect(saveDraft).toHaveBeenCalledTimes(2);
    await wait(1);
    expect(saveDraft).toHaveBeenCalledTimes(3);
    expect(screen.getByText("Bản nháp v2")).toBeTruthy();
  });

  it("shows the preview error and offers retry when rendering fails (UC-A09 TC04)", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc"));
    vi.mocked(requestPreview)
      .mockRejectedValueOnce(new Error("Không tạo được PDF"))
      .mockResolvedValueOnce({
        id: 12,
        draft_id: 42,
        source_draft_version: 1,
        format: "pdf",
        purpose: "preview",
        artifact_id: 102,
        sha256: "ghi",
        filename: "preview-retry.pdf",
        rendered_at: "2026-12-27T00:00:00Z",
        content_url: "/api/drafts/42/renders/12",
      });
    vi.mocked(apiDownload).mockResolvedValue({
      blob: new Blob(["%PDF-1.4"], { type: "application/pdf" }),
      filename: "preview-retry.pdf",
      headers: new Headers(),
    });
    await openEditor();
    await wait(10);

    expect(requestPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toContain("Không tạo được PDF");

    fireEvent.click(screen.getByRole("button", { name: "Thử tạo lại preview" }));
    await wait(10);

    expect(requestPreview).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Thử tạo lại preview" })).toBeNull();
    expect(screen.getByTitle(/PDF preview/)).toBeTruthy();
  });

  it("does not retry a value the server rejected until the user edits it", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc"));
    vi.mocked(saveDraft).mockRejectedValue(new ApiError("Giá trị không hợp lệ", 422));
    await openEditor();
    type("Sai");
    await wait(60_000);
    expect(saveDraft).toHaveBeenCalledTimes(1);

    type("Đúng");
    await wait(750);
    expect(saveDraft).toHaveBeenCalledTimes(2);
  });

  const later = <T,>(value: T, ms: number) =>
    new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

  it("keeps text typed while the Draft reloads after a successful Submit", async () => {
    vi.mocked(getDraft).mockResolvedValueOnce(editorAt(1, "Gốc", true));
    vi.mocked(getDraft).mockImplementation(() => later(editorAt(1, "Gốc", true), 300));
    vi.mocked(saveDraft).mockResolvedValue(editorAt(2, "Gõ sau khi nộp", true));
    vi.mocked(createSubmission).mockResolvedValue(submitted);
    await openEditor();
    confirmSubmit();
    await wait(50);

    type("Gõ sau khi nộp");
    await wait(5_000);

    expect(input().value).toBe("Gõ sau khi nộp");
    expect(savedRequests()).toEqual([
      { expected_version: 1, field_values: { ten: "Gõ sau khi nộp" } },
    ]);
  });

  it("keeps text already autosaved when an older reload arrives late", async () => {
    vi.mocked(getDraft).mockResolvedValueOnce(editorAt(1, "Gốc", true));
    vi.mocked(getDraft).mockImplementation(() => later(editorAt(1, "Gốc", true), 2_000));
    vi.mocked(saveDraft).mockResolvedValue(editorAt(2, "Gõ sau khi nộp", true));
    vi.mocked(createSubmission).mockResolvedValue(submitted);
    await openEditor();
    confirmSubmit();
    await wait(50);
    type("Gõ sau khi nộp");
    await wait(5_000);

    expect(input().value).toBe("Gõ sau khi nộp");
    expect(screen.getByText("Bản nháp v2")).toBeTruthy();
  });

  it("waits for a running autosave and then submits the saved version", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc", true));
    vi.mocked(saveDraft).mockImplementation(() => later(editorAt(2, "Mới", true), 1_000));
    vi.mocked(createSubmission).mockResolvedValue(submitted);
    await openEditor();
    type("Mới");
    await wait(800);

    confirmSubmit();
    await wait(3_000);

    expect(vi.mocked(createSubmission).mock.calls).toEqual([
      [{ assignment_id: 9, expected_draft_version: 2 }],
    ]);
  });

  it.each([
    ["an empty", "", "editable"],
    ["a plain-text", "Chữ thường", "editable"],
    ["a readonly", "Chữ thường", "readonly"],
  ] as const)("does not save when a Draft with %s long-text Field is only opened", async (_name, value, mode) => {
    const editor = editorAt(1, value, true);
    editor.fields[0].field_type = "long_text";
    editor.assignment_context!.field_access[0].access_mode = mode;
    vi.mocked(getDraft).mockResolvedValue(editor);
    vi.mocked(saveDraft).mockResolvedValue(editor);

    await openEditor();
    await wait(5_000);

    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("shows AI error without blocking final export when semantic check fails (UC-A07 A1)", async () => {
    const editor = editorAt(1, "Gốc");
    editor.fields[0].semantic_criteria = [{ id: "c1", description: "Rõ mục tiêu" }];
    vi.mocked(getDraft).mockResolvedValue(editor);
    vi.mocked(runSemanticCheck).mockRejectedValue(new Error("Dịch vụ AI tạm ngừng"));

    await openEditor();
    fireEvent.click(button("Mở thanh kiểm tra và xuất"));
    fireEvent.click(button("Kiểm tra ngữ nghĩa (AI)"));
    await wait();

    expect(screen.getByText(/Lỗi AI: Dịch vụ AI tạm ngừng/)).toBeTruthy();
    expect(button("Tải DOCX bản cuối").disabled).toBe(false);
  });

  it("shows an error and keeps export buttons clickable for retry when rendering fails (UC-A09 A3)", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc"));
    vi.mocked(exportDraft).mockRejectedValue(new Error("Xuất DOCX thất bại"));

    await openEditor();
    fireEvent.click(button("Mở thanh kiểm tra và xuất"));
    fireEvent.click(button("Tải DOCX bản cuối"));
    await wait();

    expect(screen.getByText("Xuất DOCX thất bại")).toBeTruthy();
    expect(button("Tải DOCX bản cuối").disabled).toBe(false);
  });

  it("informs the filler when the template has no approved checklist (UC-A07 A2)", async () => {
    const editor = editorAt(1, "Gốc");
    editor.checklist_approved = false;
    vi.mocked(getDraft).mockResolvedValue(editor);

    await openEditor();

    // The server keeps enforcing rules set on the Fields, so the notice must not deny it.
    expect(
      screen.getByText("Chưa duyệt Checklist — vẫn áp dụng quy tắc đã đặt cho từng trường"),
    ).toBeTruthy();
  });

  it("preserves ?field query string and focuses the mentioned field on assigned drafts (ISS-028)", async () => {
    const editor = editorAt(1, "Gốc");
    editor.assignment_context = {
      task_id: 9,
      assignment_id: 14,
      workspace_id: 3,
      can_submit: true,
      field_access: [{ template_field_id: 1, field_key: "ten", access_mode: "editable" }],
    };
    vi.mocked(getDraft).mockResolvedValue(editor);
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    render(
      <MemoryRouter initialEntries={["/drafts/42?field=ten"]}>
        <Routes>
          <Route path="/drafts/:draftId" element={<DraftEditorPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await wait(10);
    await wait(100);

    const input = document.getElementById("field-1");
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
    expect(scrollSpy).toHaveBeenCalled();
  });

  it("retries a failed autosave immediately when the browser comes back online (ISS-025)", async () => {
    vi.mocked(getDraft).mockResolvedValue(editorAt(1, "Gốc"));
    vi.mocked(saveDraft)
      .mockRejectedValueOnce(new Error("Mất kết nối mạng"))
      .mockResolvedValueOnce(editorAt(2, "Bản sửa offline"));

    await openEditor();
    type("Bản sửa offline");
    await wait(750);

    expect(savedRequests()).toHaveLength(1);
    expect(screen.getByText(/Sẽ tự thử lại sau 2 giây/)).toBeTruthy();

    // Browser reconnects before the 2-second backoff timer expires.
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
    });
    await wait(10);

    expect(savedRequests()).toHaveLength(2);
    expect(savedRequests()[1]).toEqual({
      expected_version: 1,
      field_values: { ten: "Bản sửa offline" },
    });
    expect(screen.getByText("Đã tự động lưu")).toBeTruthy();
  });
});
