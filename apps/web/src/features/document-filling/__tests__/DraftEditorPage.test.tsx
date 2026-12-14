import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { DraftFieldInput } from "../components/DraftFieldInput";
import { DraftEditorPage } from "../DraftEditorPage";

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
    // Internal requirement IDs are not shown to people filling a form.
    expect(html).not.toMatch(/UC-[ABC]\d/);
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

    expect(html).toContain("pa04-field-warning");
    expect(html).toContain("Chưa nêu rõ đối tượng tham gia.");
  });
});
