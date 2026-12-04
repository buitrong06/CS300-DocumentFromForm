const SEED_TEMPLATE = 'Mẫu Tờ trình hành chính (Nghị định 30/2020)';

describe('Login (dev user selection)', () => {
  it('Task 1: an active user logs in and sees their library', () => {
    cy.visitAs('dev-user-004');
    cy.contains('Chưa có Mẫu biểu nào.').should('be.visible');

    cy.get('#dev-persona-select').select('dev-user-001'); // the app reloads as this user

    cy.get('#dev-persona-select').should('have.value', 'dev-user-001');
    cy.contains('h1', 'Thư viện biểu mẫu').should('be.visible');
    cy.contains('.pa04-library-panel a', SEED_TEMPLATE).should('be.visible');
    cy.get('[role="alert"]').should('not.exist');
  });

  it('Task 2: a locked (inactive) user is refused and sees an error message', () => {
    cy.intercept('GET', '**/api/templates').as('templates');

    cy.visitAs('locked-user');

    cy.wait('@templates').its('response.statusCode').should('eq', 403);
    cy.get('[role="alert"]').should('be.visible').and('contain.text', 'An active account is required');
    cy.get('.pa04-library-panel li').should('not.exist');
    cy.get('#dev-persona-select option[value="locked-user"]').should('not.exist');
  });
});
