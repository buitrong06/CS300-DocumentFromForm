const LONG_SUBJECT = 'Đề xuất kế hoạch hoạt động học kỳ một';
const LONG_BODY = 'Đề nghị phê duyệt kế hoạch hoạt động học thuật của học kỳ một.';

const fillRequiredFields = () => {
  cy.field('Trích yếu').find('input').type(LONG_SUBJECT);
  cy.field('Nội dung đề xuất').find('[contenteditable="true"]').type(LONG_BODY);
};

describe('Form filling and export', () => {
  beforeEach(() => {
    cy.createDraft(`Lab2 form ${Date.now()}`).then((draftId) => {
      cy.visitAs('dev-user-001', `/app/drafts/${draftId}`);
    });
    cy.get('.pa04-progress').should('have.text', '0/2');
  });

  it('Task 3: filling 2 required fields shows "2/2" on the progress badge', () => {
    fillRequiredFields();

    cy.get('.pa04-progress').should('have.text', '2/2');
    cy.get('.pa04-save-state').should('have.class', 'saved');
  });

  it('Task 4: completing the form and exporting shows the success message', () => {
    // Final export is blocked while required fields are empty.
    cy.contains('button', 'Tải DOCX bản cuối').should('be.disabled');

    fillRequiredFields();
    cy.get('.pa04-progress').should('have.text', '2/2');
    cy.get('.pa04-save-state').should('have.class', 'saved');
    cy.intercept('POST', '**/exports').as('export');

    cy.contains('button', 'Tải DOCX bản cuối').should('be.enabled').click();

    cy.wait('@export', { responseTimeout: 120000 }).its('response.statusCode').should('eq', 200);
    cy.contains('Đã tạo bản cuối DOCX.').should('be.visible');

    cy.contains('button', 'Tải PDF bản cuối').should('be.enabled').click();
    cy.wait('@export', { responseTimeout: 120000 }).its('response.statusCode').should('eq', 200);
    cy.contains('Đã tạo bản cuối PDF.', { timeout: 120000 }).should('be.visible');
  });
});

describe('Template authoring (extra coverage)', () => {
  it('creates a Template from the preset, approves every field, publishes and opens a Draft', () => {
    const name = `Lab2 template ${Date.now()}`;
    cy.visitAs('dev-user-001', '/app/forms/new');
    cy.contains('button', 'Tạo từ Preset').click();
    cy.contains('label', 'FormattingPreset').find('select').select(1);
    cy.contains('label', 'Tên Mẫu biểu').find('input').type(name);
    cy.contains('button', 'Tạo bản nháp Mẫu biểu').click();

    cy.get('.pa04-field-row').should('have.length', 5);
    cy.contains('button', 'Xuất bản Mẫu biểu').should('be.disabled');
    for (let pending = 5; pending > 0; pending -= 1) {
      cy.contains(`${pending} Field chờ duyệt`).should('be.visible');
      cy.contains('button', 'Duyệt Field').click();
    }
    cy.contains('Đã duyệt hết Field').should('be.visible');

    cy.contains('button', 'Xuất bản Mẫu biểu').click(); // Cypress accepts the confirm dialog
    cy.contains('button', 'Tạo Bản nháp').click();

    cy.location('pathname').should('match', /^\/app\/drafts\/\d+$/);
    cy.get('.pa04-progress').should('have.text', '0/2');
  });
});
