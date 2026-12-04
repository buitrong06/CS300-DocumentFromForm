// Task 6 (bonus): accessibility checks with cypress-axe, limited to serious and critical issues.
const OPTIONS = { includedImpacts: ['critical', 'serious'] };

// Runs axe, prints every violation, then fails with a message naming the rule and elements,
// so the HTML report shows what is wrong and where.
const check = () => {
  const found = [];
  const report = (violations) => {
    violations.forEach(({ id, impact, nodes, help }) => {
      const target = nodes.map((node) => node.target.join(' ')).join(', ');
      found.push(`[${impact}] ${id}: ${help} -> ${target}`);
    });
    cy.task('table', violations.map(({ id, impact, nodes }) => ({ id, impact, elements: nodes.length })));
  };
  cy.injectAxe();
  cy.checkA11y(null, OPTIONS, report, true); // collect first, assert below
  cy.then(() => expect(found.length, found.join(' | ') || 'no violations').to.equal(0));
};

describe('Task 6: accessibility (cypress-axe)', () => {
  it('library page has no serious or critical violations', () => {
    cy.visitAs('dev-user-001');
    cy.get('.pa04-library-panel li').should('exist');
    check();
  });

  it('create-template page has no serious or critical violations', () => {
    cy.visitAs('dev-user-001', '/app/forms/new');
    cy.contains('button', 'Chọn tệp DOCX').should('be.visible');
    check();
  });

  it('form-filling page has no serious or critical violations', () => {
    cy.createDraft(`Lab2 a11y ${Date.now()}`).then((draftId) => {
      cy.visitAs('dev-user-001', `/app/drafts/${draftId}`);
    });
    cy.field('Trích yếu').find('input').type('Đề xuất kế hoạch hoạt động học kỳ một');
    cy.field('Nội dung đề xuất').find('[contenteditable="true"]').type('Đề nghị phê duyệt kế hoạch hoạt động học thuật.');
    cy.contains('button', 'Tải DOCX bản cuối').should('be.enabled'); // check the buttons in their active state
    check();
  });
});
