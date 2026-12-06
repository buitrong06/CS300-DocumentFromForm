# Cypress E2E — PA04 vertical slice

These specs drive the real React pages under `/app` and stub the HTTP boundary with
`cy.intercept`. They do not need PostgreSQL, LibreOffice, or a running FastAPI server.

## Run

```bash
# terminal 1
npm run dev

# terminal 2
npm run e2e          # headless
npm run e2e:open     # interactive runner
```

Optional target override:

```bash
CYPRESS_BASE_URL=http://localhost:5173 npm run e2e
```

## Coverage

| Spec | Feature | Cases |
| --- | --- | --- |
| `01-template-from-preset.cy.ts` | Create a template from a Preset | happy path, required-name validation, server error |
| `02-docx-upload.cy.ts` | Upload DOCX and extract Fields | happy path, unsupported file, source-preview failure |
| `03-field-review-publish.cy.ts` | Review Fields and publish | publish gate, unresolved gate, persisted edits |
| `04-library.cy.ts` | Template library and personal Drafts | populated, empty, load failure |
| `05-draft-autosave.cy.ts` | Draft autosave | autosave + reload, version conflict, transient retry |
| `06-validation-export.cy.ts` | Validation and export gate | required block, automatic-rule block, semantic warning only |

## Boundaries

- Real app UI, routing, and client-side validation are exercised.
- API responses are deterministic fixtures built in `support/factories.ts`.
- `/app/tasks/*`, `/app/inbox`, `/app/team`, and `/prototype` are intentionally out
  of scope: they are still static Figma/PA02 mocks, not verified workflows.
- DOCX fixtures are copies of the repository's public sample documents. Add only
  synthetic fixtures here.
