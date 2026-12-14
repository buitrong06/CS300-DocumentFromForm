import { preset, templateDraft } from "../support/factories";

describe("Feature 1 — Create a template from a Preset", () => {
  beforeEach(() => {
    cy.intercept("GET", "**/api/presets", { body: [preset] }).as("presets");
  });

  it("creates a draft template and opens the Field review", () => {
    const created = templateDraft({
      id: 101,
      name: "Tờ trình E2E",
      status: "draft",
      source_type: "preset",
    });

    cy.intercept("POST", "**/api/templates/from-preset", (request) => {
      expect(request.body).to.include({
        preset_id: 1,
        document_type_key: "to_trinh",
        name: "Tờ trình E2E",
      });
      request.reply({ statusCode: 201, body: created });
    }).as("createTemplate");
    cy.intercept("GET", "**/api/templates/101", { body: created }).as("getTemplate");
    cy.intercept("GET", "**/api/templates/101/source-preview", {
      body: "<p>Họ và tên: ........................................</p>",
      headers: { "content-type": "text/html; charset=utf-8" },
    });

    cy.visit("/app/forms/new");
    cy.contains("button", "Tạo từ Preset").click();
    cy.wait("@presets");
    cy.contains("label", "Tên Mẫu biểu").find("input").type("Tờ trình E2E");
    cy.contains("button", "Tạo bản nháp Mẫu biểu").click();

    cy.wait("@createTemplate");
    cy.url().should("include", "/app/forms/101");
    cy.wait("@getTemplate");
    cy.contains("h1", "Tờ trình E2E").should("be.visible");
    cy.contains("h2", "Field phát hiện").should("be.visible");
  });

  it("keeps the form open when the required template name is empty", () => {
    cy.intercept("POST", "**/api/templates/from-preset", cy.spy().as("createSpy"));

    cy.visit("/app/forms/new");
    cy.contains("button", "Tạo từ Preset").click();
    cy.wait("@presets");
    cy.contains("button", "Tạo bản nháp Mẫu biểu").click();

    cy.get("@createSpy").should("not.have.been.called");
    cy.url().should("include", "/app/forms/new");
    cy.contains("h1", "Tạo Mẫu biểu").should("be.visible");
  });

  it("shows a server error and keeps the entered values", () => {
    cy.intercept("POST", "**/api/templates/from-preset", {
      statusCode: 500,
      body: { detail: "Không thể tạo Mẫu biểu." },
    }).as("createTemplate");

    cy.visit("/app/forms/new");
    cy.contains("button", "Tạo từ Preset").click();
    cy.wait("@presets");
    cy.contains("label", "Tên Mẫu biểu").find("input").type("Tờ trình lỗi");
    cy.contains("button", "Tạo bản nháp Mẫu biểu").click();

    cy.wait("@createTemplate");
    cy.get('[role="status"]').should("contain.text", "Không thể tạo Mẫu biểu.");
    cy.url().should("include", "/app/forms/new");
    cy.contains("label", "Tên Mẫu biểu").find("input").should("have.value", "Tờ trình lỗi");
  });
});
