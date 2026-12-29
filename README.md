# Document: Fill and Deliver

A web application for Vietnamese administrative and organizational document preparation, guided form filling, deterministic & advisory content checking, hierarchical task delegation, immutable submission review, and authoritative DOCX/PDF export.

## Architecture & Tech Stack

- **Frontend (`apps/web/`)**: React + TypeScript + Vite (Feature-Folder layout: `src/app/`, `src/shared/`, `src/features/<slice>/`)
- **Backend (`apps/api/`)**: Python 3.12 + FastAPI Modular Monolith + SQLAlchemy 2.0 / Alembic
- **Database & Storage**: PostgreSQL 16 (relational metadata, `JSONB` schemas, append-only snapshots) + Local File Storage / Cloudflare R2 (`file_artifacts`)
- **Document & AI Engines**: `python-docx` / `docxtpl` + LibreOffice Headless (authoritative DOCX/PDF rendering; local subprocess by default, or the optional Gotenberg `renderer` container) + optional Ollama-compatible LLM (evidence-grounded semantic checks only)
- **Authentication**: Firebase Authentication (`RS256` ID token verification + idempotent PostgreSQL user sync, Email/Password, Google Sign-In, Password Reset — [`DEC-027`](docs/management/DECISIONS.md)) with explicit Local-Dev Auth Bypass (`AUTH_DEV_BYPASS` / `VITE_AUTH_MODE=dev` — [`DEC-013`](docs/management/DECISIONS.md))

## Repository Structure

```text
.
├── .github/                  # PR template & CI workflows
├── apps/
│   ├── api/                  # FastAPI backend application
│   └── web/                  # React + TypeScript + Vite frontend application
├── docs/
│   ├── MISSING_CONTEXT.md    # Baseline index, prioritized gaps & slice workflow
│   ├── requirements/         # Vision (v2.1), Use-Case Specification (v1.1), UI Prototype
│   ├── analysis-and-design/  # PRESET_DOMAIN, COMMUNICATION_DOMAIN, database-overview, ADRs
│   ├── architecture/c4/      # C1–C3 architecture diagrams & overview
│   ├── management/           # IMPLEMENTATION_STATUS, DECISIONS, ISSUES, WEEK0 plan
│   └── test/                 # Test plans & acceptance criteria
├── pa/                       # Course assignment deliverables (PA1–PA3)
├── .env.example              # Environment variable template
├── AGENTS.md                 # Engineering rules & domain invariants for AI coding agents
└── GLOSSARY.md               # Canonical domain terms
```

## Quick Start & Documentation Entrypoints

1. Start with [docs/MISSING_CONTEXT.md](docs/MISSING_CONTEXT.md), [GLOSSARY.md](GLOSSARY.md), and [AGENTS.md](AGENTS.md).
2. Review the Week 0 setup plan in [docs/management/WEEK0_CONTRACT_FIRST_SETUP.md](docs/management/WEEK0_CONTRACT_FIRST_SETUP.md) and the implemented shared foundation in [docs/management/PHASE0_SHARED_FOUNDATION.md](docs/management/PHASE0_SHARED_FOUNDATION.md).
3. Review technical specifications:
   - Architecture: [docs/architecture/c4/README.md](docs/architecture/c4/README.md)
   - Preset & Template Domain: [docs/analysis-and-design/PRESET_DOMAIN.md](docs/analysis-and-design/PRESET_DOMAIN.md)
   - Communication & Delegation Domain: [docs/analysis-and-design/COMMUNICATION_DOMAIN.md](docs/analysis-and-design/COMMUNICATION_DOMAIN.md)
   - Database ER Model: [docs/analysis-and-design/database-overview.md](docs/analysis-and-design/database-overview.md)
4. Copy `.env.example` to `.env` for backend local development, and `apps/web/.env.example` to `apps/web/.env` for frontend Vite settings.
   - **Local Dev Bypass (default):** Keep `AUTH_DEV_BYPASS=true` in `.env` and `VITE_AUTH_MODE=dev` in `apps/web/.env`.
   - **Firebase Authentication (`DEC-027`):** Enable **Email/Password** (and **Google** if using Google Sign-In) in Firebase Console, set `AUTH_DEV_BYPASS=false` and `FIREBASE_PROJECT_ID=<your-project-id>` in `.env`, and set `VITE_AUTH_MODE=firebase` plus the four `VITE_FIREBASE_*` keys in `apps/web/.env`. To run the offline 7-scenario Playwright + Firebase Auth Emulator E2E suite against an isolated PostgreSQL schema, run `npm run test:e2e` from `apps/web/`.
5. Start PostgreSQL with `docker compose up -d postgres`. From `apps/api/`, run `alembic upgrade head` and `python -m app.core.seed` to provision the local development account and sample records. For a richer local catalog, run `python -m app.core.demo_seed` after the baseline seed. To wipe leftover local data, run `python -m app.core.reset_dev` (`APP_ENV=development` and a localhost database only). Reset rebuilds schema and local storage, then runs baseline seed and demo seed.
6. PDF preview and export use a local LibreOffice (`LIBREOFFICE_BINARY`) by default. To use the optional Gotenberg `renderer` container instead (`DEC-022`), run `docker compose up -d renderer`, set `RENDER_SERVICE_URL=http://127.0.0.1:3100` in `.env`, and restart the API. A failed service call does not fall back to the local LibreOffice. For Times New Roman, see [fonts/README.md](fonts/README.md).
7. Track verified slice implementation progress in [docs/management/IMPLEMENTATION_STATUS.md](docs/management/IMPLEMENTATION_STATUS.md).

### DOCX Form Extraction

The API saves uploaded template drafts and accepted fields in PostgreSQL and stores the original DOCX files in `STORAGE_LOCAL_DIR` with `STORAGE_BACKEND=local`. Use the same storage directory when restarting the API or importing older drafts.

If you used the SQLite prototype, run the one-time import from `apps/api/` after upgrading and seeding PostgreSQL. Use the path to your SQLite file and the UID of the account that should own the imported drafts. The seeded development account uses `dev-user-001`.

```bash
python -m app.modules.templates.import_legacy ./data/form-generations.sqlite3 --owner-uid dev-user-001
```

The importer reads the SQLite file in read-only mode and preserves generation IDs and revisions. You can rerun it after an interruption. It reports entries whose DOCX is missing or fails its checksum and skips those entries.

### Running Unit Tests

Run all database-free unit tests (backend `pytest -m "not db"`, frontend Vitest, and the testing agent's own harness tests) in one command without PostgreSQL or an LLM API key:

```bash
python scripts/run_unit_tests.py
```

On Windows, use the backend virtual environment (`apps/api/.venv/Scripts/python.exe`) together with Windows Node (`npm` / `npx` on `PATH`). The runner sets an unreachable `DATABASE_URL`, strips `GEMINI_API_KEY`, and fails if any suite executes 0 tests.

### Generating Unit Tests with the Testing Agent

The testing agent asks Gemini for unit tests, checks them, and reports the result. One command runs every target in [`tools/testing_agent/targets.yaml`](tools/testing_agent/targets.yaml) (service, controller, data access, utility, frontend). Run it from the repository root:

```bash
python -m tools.testing_agent
```

It needs `GEMINI_API_KEY` in the environment (it does not read `.env`), the backend virtual environment with `pip install -e ".[dev,llm]"` run in `apps/api`, and `npm install` run in `apps/web`. It does not need PostgreSQL. Add `--target NAME` to run one target, or `--dry-run` to check without saving tests. Three targets run at the same time; change this with `--jobs N` (at most 4, and at most one per 3 CPUs), and use `--jobs 1` if Gemini reports a rate limit.

For each target the agent plans cases from the specification before it sees the code, writes a test file, and runs the tests, linter, and type checker in a temporary copy. It then makes small changes to the target code (mutants). A test file is saved only if every check passes and the tests fail for every mutant. Otherwise the agent repairs it up to four times and then rejects it. `python scripts/run_unit_tests.py` also runs the saved tests.

Each run writes the same report to `docs/test-reports/` and to `reports/e2e/` (ignored by Git). Commit only reports worth keeping. How to read a report:

| Result | Meaning |
| :--- | :--- |
| **Nhận** | Accepted and saved in the repository (with `--dry-run`, not saved). |
| **Test yếu** | The tests pass, but a listed mutant survived. |
| **Không sinh được** | The tests still failed a check after the last repair. |
| **Nghi lỗi app** | A case quoted from the specification fails. Check whether the app or the test is wrong. |
| **Lỗi môi trường** | A tool or the API key is missing, or the Gemini quota is used up. |

`Số test đã chạy` counts the tests in the accepted file, and `Mutant bắt được` shows caught/total mutants. `đặc tả (khóa)` marks a case with a verified specification quote; repairs cannot change its assertions. The exit code is `0` if all targets are accepted, `1` if any is rejected, and `2` for an environment error.
