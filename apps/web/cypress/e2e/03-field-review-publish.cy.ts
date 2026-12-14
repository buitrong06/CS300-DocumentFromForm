import type { FieldCandidate } from "../../src/features/template-authoring/formGeneration";
import {
  fieldCandidate,
  reviewGeneration,
  templateDraft,
} from "../support/factories";

const firstField = fieldCandidate({ id: "c1", label: "Họ và tên" });
const secondField = fieldCandidate({
  id: "c2",
  label: "Ngày sinh",
  type: "date",
  occurrences: [],
  evidence: ["Ngày sinh"],
  instructions: [{ text: "Định dạng DD/MM/YYYY." }],
});

function stubReviewPage(getTemplate: () => ReturnType<typeof templateDraft>) {
  cy.intercept("GET", "**/api/templates/301", (request) => {
    request.reply({ body: getTemplate() });
  }).as("getTemplate");
  cy.intercept("GET", "**/api/templates/301/source-preview", {
    body: "<p>Họ và tên: ........................................</p><p>Ngày sinh: ....../....../......</p>",
    headers: { "content-type": "text/html; charset=utf-8" },
  }).as("sourcePreview");
}

describe("Feature 3 — Review Fields and publish a template", () => {
  it("publishes only after every detected Field is resolved", () => {
    const draft = templateDraft({
      id: 301,
      review: reviewGeneration({ candidates: [firstField, secondField] }),
    });
    const saved = templateDraft({
      id: 301,
      review: reviewGeneration({
        revision: 2,
        candidates: [
          { ...firstField, status: "accepted" },
          { ...secondField, status: "accepted" },
        ],
      }),
    });
    const published = { ...saved, status: "published" as const };

    stubReviewPage(() => draft);
    cy.intercept("PUT", "**/api/templates/301/field-review", { body: saved }).as("saveReview");
    cy.intercept("POST", "**/api/templates/301/publish", { body: published }).as("publish");
    cy.on("window:confirm", () => true);

    cy.visit("/app/forms/301");
    cy.wait("@getTemplate");
    cy.contains("button", "Xuất bản Mẫu biểu").should("be.disabled");

    cy.contains("button", "Họ và tên").click();
    cy.contains("button", "Duyệt Field").click();
    cy.contains("button", "Ngày sinh").click();
    cy.contains("button", "Duyệt Field").click();

    cy.contains("button", "Xuất bản Mẫu biểu").should("not.be.disabled").click();
    cy.wait("@saveReview");
    cy.wait("@publish");
    cy.contains("Đã xuất bản").should("be.visible");
    cy.contains("button", "Tạo Bản nháp").should("be.visible");
  });

  it("keeps publishing disabled while a Field is still unresolved", () => {
    const draft = templateDraft({
      id: 301,
      review: reviewGeneration({
        candidates: [
          { ...firstField, status: "accepted" },
          { ...secondField, status: "proposed" },
        ],
      }),
    });

    stubReviewPage(() => draft);
    cy.visit("/app/forms/301");
    cy.wait("@getTemplate");

    cy.contains("1 Field chờ duyệt").should("be.visible");
    cy.contains("button", "Xuất bản Mẫu biểu").should("be.disabled");
  });

  it("persists Field label and required-rule edits across a reload", () => {
    let current = templateDraft({
      id: 301,
      review: reviewGeneration({ candidates: [firstField, secondField] }),
    });

    stubReviewPage(() => current);
    cy.intercept("PUT", "**/api/templates/301/field-review", (request) => {
      const candidates = request.body.candidates as FieldCandidate[];
      current = {
        ...current,
        review: current.review ? { ...current.review, candidates } : null,
      };
      request.reply({ body: current });
    }).as("saveReview");

    cy.visit("/app/forms/301");
    cy.wait("@getTemplate");
    cy.contains("button", "Họ và tên").click();
    cy.contains("label", "Nhãn Field").find("input").clear().type("Họ tên mới");
    cy.contains("label", "Bắt buộc").find('input[type="checkbox"]').uncheck();
    cy.contains("button", "Lưu cấu hình").click();

    cy.wait("@saveReview");
    cy.contains("Đã lưu cấu hình Field.").should("be.visible");
    cy.contains("Chưa lưu cấu hình").should("not.exist");

    cy.reload();
    cy.wait("@getTemplate");
    cy.contains("button", "Họ tên mới").should("be.visible");
    cy.contains("label", "Bắt buộc").find('input[type="checkbox"]').should("not.be.checked");
  });
});
