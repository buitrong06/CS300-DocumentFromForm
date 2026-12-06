import {
  draftEditor,
  renderSnapshot,
  validationResult,
} from "../support/factories";

function editorAt(version: number, fullName: string) {
  return draftEditor({
    draft: {
      id: 401,
      template_id: 101,
      title: "Bản nháp E2E",
      is_personal: true,
      field_values: { full_name: fullName },
      version,
      updated_at: "2026-01-01T00:00:00Z",
    },
    validation: validationResult({
      draft_id: 401,
      draft_version: version,
      gate: {
        final_export_allowed: true,
        submit_allowed: true,
        blocking_codes: [],
        warning_codes: [],
      },
    }),
    required_complete: fullName ? 1 : 0,
    required_total: 1,
  });
}

function stubPreview() {
  cy.intercept("POST", "**/api/drafts/401/renders/preview", (request) => {
    const expectedVersion = (request.body as { expected_version: number }).expected_version;
    request.reply({
      body: renderSnapshot({
        id: 900 + expectedVersion,
        draft_id: 401,
        source_draft_version: expectedVersion,
        content_url: `/api/render-snapshots/${900 + expectedVersion}/content`,
      }),
    });
  }).as("preview");
  cy.intercept("GET", "**/api/render-snapshots/*/content", {
    body: "%PDF-1.4\n% preview stub\n",
    headers: { "content-type": "application/pdf" },
  });
}

describe("Feature 5 — Draft autosave, conflicts, and retries", () => {
  it("autosaves an edit and keeps it after reloading the Draft", () => {
    let current = editorAt(1, "Nguyễn Minh Anh");

    cy.intercept("GET", "**/api/drafts/401", (request) => {
      request.reply({ body: current });
    }).as("getDraft");
    cy.intercept("PUT", "**/api/drafts/401", (request) => {
      const body = request.body as { expected_version: number; field_values: Record<string, string> };
      current = editorAt(body.expected_version + 1, body.field_values.full_name ?? "");
      request.reply({ body: current });
    }).as("saveDraft");
    stubPreview();

    cy.visit("/app/drafts/401");
    cy.wait("@getDraft");
    cy.get("#field-1").type("{selectall}Trần Minh Anh");

    cy.wait("@saveDraft").its("request.body.field_values.full_name").should("eq", "Trần Minh Anh");
    cy.contains("Đã tự động lưu").should("be.visible");

    cy.reload();
    cy.wait("@getDraft");
    cy.get("#field-1").should("have.value", "Trần Minh Anh");
  });

  it("keeps local edits and offers recovery actions on a version conflict", () => {
    const current = editorAt(1, "Nguyễn Minh Anh");

    cy.intercept("GET", "**/api/drafts/401", { body: current }).as("getDraft");
    cy.intercept("PUT", "**/api/drafts/401", {
      statusCode: 409,
      body: { detail: "Bản nháp đã được thay đổi ở nơi khác." },
    }).as("saveDraft");
    stubPreview();

    cy.visit("/app/drafts/401");
    cy.wait("@getDraft");
    cy.get("#field-1").type("{selectall}Giá trị cục bộ");
    cy.wait("@saveDraft");

    cy.contains("Xung đột phiên bản — cần xác nhận trước khi lưu lại").should("be.visible");
    cy.get("#field-1").should("have.value", "Giá trị cục bộ");
    cy.contains("button", "Tải phiên bản mới").should("be.visible");
    cy.contains("button", "Lưu thay đổi của tôi").should("be.visible");
  });

  it("retries a transient save failure without losing the edit", () => {
    let current = editorAt(1, "Nguyễn Minh Anh");
    let attempts = 0;

    cy.intercept("GET", "**/api/drafts/401", { body: current }).as("getDraft");
    cy.intercept("PUT", "**/api/drafts/401", (request) => {
      attempts += 1;
      if (attempts === 1) {
        request.reply({ statusCode: 500, body: { detail: "Tạm thời không thể lưu." } });
        return;
      }
      const body = request.body as { expected_version: number; field_values: Record<string, string> };
      current = editorAt(body.expected_version + 1, body.field_values.full_name ?? "");
      request.reply({ body: current });
    }).as("saveDraft");
    stubPreview();

    cy.visit("/app/drafts/401");
    cy.wait("@getDraft");
    cy.get("#field-1").type("{selectall}Trần Minh Anh");

    cy.contains("Sẽ tự thử lại sau 2 giây.").should("be.visible");
    cy.contains("Đã tự động lưu", { timeout: 15_000 }).should("be.visible");
    cy.get("@saveDraft.all").should("have.length.at.least", 2);
    cy.get("#field-1").should("have.value", "Trần Minh Anh");
  });
});
