// The app has no password screen yet: in development a user is chosen by uid ("dev persona"),
// stored in localStorage and sent to the API as "Bearer dev:<uid>".
const PERSONA_KEY = 'docfill.dev_persona_uid';

Cypress.Commands.add('visitAs', (uid, path = '/app/forms') => {
  cy.visit(path, { onBeforeLoad: (win) => win.localStorage.setItem(PERSONA_KEY, uid) });
});

const api = (uid, method, path, body) =>
  cy
    .request({
      method,
      url: `${Cypress.env('apiUrl')}${path}`,
      headers: { Authorization: `Bearer dev:${uid}` },
      body,
    })
    .its('body');

// Test setup through the API: a published Template from the preset and an empty personal Draft.
Cypress.Commands.add('createDraft', (name, uid = 'dev-user-001') => {
  api(uid, 'GET', '/api/presets').then(([preset]) => {
    api(uid, 'POST', '/api/templates/from-preset', {
      preset_id: preset.id,
      document_type_key: 'to_trinh',
      name,
    }).then((template) => {
      const candidates = template.review.candidates.map((c) => ({ ...c, status: 'accepted' }));
      api(uid, 'PUT', `/api/templates/${template.id}/field-review`, {
        revision: template.review.revision,
        candidates,
      });
      api(uid, 'POST', `/api/templates/${template.id}/publish`);
      api(uid, 'POST', `/api/templates/${template.id}/drafts`, { title: `${name} - draft` }).then(
        (view) => view.draft.id,
      );
    });
  });
});

Cypress.Commands.add('field', (label) => cy.contains('.pa04-draft-field', label));
