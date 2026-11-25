# rechnum

A platform for German businesses and their tax advisors to analyze invoices. Organizations work on their invoices, and tax advisors get access to them within a mandate (ADR 0004). Data stays in the EU; GDPR and GoBD shape the design.

Status: not deployed yet; the target is Google Cloud Run, to be set up with Terraform (#86). What works locally:

- **Accounts and organizations:** sign-up, sign-in, password reset, organizations with members, roles and invitations, and an audit log that can be checked and exported.
- **Documents:** upload, possible duplicates, the trash; originals in Cloud Storage.
- **Invoices from documents:** an analysis reads each document with Gemini on Google Cloud (call A: what the document is and who sent it; call B: the amounts, payment terms and tax notes), checks the values by rules and records the invoice with each value's confidence, doubts and place on the page. People correct values, enter an invoice by hand when the analysis cannot read the document, and check invoices.

Next: changing and showing call B's values on the invoice screen, then a second pipeline that analyses recorded invoices (account assignment, BU-Schlüssel).

## Architecture

- **Modular monolith** (ADR 0001): one Spring Boot application, split into modules by feature (`identity`, `organization`, `document`, `analysis`, `invoice`, `audit`, ...). Modules talk only through each other's public API, checked by Spring Modulith.
- **Multi-tenancy** (ADR 0003): one schema, `tenant_id` on every tenant-owned table, isolated with Hibernate and PostgreSQL row-level security.
- **Authentication** (ADRs 0006, 0008-0012): own JWTs. A short-lived access token in memory, a rotating refresh token in an HttpOnly cookie, sessions revocable through Redis.
- **API contract** (ADR 0002): the backend generates the OpenAPI spec (`backend/openapi.yaml`, committed); the frontend client is generated from it; CI rejects breaking changes.
- **Documents and the audit log** (ADRs 0016, 0030, 0031): originals in Cloud Storage, every change to an organization's data in a hash-chained audit log (GoBD).
- **Analysis** (ADRs 0038, 0039, 0041, 0050): a pipeline of ordered, versioned steps queued in PostgreSQL and worked in the backend. Deterministic steps (opening the file, normalising, checks, locating values on the page) around two model calls; every call is recorded, and tests and local runs answer from recorded answers instead of calling Google.
- **Frontend** (ADR 0014): Angular with own UI components on Tailwind design tokens, English source texts with German translation. New screens are agreed as clickable prototypes first (ADR 0033).

All decisions and their reasons: [docs/adr](docs/adr/README.md). The parts and the main flows as diagrams: [docs](docs/README.md). What the product does and for whom: [docs/product](docs/product/product-definition.md).

## Repository

| Path            | Contents                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------- |
| `backend/`      | Spring Boot 4.1, Java 25, Maven wrapper. Conventions: [backend/CLAUDE.md](backend/CLAUDE.md) |
| `frontend/`     | Angular 22, Tailwind CSS. Conventions: [frontend/CLAUDE.md](frontend/CLAUDE.md)              |
| `compose.yaml`  | Local PostgreSQL 18, Redis 8, Mailpit and fake-gcs-server (Cloud Storage)                    |
| `infra/`        | Database roles for local development and tests                                               |
| `docs/`         | Architecture and flow diagrams; index in [docs/README.md](docs/README.md)                    |
| `docs/adr/`     | Architecture decisions                                                                       |
| `docs/product/` | Product definition: users, core flow, scope                                                  |
| `tools/`        | Sample documents for the analysis, and `ask-model.sh` to record the model's answers to them  |
| `.github/`      | CI workflow and Dependabot                                                                   |

Repository-wide rules (language, comments, Git workflow): [CLAUDE.md](CLAUDE.md).

## Getting started

Prerequisites: Docker, JDK 25 (`JAVA_HOME` pointing to it), Node.js 24.

```bash
# Backend: starts PostgreSQL, Redis, Mailpit and fake-gcs-server through Docker Compose, then the API on :8080
cd backend
SPRING_PROFILES_ACTIVE=local ./mvnw spring-boot:run

# Frontend: on :4200, proxies /api to the backend
cd frontend
npm ci
npm start          # English (source texts)
npm run start:de   # German
```

Then open http://localhost:4200/sign-up. Emails (registration and reset links) arrive in Mailpit at http://localhost:8025. The UI components are shown at http://localhost:4200/ui-preview (development builds only).

The analysis answers from recorded model answers locally, so it only reads the sample documents: upload one from `backend/src/test/resources/analysis/samples/` (generated by `tools/sample-documents`). Any other file fails its analysis at once.

## Checks

The same checks run in CI on every pull request; `CI OK` must pass.

|                                                                           | Command                                                                                             |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Backend build, tests (Testcontainers, needs Docker), formatting, coverage | `cd backend && ./mvnw verify`                                                                       |
| Backend formatting fix                                                    | `cd backend && ./mvnw spotless:apply`                                                               |
| Frontend tests, lint, formatting, build                                   | `cd frontend && npm test -- --watch=false && npm run lint && npm run format:check && npm run build` |
| Translations                                                              | `cd frontend && npm run i18n:extract && npm run i18n:check`                                         |
| Analysis flow after changing a step                                       | `cd backend && ./mvnw test -Dtest=AnalysisDiagramTest -Danalysis.diagram.update=true`               |
| API spec after API changes                                                | `cd backend && ./mvnw test -Dtest=OpenApiSpecTest -Dopenapi.update=true`                            |

CI also scans for secrets, vulnerable dependencies and insecure code (gitleaks, OSV-Scanner, Semgrep) and checks the API spec for breaking changes (oasdiff).

## Troubleshooting

- **Backend does not start, "Unable to connect to Docker":** start Docker first; the local profile starts the Compose services itself.
- **Backend does not start, "password authentication failed for user rechnum_owner":** the local database was created before the database roles existed. Recreate it, which deletes the local data: `docker compose down -v`.
- **`./mvnw` fails with an unsupported class version:** `JAVA_HOME` does not point to JDK 25.
- **Backend does not start, Flyway "checksum mismatch":** a migration changed on a branch after your local database applied it. Recreate the database: `docker compose down -v`.
- **An analysis fails at once:** the recorded model only knows the sample documents; see Getting started.
- **Frontend build fails in `generate:api`:** the API client generator needs Java on the `PATH`.
- **Signed out after every reload:** the refresh cookie is `Secure`. Chrome and Firefox accept it on `http://localhost`, other browsers may not; use one of these two locally.
