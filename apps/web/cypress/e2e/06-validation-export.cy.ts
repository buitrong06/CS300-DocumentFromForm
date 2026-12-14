import {
  draftEditor,
  renderSnapshot,
  validationFinding,
  validationResult,
} from "../support/factories";

function stubDraft(editor: ReturnType<typeof draftEditor>) {
  cy.intercept("GET", "**/api/drafts/601", { body: editor }).as("getDraft");
  cy.intercept("POST", "**/api/drafts/601/renders/preview", (request) => {
    const expectedVersion = (request.body as { expected_version: number }).expected_version;
    request.reply({
      body: renderSnapshot({
        id: 960,
        draft_id: 601,
        source_draft_version: expectedVersion,
        content_url: "/api/render-snapshots/960/content",
      }),
    });
  }).as("preview");
  cy.intercept("GET", "**/api/render-snapshots/960/content", {
    body: "%PDF-1.4\n% preview stub\n",
    headers: { "content-type": "application/pdf" },
  });
}

function draftWithValidation(overrides: Parameters<typeof draftEditor>[0]) {
  return draftEditor({
    draft: {
      id: 601,
      template_id: 101,
      title: "Bản nháp kiểm tra",
      is_personal: true,
      field_values: { full_name: "Nguyễn Minh Anh" },
      version: 1,
      updated_at: "2026-01-01T00:00:00Z",
    },
    ...overrides,
  });
}

describe("Feature 6 — Validation findings and export gating", () => {
  it("allows draft export but blocks final export when a required Field is missing", () => {
    const editor = draftWithValidation({
      draft: {
        id: 601,
        template_id: 101,
        title: "Bản nháp kiểm tra",
        is_personal: true,
        field_values: { full_name: "" },
        version: 1,
        updated_at: "2026-01-01T00:00:00Z",
      },
      validation: validationResult({
        draft_id: 601,
        draft_version: 1,
        findings: [validationFinding()],
        gate: {
          final_export_allowed: false,
          submit_allowed: false,
          blocking_codes: ["required.full_name"],
          warning_codes: [],
        },
      }),
      required_complete: 0,
      required_total: 1,
    });
    stubDraft(editor);

    cy.visit("/app/drafts/601");
    cy.wait("@getDraft");

    cy.contains("button", "Tải DOCX bản nháp").should("not.be.disabled");
    cy.contains("button", "Tải PDF bản nháp").should("not.be.disabled");
    cy.contains("button", "Tải DOCX bản cuối").should("be.disabled");
    cy.contains("button", "Tải PDF bản cuối").should("be.disabled");
    cy.get('[aria-label="Lỗi cần xử lý trước khi xuất bản cuối"]').should(
      "contain.text",
      "Trường bắt buộc chưa được điền.",
    );
  });

  it("blocks final export when an automatic rule fails", () => {
    const editor = draftWithValidation({
      validation: validationResult({
        draft_id: 601,
        draft_version: 1,
        findings: [
          validationFinding({
            kind: "automatic_rule",
            code: "rule.date_after_created",
            message: "Ngày tổ chức phải sau ngày lập.",
          }),
        ],
        gate: {
          final_export_allowed: false,
          submit_allowed: false,
          blocking_codes: ["rule.date_after_created"],
          warning_codes: [],
        },
      }),
    });
    stubDraft(editor);

    cy.visit("/app/drafts/601");
    cy.wait("@getDraft");

    cy.contains("button", "Tải DOCX bản cuối").should("be.disabled");
    cy.get('[aria-label="Lỗi cần xử lý trước khi xuất bản cuối"]').should(
      "contain.text",
      "Ngày tổ chức phải sau ngày lập.",
    );
  });

  it("allows final export when only a semantic warning remains", () => {
    const editor = draftWithValidation({
      validation: validationResult({
        draft_id: 601,
        draft_version: 1,
        findings: [
          validationFinding({
            kind: "semantic_criterion",
            status: "warning",
            code: "semantic.purpose",
            message: "Chưa nêu rõ đối tượng tham gia.",
            criterion: "Nêu mục đích và đối tượng tham gia",
            evidence_quote: "tổ chức giao lưu",
          }),
        ],
        gate: {
          final_export_allowed: true,
          submit_allowed: true,
          blocking_codes: [],
          warning_codes: ["semantic.purpose"],
        },
      }),
    });
    stubDraft(editor);
    cy.intercept("POST", "**/api/drafts/601/exports", (request) => {
      expect(request.body).to.deep.equal({
        expected_version: 1,
        format: "docx",
        purpose: "final_export",
      });
      request.reply({
        statusCode: 200,
        body: "%PDF-1.4\n% final stub\n",
        headers: {
          "content-type": "application/pdf",
          "content-disposition": "attachment; filename*=UTF-8''final.docx",
        },
      });
    }).as("exportFinal");

    cy.visit("/app/drafts/601");
    cy.wait("@getDraft");

    cy.contains("button", "Tải DOCX bản cuối").should("not.be.disabled").click();
    cy.wait("@exportFinal");
    cy.contains("Đã tạo bản cuối DOCX.").should("be.visible");
  });
});
