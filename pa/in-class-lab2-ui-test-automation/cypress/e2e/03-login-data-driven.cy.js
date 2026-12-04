// Task 5: one login test, run once for every row in the fixture file.
const users = require('../fixtures/users.json');

describe('Task 5: data-driven login', () => {
  users.forEach((user) => {
    it(`${user.case} (${user.uid}): login ${user.success ? 'succeeds' : 'is refused'}`, () => {
      cy.intercept('GET', '**/api/templates').as('templates');

      cy.visitAs(user.uid);

      cy.wait('@templates').its('response.statusCode').should('eq', user.success ? 200 : 403);
      if (!user.success) {
        cy.get('[role="alert"]').should('contain.text', 'An active account is required');
      } else if (user.hasSeedData) {
        cy.get('.pa04-library-panel li').should('have.length.at.least', 2);
      } else {
        cy.contains('Chưa có Mẫu biểu nào.').should('be.visible');
        cy.contains('Chưa có Bản nháp.').should('be.visible');
      }
    });
  });
});
