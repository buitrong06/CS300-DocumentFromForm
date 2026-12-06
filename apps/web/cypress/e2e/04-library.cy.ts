import {
  draftSummary,
  templateSummary,
} from "../support/factories";

describe("Feature 4 — Template library and personal Drafts", () => {
  it("lists templates and Drafts with links to their workspaces", () => {
    cy.intercept("GET", "**/api/templates", {
      body: [
        templateSummary({ id: 101, name: "Tờ trình E2E", status: "published", version: 2 }),
        templateSummary({
          id: 102,
          name: "Mẫu đang cấu hình",
          status: "draft",
          version: 1,
          published_at: null,
        }),
      ],
    }).as("listTemplates");
    cy.intercept("GET", "**/api/drafts", {
      body: [draftSummary({ id: 401, title: "Bản nháp E2E", version: 3 })],
    }).as("listDrafts");

    cy.visit("/app/forms");
    cy.wait("@listTemplates");
    cy.wait("@listDrafts");

    cy.contains("a", "Tờ trình E2E").should("have.attr", "href", "/app/forms/101");
    cy.contains("a", "Mẫu đang cấu hình").should("have.attr", "href", "/app/forms/102");
    cy.contains("a", "Bản nháp E2E").should("have.attr", "href", "/app/drafts/401");
    cy.contains("Đã xuất bản · v2").should("be.visible");
    cy.contains("Đang cấu hình · v1").should("be.visible");
    cy.contains("Tờ trình E2E · v3").should("be.visible");
  });

  it("shows empty states when the workspace has no templates or Drafts", () => {
    cy.intercept("GET", "**/api/templates", { body: [] }).as("listTemplates");
    cy.intercept("GET", "**/api/drafts", { body: [] }).as("listDrafts");

    cy.visit("/app/forms");
    cy.wait("@listTemplates");
    cy.wait("@listDrafts");

    cy.contains("Chưa có Mẫu biểu nào.").should("be.visible");
    cy.contains("Chưa có Bản nháp. Hãy mở một Mẫu biểu đã xuất bản để tạo.").should(
      "be.visible",
    );
  });

  it("shows an alert instead of crashing when the library cannot load", () => {
    cy.intercept("GET", "**/api/templates", {
      statusCode: 500,
      body: { detail: "Không thể tải thư viện." },
    }).as("listTemplates");
    cy.intercept("GET", "**/api/drafts", { body: [] }).as("listDrafts");

    cy.visit("/app/forms");
    cy.wait("@listTemplates");

    cy.get('[role="alert"]').should("contain.text", "Không thể tải thư viện.");
    cy.contains("h1", "Thư viện biểu mẫu").should("be.visible");
    cy.contains("a", "Tạo mẫu biểu").should("be.visible");
  });
});
