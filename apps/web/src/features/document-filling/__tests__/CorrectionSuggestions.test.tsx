// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiDownload } from "../../../shared/api/http";
import {
  getDraft,
  requestCorrectionSuggestions,
  requestPreview,
  saveDraft,
} from "../api";
import { DraftEditorPage } from "../DraftEditorPage";
import type { CorrectionSuggestionsResult, DraftEditor } from "../types";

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

function makeEditor(overrides: Partial<DraftEditor> = {}): DraftEditor {
  return {
    draft: {
      id: 42,
      template_id: 7,
      title: "Tờ trình kinh phí",
      is_personal: true,
      field_values: {
        trich_yeu: "Kính gữi  đề xuất ngày 5 tháng 2 năm 2026",
        readonly_ctx: "Kính gữi  trường chỉ đọc",
      },
      version: 2,
      updated_at: "2026-12-28T03:00:00Z",
    },
    template_name: "Tờ trình",
    checklist_approved: true,
    fields: [
      {
        id: 1,
        field_key: "trich_yeu",
        label: "Trích yếu",
        field_type: "short_text",
        is_required: true,
        instructions: null,
        display_order: 0,
        bindings: [],
        choice_options: [],
        automatic_rules: [],
        semantic_criteria: [],
      },
      {
        id: 2,
        field_key: "readonly_ctx",
        label: "Bối cảnh chỉ đọc",
        field_type: "short_text",
        is_required: false,
        instructions: null,
        display_order: 1,
        bindings: [],
        choice_options: [],
        automatic_rules: [],
        semantic_criteria: [],
      },
    ],
    validation: {
      draft_id: 42,
      draft_version: 2,
      checked_field_keys: ["trich_yeu"],
      findings: [],
      gate: {
        final_export_allowed: true,
        submit_allowed: true,
        blocking_codes: [],
        warning_codes: [],
      },
    },
    required_complete: 1,
    required_total: 1,
    assignment_context: {
      task_id: 9,
      assignment_id: 15,
      workspace_id: 3,
      can_submit: true,
      field_access: [
        { template_field_id: 1, field_key: "trich_yeu", access_mode: "editable" },
        { template_field_id: 2, field_key: "readonly_ctx", access_mode: "readonly" },
      ],
    },
    ...overrides,
  };
}

function makeSuggestionsResponse(
  suggestions: CorrectionSuggestionsResult["suggestions"],
  llmStatus: CorrectionSuggestionsResult["llm_status"] = "disabled",
): CorrectionSuggestionsResult {
  return {
    draft_version: 2,
    provider: "disabled",
    model: "none",
    guard_provider: "disabled",
    prompt_version: "1.0.0",
    llm_status: llmStatus,
    checked_at: "2026-12-28T03:01:00Z",
    suggestions,
    diagnostics: [],
    is_stale: false,
  };
}

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={["/drafts/42"]}>
      <Routes>
        <Route path="/drafts/:draftId" element={<DraftEditorPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(requestPreview).mockResolvedValue({
    id: 1,
    draft_id: 42,
    source_draft_version: 2,
    format: "pdf",
    purpose: "preview",
    artifact_id: 10,
    sha256: "abc",
    filename: "preview.pdf",
    rendered_at: "2026-12-28T03:00:00Z",
    content_url: "/api/renders/1/content",
  });
  vi.mocked(apiDownload).mockResolvedValue({
    blob: new Blob(["%PDF"], { type: "application/pdf" }),
    filename: "preview.pdf",
    headers: new Headers(),
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("UC-A08 Review Correction Suggestions in DraftEditorPage", () => {
  it("shows empty notice when no minor errors are found (UC-A08 A1)", async () => {
    vi.mocked(getDraft).mockResolvedValue(makeEditor());
    vi.mocked(requestCorrectionSuggestions).mockResolvedValue(makeSuggestionsResponse([]));

    renderEditor();
    const button = await screen.findByRole("button", { name: "Gợi ý sửa lỗi" });
    fireEvent.click(button);

    expect(
      await screen.findByText("Không phát hiện lỗi nhỏ cần đề xuất sửa."),
    ).toBeTruthy();
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("requires a content check before suggestions can be requested (UC-A08 pre-condition)", async () => {
    const editor = makeEditor();
    editor.fields[0].semantic_criteria = [
      { id: "c1", criterion: "Nêu rõ mục đích", check_at: "draft", source: "manual" },
    ];
    vi.mocked(getDraft).mockResolvedValue(editor);

    renderEditor();
    const button = await screen.findByRole<HTMLButtonElement>("button", { name: "Gợi ý sửa lỗi" });

    expect(button.disabled).toBe(true);
    expect(screen.getByText("Hãy chạy kiểm tra nội dung trước khi yêu cầu gợi ý sửa lỗi."))
      .toBeTruthy();
    expect(requestCorrectionSuggestions).not.toHaveBeenCalled();
  });

  it("rejecting all suggestions leaves Draft untouched without saving (UC-A08 A2)", async () => {
    const initial = makeEditor();
    vi.mocked(getDraft).mockResolvedValue(initial);
    vi.mocked(requestCorrectionSuggestions).mockResolvedValue(
      makeSuggestionsResponse([
        {
          id: "sug_typo",
          field_key: "trich_yeu",
          field_label: "Trích yếu",
          category: "spelling",
          source: "rule",
          original_text: "Kính gữi",
          suggested_text: "Kính gửi",
          start_offset: 0,
          end_offset: 8,
          context_before: "",
          context_after: "  đề xuất",
          reason: "Sửa dấu thanh.",
          is_sensitive_entity: false,
          sensitive_entity_reasons: [],
        },
      ]),
    );

    renderEditor();
    fireEvent.click(await screen.findByRole("button", { name: "Gợi ý sửa lỗi" }));
    expect(await screen.findByText("Kính gữi")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "✗ Bỏ tất cả" }));

    const input = screen.getByRole("textbox", { name: /Trích yếu/ }) as HTMLInputElement;
    expect(input.value).toBe("Kính gữi  đề xuất ngày 5 tháng 2 năm 2026");
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("applies safe suggestions via bulk action, excludes sensitive entities, and requires 2-step confirm for sensitive entity", async () => {
    const initial = makeEditor();
    vi.mocked(getDraft).mockResolvedValue(initial);
    vi.mocked(saveDraft).mockImplementation(async (_id, payload) => ({
      ...initial,
      draft: {
        ...initial.draft,
        field_values: { ...initial.draft.field_values, ...payload.field_values },
        version: initial.draft.version + 1,
      },
    }));
    vi.mocked(requestCorrectionSuggestions).mockResolvedValue(
      makeSuggestionsResponse([
        {
          id: "sug_typo",
          field_key: "trich_yeu",
          field_label: "Trích yếu",
          category: "spelling",
          source: "rule",
          original_text: "Kính gữi",
          suggested_text: "Kính gửi",
          start_offset: 0,
          end_offset: 8,
          context_before: "",
          context_after: "  đề xuất",
          reason: "Sửa lỗi chính tả.",
          is_sensitive_entity: false,
          sensitive_entity_reasons: [],
        },
        {
          id: "sug_space",
          field_key: "trich_yeu",
          field_label: "Trích yếu",
          category: "punctuation",
          source: "rule",
          original_text: "  ",
          suggested_text: " ",
          start_offset: 8,
          end_offset: 10,
          context_before: "Kính gữi",
          context_after: "đề xuất",
          reason: "Bỏ khoảng trắng thừa.",
          is_sensitive_entity: false,
          sensitive_entity_reasons: [],
        },
        {
          id: "sug_date",
          field_key: "trich_yeu",
          field_label: "Trích yếu",
          category: "convention",
          source: "rule",
          original_text: "ngày 5 tháng 2 năm 2026",
          suggested_text: "ngày 05 tháng 02 năm 2026",
          start_offset: 18,
          end_offset: 41,
          context_before: "đề xuất ",
          context_after: "",
          reason: "Chuẩn hóa ngày ND30.",
          is_sensitive_entity: true,
          sensitive_entity_reasons: ["date", "number"],
        },
        // Even if somehow returned for a readonly field, DraftFieldInput must never display it.
        {
          id: "sug_ro",
          field_key: "readonly_ctx",
          field_label: "Bối cảnh chỉ đọc",
          category: "spelling",
          source: "rule",
          original_text: "Kính gữi",
          suggested_text: "Kính gửi",
          start_offset: 0,
          end_offset: 8,
          context_before: "",
          context_after: "",
          reason: "Không được hiển thị.",
          is_sensitive_entity: false,
          sensitive_entity_reasons: [],
        },
      ]),
    );

    renderEditor();
    fireEvent.click(await screen.findByRole("button", { name: "Gợi ý sửa lỗi" }));

    // Sensitive entity badge is highlighted separately.
    expect(await screen.findByText(/Cần xác nhận kỹ: ngày tháng, số liệu/)).toBeTruthy();

    // Readonly field renders zero suggestion cards.
    const readonlyWrapper = document.querySelector('[data-field-key="readonly_ctx"]');
    expect(readonlyWrapper?.querySelector(".doc-field-suggestions")).toBeNull();

    // Accept all safe suggestions applies ONLY non-sensitive ones (typo + space; date stays untouched).
    fireEvent.click(screen.getByRole("button", { name: /Nhận tất cả gợi ý an toàn/ }));
    const input = screen.getByRole("textbox", { name: /Trích yếu/ }) as HTMLInputElement;
    expect(input.value).toBe("Kính gửi đề xuất ngày 5 tháng 2 năm 2026");

    // Sensitive date suggestion still pending and requires 2-step confirmation.
    const sensitiveCard = document.querySelector('[data-suggestion-id="sug_date"]');
    expect(sensitiveCard).not.toBeNull();
    const firstClick = sensitiveCard!.querySelector(".doc-suggestion-accept") as HTMLButtonElement;
    fireEvent.click(firstClick);

    // Still not applied until explicit confirmation button is clicked!
    expect(input.value).toBe("Kính gửi đề xuất ngày 5 tháng 2 năm 2026");
    const confirmBtn = await screen.findByRole("button", { name: "Xác nhận áp dụng" });
    fireEvent.click(confirmBtn);

    expect(input.value).toBe("Kính gửi đề xuất ngày 05 tháng 02 năm 2026");

    // Autosave persists the accepted changes to the backend.
    await waitFor(
      () => {
        expect(saveDraft).toHaveBeenCalledWith(42, {
          expected_version: 2,
          field_values: {
            trich_yeu: "Kính gửi đề xuất ngày 05 tháng 02 năm 2026",
          },
        });
      },
      { timeout: 2000 },
    );
  });

  it.each([
    ["failed", /AI chưa soát được/],
    ["partial", /AI chưa soát hết/],
  ] as const)("does not claim the text is clean when the AI check %s", async (status, notice) => {
    vi.mocked(getDraft).mockResolvedValue(makeEditor());
    vi.mocked(requestCorrectionSuggestions).mockResolvedValue(makeSuggestionsResponse([], status));

    renderEditor();
    fireEvent.click(await screen.findByRole("button", { name: "Gợi ý sửa lỗi" }));

    expect(await screen.findByText(notice)).toBeTruthy();
    expect(screen.queryByText("Không phát hiện lỗi nhỏ cần đề xuất sửa.")).toBeNull();
  });
});
