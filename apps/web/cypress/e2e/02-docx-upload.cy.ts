import { templateDraft } from "../support/factories";

function stubUploadedTemplate(id: number) {
  const created = templateDraft({
    id,
    name: "Mẫu biểu tải lên",
    source_type: "uploaded_docx",
    preset_id: null,
  });
  cy.intercept("GET", `**/api/templates/${id}`, { body: created }).as("getTemplate");
  cy.intercept("GET", `**/api/templates/${id}/source-preview`, {
    body: "<p>Họ và tên: ........................................</p>",
    headers: { "content-type": "text/html; charset=utf-8" },
  }).as("sourcePreview");
  return created;
}

describe("Feature 2 — Upload a DOCX and extract Fields", () => {
  it("uploads a DOCX, opens the review, and shows detected Fields", () => {
    stubUploadedTemplate(201);
    cy.intercept("POST", "**/api/templates/uploaded-docx", (request) => {
      expect(request.headers["x-filename"]).to.contain("to-trinh");
      request.reply({ statusCode: 201, body: { id: 201 } });
    }).as("uploadTemplate");

    cy.visit("/app/forms/new");
    cy.get('input[type="file"]').selectFile("cypress/fixtures/to-trinh.docx", {
      force: true,
    });

    cy.wait("@uploadTemplate");
    cy.url().should("include", "/app/forms/201");
    cy.wait("@getTemplate");
    cy.wait("@sourcePreview");
    cy.contains("h1", "Mẫu biểu tải lên").should("be.visible");
    cy.contains("h2", "Field phát hiện").should("be.visible");
    cy.contains("button", "Họ và tên").should("be.visible");
  });

  it("shows an error when the uploaded file is not a supported DOCX", () => {
    cy.intercept("POST", "**/api/templates/uploaded-docx", {
      statusCode: 400,
      body: { detail: "Chỉ hỗ trợ tệp .docx." },
    }).as("uploadTemplate");

    cy.visit("/app/forms/new");
    cy.get('input[type="file"]').selectFile("cypress/fixtures/not-a-docx.txt", {
      force: true,
    });

    cy.wait("@uploadTemplate");
    cy.get('[role="status"]').should("contain.text", "Chỉ hỗ trợ tệp .docx.");
    cy.url().should("include", "/app/forms/new");
  });

  it("keeps the Field list usable when the source preview fails", () => {
    stubUploadedTemplate(202);
    cy.intercept("POST", "**/api/templates/uploaded-docx", {
      statusCode: 201,
      body: { id: 202 },
    }).as("uploadTemplate");
    cy.intercept("GET", "**/api/templates/202/source-preview", {
      statusCode: 500,
      body: { detail: "Không thể đọc bản xem trước." },
    }).as("sourcePreview");

    cy.visit("/app/forms/new");
    cy.get('input[type="file"]').selectFile("cypress/fixtures/to-trinh.docx", {
      force: true,
    });

    cy.wait("@uploadTemplate");
    cy.wait("@getTemplate");
    cy.wait("@sourcePreview");
    cy.get('[role="status"]').should("contain.text", "Không thể đọc bản xem trước.");
    cy.contains("h2", "Field phát hiện").should("be.visible");
    cy.contains("button", "Họ và tên").should("be.visible");
  });
});
